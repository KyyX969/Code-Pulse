import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  FileManifestEntry,
  SyncFilePayload,
  TeamPreviewSnapshot,
  ZeroGitSnapshot,
} from '../../../shared/types.js';
import { config } from '../config.js';
import { isSupabaseStoreActive } from '../db/index.js';

const SYNC_BUCKET = 'codepulse-sync';
const PREVIEW_BUCKET = 'codepulse-previews';

const ensuredBuckets = new Set<string>();
let supabaseAdminClient: SupabaseClient | null = null;

function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseStoreActive()) return null;
  if (!supabaseAdminClient) {
    supabaseAdminClient = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: { persistSession: false },
    });
  }
  return supabaseAdminClient;
}

async function ensureBucket(client: SupabaseClient, bucketName: string): Promise<void> {
  if (ensuredBuckets.has(bucketName)) return;
  const { data: buckets } = await client.storage.listBuckets();
  const exists = (buckets || []).some((b) => b.name === bucketName || b.id === bucketName);
  if (!exists) {
    const { error } = await client.storage.createBucket(bucketName, {
      public: false,
      fileSizeLimit: 52_428_800, // 50 MB max snapshot/preview archive
    });
    if (error && !error.message.toLowerCase().includes('already exists')) {
      throw new Error(`Failed to initialize bucket ${bucketName}: ${error.message}`);
    }
  }
  ensuredBuckets.add(bucketName);
}

function getLocalDesktopDataRoot(): string {
  return (
    process.env.CODEPULSE_LOCAL_SYNC_DIR ||
    path.join(path.dirname(config.dataFilePath), 'desktop-sync')
  );
}

async function readStorageJson<T>(
  client: SupabaseClient,
  bucket: string,
  objectPath: string,
): Promise<T | null> {
  const { data, error } = await client.storage.from(bucket).download(objectPath);
  if (error || !data) return null;
  const text = await data.text();
  return JSON.parse(text) as T;
}

async function writeStorageJson(
  client: SupabaseClient,
  bucket: string,
  objectPath: string,
  value: unknown,
): Promise<void> {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  const { error } = await client.storage.from(bucket).upload(objectPath, body, {
    contentType: 'application/json',
    upsert: true,
  });
  if (error) {
    throw new Error(`Storage JSON upload failed (${objectPath}): ${error.message}`);
  }
}

async function readLocalJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeLocalJson(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), 'utf8');
}

export async function listZeroGitSnapshots(workspaceId: string): Promise<ZeroGitSnapshot[]> {
  const client = getSupabaseAdmin();
  if (client) {
    await ensureBucket(client, SYNC_BUCKET);
    const index = await readStorageJson<ZeroGitSnapshot[]>(
      client,
      SYNC_BUCKET,
      `workspaces/${workspaceId}/sync-index.json`,
    );
    return index || [];
  }

  const indexPath = path.join(getLocalDesktopDataRoot(), workspaceId, 'sync-index.json');
  return (await readLocalJson<ZeroGitSnapshot[]>(indexPath)) || [];
}

export async function getZeroGitSnapshotDetail(
  workspaceId: string,
  snapshotId: string,
): Promise<{ snapshot: ZeroGitSnapshot; files: SyncFilePayload[] } | null> {
  const list = await listZeroGitSnapshots(workspaceId);
  const snapshot = list.find((s) => s.id === snapshotId) || null;
  if (!snapshot) return null;

  const client = getSupabaseAdmin();
  if (client) {
    await ensureBucket(client, SYNC_BUCKET);
    const bundle = await readStorageJson<{ files: SyncFilePayload[] }>(
      client,
      SYNC_BUCKET,
      `workspaces/${workspaceId}/snapshots/${snapshotId}.json`,
    );
    return {
      snapshot,
      files: bundle?.files || [],
    };
  }

  const bundlePath = path.join(
    getLocalDesktopDataRoot(),
    workspaceId,
    'snapshots',
    `${snapshotId}.json`,
  );
  const bundle = await readLocalJson<{ files: SyncFilePayload[] }>(bundlePath);
  return {
    snapshot,
    files: bundle?.files || [],
  };
}

