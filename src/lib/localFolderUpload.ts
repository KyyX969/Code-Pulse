import type {
  FileManifestEntry,
  SyncFilePayload,
  ZeroGitSnapshot,
} from '../../shared/types.ts';
import { api } from './api.ts';
import { realtimeClient } from './realtime.ts';
import { isTauriRuntime, readLocalFilesContent } from './tauriBridge.ts';

export const FOLDER_STORAGE_PREFIX = 'cp_zerogit_folder_';
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_BATCH_PAYLOAD_BYTES = 2.2 * 1024 * 1024; // Safe margin below Vercel 4.5 MB limit

export const IGNORED_PROJECT_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'target',
  '.vscode',
  '.idea',
  '.vercel',
  '.codepulse-preview',
  '__pycache__',
  '.venv',
]);

export function extractFolderBasename(folderPath: string): string {
  const parts = folderPath.replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/**
 * Produces a cross-platform safe subfolder name derived from a project title
 * so first-time Pull never pollutes parent folders such as Downloads or Desktop.
 */
export function sanitizeProjectFolderName(name: string): string {
  const withoutControl = Array.from(name)
    .map((ch) => (ch.charCodeAt(0) < 32 ? '-' : ch))
    .join('');
  const cleaned = withoutControl
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+|[.\s]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'codepulse-project';
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) {
    return `${cleaned}-project`;
  }
  return cleaned.slice(0, 64);
}

/**
 * Joins a parent directory path and a child folder name using the parent's separator.
 */
export function joinLocalFolderPath(parentPath: string, childName: string): string {
  const useBackslash = parentPath.includes('\\') || /^[A-Za-z]:/.test(parentPath);
  const sep = useBackslash ? '\\' : '/';
  const trimmed = parentPath.replace(/[/\\]+$/, '');
  return `${trimmed}${sep}${childName}`;
}

export function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function sha256HexBrowser(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hashBuffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function scanBrowserFileList(fileList: FileList | null): Promise<{
  folderLabel: string;
  rootName: string;
  manifest: FileManifestEntry[];
  fileMap: Map<string, File>;
}> {
  if (!fileList || fileList.length === 0) {
    return { folderLabel: '', rootName: '', manifest: [], fileMap: new Map() };
  }

  const manifest: FileManifestEntry[] = [];
  const fileMap = new Map<string, File>();
  let rootName = 'local-project';

  for (const file of Array.from(fileList)) {
    const relRaw = file.webkitRelativePath || file.name;
    const parts = relRaw.split('/').filter(Boolean);
    if (parts.length > 1) {
      rootName = parts[0];
    }
    const relParts = parts.length > 1 ? parts.slice(1) : parts;
    if (relParts.some((seg) => IGNORED_PROJECT_SEGMENTS.has(seg))) continue;
    if (file.size > MAX_SINGLE_FILE_BYTES) continue;

    const relPath = relParts.join('/');
    const buf = await file.arrayBuffer();
    const hash = await sha256HexBrowser(buf);
    const bytes = new Uint8Array(buf);
    const isText = !bytes.includes(0);

    manifest.push({
      relative_path: relPath,
      hash,
      size: file.size,
      is_text: isText,
    });
    fileMap.set(relPath, file);
  }

  manifest.sort((a, b) => a.relative_path.localeCompare(b.relative_path));
  return {
    folderLabel: `[Browser] ${rootName}`,
    rootName,
    manifest,
    fileMap,
  };
}

export async function readSelectedLocalPayloads(params: {
  folderPath: string;
  relativePaths: string[];
  browserFileMap?: Map<string, File>;
}): Promise<SyncFilePayload[]> {
  if (params.relativePaths.length === 0) return [];

  if (isTauriRuntime() && params.folderPath && !params.folderPath.startsWith('[Browser]')) {
    return readLocalFilesContent(params.folderPath, params.relativePaths);
  }

  const payloads: SyncFilePayload[] = [];
  for (const p of params.relativePaths) {
    const file = params.browserFileMap?.get(p);
    if (!file) continue;
    const buf = await file.arrayBuffer();
    const hash = await sha256HexBrowser(buf);
    const bytes = new Uint8Array(buf);
    const isText = !bytes.includes(0);
    const content = isText ? new TextDecoder().decode(bytes) : bytesToBase64(bytes);
    payloads.push({
      relative_path: p,
      hash,
      size: file.size,
      encoding: isText ? 'utf8' : 'base64',
      content,
    });
  }
  return payloads;
}

/**
 * Pushes a Zero-Git snapshot safely, automatically splitting file uploads into
 * batches when total JSON size exceeds Vercel's request payload ceiling.
 */
export async function pushZeroGitSnapshotWithChunking(params: {
  workspaceId: string;
  message: string;
  taskCode?: string | null;
  manifest: FileManifestEntry[];
  payloads: SyncFilePayload[];
  onProgress?: (uploadedFiles: number, totalFiles: number) => void;
}): Promise<ZeroGitSnapshot> {
  const { workspaceId, message, taskCode, manifest, payloads, onProgress } = params;

  if (payloads.length === 0) {
    const { snapshot } = await api.pushZeroGitSnapshot(workspaceId, {
      message,
      taskCode: taskCode ?? null,
      manifest,
      files: [],
    });
    realtimeClient.broadcastWorkspaceEvent(workspaceId, {
      type: 'sync:pushed',
      workspaceId,
      snapshot,
    });
    return snapshot;
  }

  const batches: SyncFilePayload[][] = [];
  let currentBatch: SyncFilePayload[] = [];
  let currentBytes = 0;

  for (const item of payloads) {
    const approxCost = item.content.length + item.relative_path.length + 180;
    if (currentBatch.length > 0 && currentBytes + approxCost > MAX_BATCH_PAYLOAD_BYTES) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 0;
    }
    currentBatch.push(item);
    currentBytes += approxCost;
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  if (batches.length === 1) {
    onProgress?.(payloads.length, payloads.length);
    const { snapshot } = await api.pushZeroGitSnapshot(workspaceId, {
      message,
      taskCode: taskCode ?? null,
      manifest,
      files: batches[0],
    });
    realtimeClient.broadcastWorkspaceEvent(workspaceId, {
      type: 'sync:pushed',
      workspaceId,
      snapshot,
    });
    return snapshot;
  }

  // Multi-batch upload: cumulative manifest keeps already-uploaded entries while final batch delivers full manifest
  const manifestMap = new Map(manifest.map((m) => [m.relative_path, m]));
  const uploadedPathsSoFar = new Set<string>();
  let latestSnapshot: ZeroGitSnapshot | null = null;
  let countDone = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const isFinal = i === batches.length - 1;
    for (const f of batch) uploadedPathsSoFar.add(f.relative_path);

    const batchManifest = isFinal
      ? manifest
      : manifest.filter((m) => uploadedPathsSoFar.has(m.relative_path) || !manifestMap.has(m.relative_path));

    const { snapshot } = await api.pushZeroGitSnapshot(workspaceId, {
      message: isFinal ? message : `${message} (part ${i + 1}/${batches.length})`,
      taskCode: isFinal ? (taskCode ?? null) : null,
      manifest: batchManifest,
      files: batch,
    });

    latestSnapshot = snapshot;
    countDone += batch.length;
    onProgress?.(countDone, payloads.length);
  }

  if (latestSnapshot) {
    realtimeClient.broadcastWorkspaceEvent(workspaceId, {
      type: 'sync:pushed',
      workspaceId,
      snapshot: latestSnapshot,
    });
    return latestSnapshot;
  }

  throw new Error('Gagal mengunggah snapshot Zero-Git.');
}