export async function pushZeroGitSnapshot(params: {
  workspaceId: string;
  authorId: string;
  authorUsername: string;
  authorAvatarUrl: string;
  message: string;
  taskCode?: string | null;
  manifest: FileManifestEntry[];
  uploadedFiles: SyncFilePayload[];
}): Promise<ZeroGitSnapshot> {
  const existingList = await listZeroGitSnapshots(params.workspaceId);
  const prevSnapshot = existingList[0] || null;
  let prevFilesMap = new Map<string, SyncFilePayload>();

  if (prevSnapshot) {
    const prevDetail = await getZeroGitSnapshotDetail(params.workspaceId, prevSnapshot.id);
    if (prevDetail) {
      prevFilesMap = new Map(prevDetail.files.map((f) => [f.relative_path, f]));
    }
  }

  const uploadedMap = new Map(params.uploadedFiles.map((f) => [f.relative_path, f]));
  const prevManifestMap = new Map(
    (prevSnapshot?.manifest || []).map((m) => [m.relative_path, m.hash]),
  );
  const nextManifestMap = new Map(params.manifest.map((m) => [m.relative_path, m.hash]));

  const addedFiles: string[] = [];
  const modifiedFiles: string[] = [];
  const deletedFiles: string[] = [];

  for (const entry of params.manifest) {
    const prevHash = prevManifestMap.get(entry.relative_path);
    if (!prevHash) {
      addedFiles.push(entry.relative_path);
    } else if (prevHash !== entry.hash) {
      modifiedFiles.push(entry.relative_path);
    }
  }

  for (const prevPath of prevManifestMap.keys()) {
    if (!nextManifestMap.has(prevPath)) {
      deletedFiles.push(prevPath);
    }
  }

  // Merge newly uploaded changed files with unchanged files from previous snapshot
  const mergedFiles: SyncFilePayload[] = [];
  for (const entry of params.manifest) {
    const fresh = uploadedMap.get(entry.relative_path);
    if (fresh) {
      mergedFiles.push(fresh);
      continue;
    }
    const existing = prevFilesMap.get(entry.relative_path);
    if (existing) {
      mergedFiles.push(existing);
    }
  }

  const version = (prevSnapshot?.version || 0) + 1;
  const snapshotId = crypto.randomUUID();
  const totalSizeBytes = params.manifest.reduce((acc, m) => acc + (m.size || 0), 0);

  const snapshot: ZeroGitSnapshot = {
    id: snapshotId,
    workspaceId: params.workspaceId,
    authorId: params.authorId,
    authorUsername: params.authorUsername,
    authorAvatarUrl: params.authorAvatarUrl,
    version,
    message: params.message.trim() || `Snapshot v${version}`,
    taskCode: params.taskCode?.trim() || null,
    manifest: params.manifest,
    changedCount: addedFiles.length + modifiedFiles.length + deletedFiles.length,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    totalSizeBytes,
    createdAt: new Date().toISOString(),
  };

  const nextList = [snapshot, ...existingList].slice(0, 20);
  const client = getSupabaseAdmin();

  if (client) {
    await ensureBucket(client, SYNC_BUCKET);
    await writeStorageJson(client, SYNC_BUCKET, `workspaces/${params.workspaceId}/snapshots/${snapshotId}.json`, {
      snapshotId,
      files: mergedFiles,
    });
    await writeStorageJson(client, SYNC_BUCKET, `workspaces/${params.workspaceId}/sync-index.json`, nextList);

    // Best-effort mirror to PostgreSQL table if migration has been executed
    await client
      .from('zero_git_snapshots')
      .insert({
        id: snapshot.id,
        workspace_id: snapshot.workspaceId,
        author_id: snapshot.authorId,
        version: snapshot.version,
        message: snapshot.message,
        task_code: snapshot.taskCode,
        manifest: snapshot.manifest,
        changed_count: snapshot.changedCount,
        total_size_bytes: snapshot.totalSizeBytes,
      })
      .then(() => {});
  } else {
    const rootDir = path.join(getLocalDesktopDataRoot(), params.workspaceId);
    await writeLocalJson(path.join(rootDir, 'snapshots', `${snapshotId}.json`), {
      snapshotId,
      files: mergedFiles,
    });
    await writeLocalJson(path.join(rootDir, 'sync-index.json'), nextList);
  }

  return snapshot;
}

export async function listTeamPreviews(workspaceId: string): Promise<TeamPreviewSnapshot[]> {
  const client = getSupabaseAdmin();
  if (client) {
    await ensureBucket(client, PREVIEW_BUCKET);
    const index = await readStorageJson<TeamPreviewSnapshot[]>(
      client,
      PREVIEW_BUCKET,
      `workspaces/${workspaceId}/preview-index.json`,
    );
    return index || [];
  }

  const indexPath = path.join(getLocalDesktopDataRoot(), workspaceId, 'preview-index.json');
  return (await readLocalJson<TeamPreviewSnapshot[]>(indexPath)) || [];
}

export async function createPreviewSignedUploadUrl(
  workspaceId: string,
  previewId: string,
): Promise<{ storagePath: string; signedUrl: string; token: string } | null> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  await ensureBucket(client, PREVIEW_BUCKET);
  const storagePath = `workspaces/${workspaceId}/previews/${previewId}.zip`;
  const { data, error } = await client.storage.from(PREVIEW_BUCKET).createSignedUploadUrl(storagePath);
  if (error || !data) {
    throw new Error(`Failed to prepare preview upload URL: ${error?.message || 'unknown'}`);
  }
  return {
    storagePath,
    signedUrl: data.signedUrl,
    token: data.token,
  };
}

export async function publishTeamPreview(params: {
  workspaceId: string;
  previewId?: string;
  authorId: string;
  authorUsername: string;
  authorAvatarUrl: string;
  label: string;
  commandRan: string;
  outputDir: string;
  fileCount: number;
  archiveSizeBytes: number;
  zipBase64?: string;
  storagePath?: string;
}): Promise<TeamPreviewSnapshot> {
  const existing = await listTeamPreviews(params.workspaceId);
  const version = (existing[0]?.version || 0) + 1;
  const previewId = params.previewId || crypto.randomUUID();
  const storagePath =
    params.storagePath || `workspaces/${params.workspaceId}/previews/${previewId}.zip`;

  const client = getSupabaseAdmin();
  if (params.zipBase64) {
    const zipBuffer = Buffer.from(params.zipBase64, 'base64');
    if (client) {
      await ensureBucket(client, PREVIEW_BUCKET);
      const { error } = await client.storage.from(PREVIEW_BUCKET).upload(storagePath, zipBuffer, {
        contentType: 'application/zip',
        upsert: true,
      });
      if (error) {
        throw new Error(`Failed to upload preview archive: ${error.message}`);
      }
    } else {
      const target = path.join(getLocalDesktopDataRoot(), params.workspaceId, 'previews', `${previewId}.zip`);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, zipBuffer);
    }
  }

  const preview: TeamPreviewSnapshot = {
    id: previewId,
    workspaceId: params.workspaceId,
    authorId: params.authorId,
    authorUsername: params.authorUsername,
    authorAvatarUrl: params.authorAvatarUrl,
    version,
    label: params.label.trim() || `Team Preview v${version}`,
    commandRan: params.commandRan || 'npm run build',
    outputDir: params.outputDir || 'dist',
    fileCount: params.fileCount,
    archiveSizeBytes: params.archiveSizeBytes,
    storagePath,
    createdAt: new Date().toISOString(),
  };

  const nextList = [preview, ...existing].slice(0, 12);

  if (client) {
    await ensureBucket(client, PREVIEW_BUCKET);
    await writeStorageJson(
      client,
      PREVIEW_BUCKET,
      `workspaces/${params.workspaceId}/preview-index.json`,
      nextList,
    );

    // Best-effort mirror to PostgreSQL table if migration has been executed
    await client
      .from('team_previews')
      .insert({
        id: preview.id,
        workspace_id: preview.workspaceId,
        author_id: preview.authorId,
        version: preview.version,
        label: preview.label,
        command_ran: preview.commandRan,
        output_dir: preview.outputDir,
        file_count: preview.fileCount,
        archive_size_bytes: preview.archiveSizeBytes,
        storage_path: preview.storagePath,
      })
      .then(() => {});
  } else {
    const indexPath = path.join(getLocalDesktopDataRoot(), params.workspaceId, 'preview-index.json');
    await writeLocalJson(indexPath, nextList);
  }

  return preview;
}

export async function downloadTeamPreviewArchive(
  workspaceId: string,
  previewId: string,
): Promise<{ preview: TeamPreviewSnapshot; zipBase64: string } | null> {
  const list = await listTeamPreviews(workspaceId);
  const preview = list.find((p) => p.id === previewId) || null;
  if (!preview) return null;

  const client = getSupabaseAdmin();
  if (client) {
    await ensureBucket(client, PREVIEW_BUCKET);
    const { data, error } = await client.storage.from(PREVIEW_BUCKET).download(preview.storagePath);
    if (error || !data) {
      throw new Error(`Preview archive not found: ${error?.message || 'missing'}`);
    }
    const arrayBuffer = await data.arrayBuffer();
    const zipBase64 = Buffer.from(arrayBuffer).toString('base64');
    return { preview, zipBase64 };
  }

  const localZip = path.join(
    getLocalDesktopDataRoot(),
    workspaceId,
    'previews',
    `${previewId}.zip`,
  );
  const buf = await fs.readFile(localZip);
  return { preview, zipBase64: buf.toString('base64') };
}

