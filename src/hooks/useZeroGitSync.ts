import { useCallback, useEffect, useState } from 'react';
import type {
  FileManifestEntry,
  RealtimeServerMessage,
  SyncFilePayload,
  ZeroGitDiffSummary,
  ZeroGitSnapshot,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useLanguage } from '../lib/i18nContext.ts';
import { realtimeClient } from '../lib/realtime.ts';
import {
  applyRemoteSnapshot,
  computeLineDiff,
  computeProjectDiff,
  isTauriRuntime,
  pickLocalProjectFolder,
  readLocalFilesContent,
  scanProjectFiles,
} from '../lib/tauriBridge.ts';

const FOLDER_STORAGE_PREFIX = 'cp_zerogit_folder_';
const EMPTY_DIFF: ZeroGitDiffSummary = { added: [], modified: [], deleted: [] };

const IGNORED_BROWSER_SEGMENTS = new Set([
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

async function sha256HexBrowser(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hashBuffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function compareManifestsClientFallback(
  local: FileManifestEntry[],
  remote: FileManifestEntry[],
): ZeroGitDiffSummary {
  const localMap = new Map(local.map((f) => [f.relative_path, f.hash]));
  const remoteMap = new Map(remote.map((f) => [f.relative_path, f.hash]));

  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const [path, hash] of localMap.entries()) {
    const rHash = remoteMap.get(path);
    if (!rHash) added.push(path);
    else if (rHash !== hash) modified.push(path);
  }
  for (const rPath of remoteMap.keys()) {
    if (!localMap.has(rPath)) deleted.push(rPath);
  }
  added.sort();
  modified.sort();
  deleted.sort();
  return { added, modified, deleted };
}

function formatSimpleUnifiedDiff(oldText: string, newText: string, filePath: string): string {
  const aLines = oldText.split(/\r?\n/);
  const bLines = newText.split(/\r?\n/);
  const out = [`--- remote/${filePath}`, `+++ local/${filePath}`];
  const max = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < Math.min(max, 250); i++) {
    const a = aLines[i];
    const b = bLines[i];
    if (a === b) {
      if (a !== undefined) out.push(` ${a}`);
    } else {
      if (a !== undefined) out.push(`-${a}`);
      if (b !== undefined) out.push(`+${b}`);
    }
  }
  if (max > 250) {
    out.push(`... (${max - 250} baris lainnya)`);
  }
  return out.join('\n');
}

interface UseZeroGitSyncParams {
  workspaceId: string;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function useZeroGitSync({ workspaceId, onToast }: UseZeroGitSyncParams) {
  const { L } = useLanguage();
  const isDesktop = isTauriRuntime();

  const [localFolder, setLocalFolder] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(`${FOLDER_STORAGE_PREFIX}${workspaceId}`) || '';
  });
  const [snapshots, setSnapshots] = useState<ZeroGitSnapshot[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [remoteFiles, setRemoteFiles] = useState<SyncFilePayload[]>([]);
  const [localManifest, setLocalManifest] = useState<FileManifestEntry[]>([]);
  const [browserFileMap, setBrowserFileMap] = useState<Map<string, File>>(new Map());
  const [diffSummary, setDiffSummary] = useState<ZeroGitDiffSummary>(EMPTY_DIFF);
  const [scanMs, setScanMs] = useState<number | null>(null);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null);
  const [refreshingList, setRefreshingList] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);

  const [inspectedFile, setInspectedFile] = useState<string | null>(null);
  const [inspectedDiffText, setInspectedDiffText] = useState<string>('');
  const [loadingDiff, setLoadingDiff] = useState(false);

  const loadingSnapshots = loadedWorkspaceId !== workspaceId || refreshingList;
  const activeRemoteSnapshot =
    snapshots.find((s) => s.id === selectedSnapshotId) || snapshots[0] || null;
  const activeDiffSummary = localManifest.length === 0 ? EMPTY_DIFF : diffSummary;

  const refreshSnapshots = useCallback(async () => {
    setRefreshingList(true);
    try {
      const { snapshots: list } = await api.listZeroGitSnapshots(workspaceId);
      setSnapshots(list);
      if (list[0]) {
        const detail = await api.getZeroGitSnapshotDetail(workspaceId, list[0].id);
        setRemoteFiles(detail.files);
      } else {
        setRemoteFiles([]);
      }
      setLoadedWorkspaceId(workspaceId);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : L('Gagal memuat riwayat snapshot tim.', 'Failed to load team snapshot history.'),
      );
    } finally {
      setRefreshingList(false);
    }
  }, [L, onToast, workspaceId]);

  // Initial snapshot load for workspace
  useEffect(() => {
    let cancelled = false;
    api
      .listZeroGitSnapshots(workspaceId)
      .then(async ({ snapshots: list }) => {
        if (cancelled) return;
        setSnapshots(list);
        if (list[0]) {
          const detail = await api.getZeroGitSnapshotDetail(workspaceId, list[0].id);
          if (!cancelled) setRemoteFiles(detail.files);
        } else {
          setRemoteFiles([]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadedWorkspaceId(workspaceId);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  // Reload remote files when user switches inspected snapshot version
  useEffect(() => {
    if (!selectedSnapshotId) return;
    let cancelled = false;
    api
      .getZeroGitSnapshotDetail(workspaceId, selectedSnapshotId)
      .then((res) => {
        if (!cancelled) setRemoteFiles(res.files);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedSnapshotId, workspaceId]);

  // Listen to real-time push events from teammates
  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((msg: RealtimeServerMessage) => {
      if (msg.type === 'sync:pushed' && msg.workspaceId === workspaceId) {
        setSnapshots((prev) =>
          prev.some((s) => s.id === msg.snapshot.id) ? prev : [msg.snapshot, ...prev],
        );
        if (!selectedSnapshotId) {
          void api
            .getZeroGitSnapshotDetail(workspaceId, msg.snapshot.id)
            .then((detail) => setRemoteFiles(detail.files))
            .catch(() => {});
        }
      }
    });
    return unsubscribe;
  }, [selectedSnapshotId, workspaceId]);

  const computeAndSetDiff = useCallback(
    async (localList: FileManifestEntry[], remoteList: FileManifestEntry[]) => {
      if (localList.length === 0) return EMPTY_DIFF;
      const summary = isDesktop
        ? await computeProjectDiff(localList, remoteList)
        : compareManifestsClientFallback(localList, remoteList);
      setDiffSummary(summary);
      return summary;
    },
    [isDesktop],
  );

  // Recompute diff whenever local manifest or selected remote snapshot changes
  useEffect(() => {
    if (localManifest.length === 0) return;
    let cancelled = false;
    const remoteManifest = activeRemoteSnapshot?.manifest || [];
    const run = async () => {
      const summary = isDesktop
        ? await computeProjectDiff(localManifest, remoteManifest)
        : compareManifestsClientFallback(localManifest, remoteManifest);
      if (!cancelled) setDiffSummary(summary);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeRemoteSnapshot, isDesktop, localManifest]);

  // Auto-scan previously linked desktop folder on mount
  useEffect(() => {
    if (!isDesktop || !localFolder) return;
    let cancelled = false;
    const t0 = performance.now();
    scanProjectFiles(localFolder)
      .then((manifest) => {
        if (cancelled) return;
        setLocalManifest(manifest);
        setScanMs(Math.max(1, Math.round(performance.now() - t0)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDesktop, localFolder, workspaceId]);

  const scanFolderAtPath = useCallback(
    async (folderPath: string, silent = false) => {
      if (!folderPath || !isDesktop) return;
      setScanning(true);
      const t0 = performance.now();
      try {
        const manifest = await scanProjectFiles(folderPath);
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        setLocalManifest(manifest);
        setScanMs(elapsed);
        await computeAndSetDiff(manifest, activeRemoteSnapshot?.manifest || []);
        if (!silent) {
          onToast(
            'info',
            L(
              `Pemindaian SHA-256 selesai: ${manifest.length} berkas dipindai dalam ${elapsed} ms.`,
              `SHA-256 scan finished: ${manifest.length} files hashed in ${elapsed} ms.`,
            ),
          );
        }
      } catch (err) {
        onToast(
          'error',
          err instanceof Error
            ? err.message
            : L('Gagal memindai folder proyek.', 'Failed to scan project folder.'),
        );
      } finally {
        setScanning(false);
      }
    },
    [L, activeRemoteSnapshot, computeAndSetDiff, isDesktop, onToast],
  );

  const linkNativeFolder = useCallback(async () => {
    if (!isDesktop) return;
    try {
      const picked = await pickLocalProjectFolder(
        L('Pilih Folder Proyek Lokal untuk Zero-Git Sync', 'Select Local Project Folder for Zero-Git Sync'),
      );
      if (!picked) return;
      window.localStorage.setItem(`${FOLDER_STORAGE_PREFIX}${workspaceId}`, picked);
      setLocalFolder(picked);
      await scanFolderAtPath(picked, false);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : L('Gagal memilih folder proyek.', 'Failed to pick project folder.'),
      );
    }
  }, [L, isDesktop, onToast, scanFolderAtPath, workspaceId]);

  const scanBrowserFolderSelection = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setScanning(true);
      const t0 = performance.now();
      try {
        const nextManifest: FileManifestEntry[] = [];
        const fileMap = new Map<string, File>();
        let rootName = 'local-project';

        for (const file of Array.from(fileList)) {
          const relRaw = file.webkitRelativePath || file.name;
          const parts = relRaw.split('/').filter(Boolean);
          if (parts.length > 1) {
            rootName = parts[0];
          }
          const relParts = parts.length > 1 ? parts.slice(1) : parts;
          if (relParts.some((seg) => IGNORED_BROWSER_SEGMENTS.has(seg))) continue;
          if (file.size > 10 * 1024 * 1024) continue;

          const relPath = relParts.join('/');
          const buf = await file.arrayBuffer();
          const hash = await sha256HexBrowser(buf);
          const bytes = new Uint8Array(buf);
          const isText = !bytes.includes(0);

          nextManifest.push({
            relative_path: relPath,
            hash,
            size: file.size,
            is_text: isText,
          });
          fileMap.set(relPath, file);
        }

        nextManifest.sort((a, b) => a.relative_path.localeCompare(b.relative_path));
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        setBrowserFileMap(fileMap);
        setLocalFolder(`[Browser] ${rootName}`);
        setLocalManifest(nextManifest);
        setScanMs(elapsed);
        await computeAndSetDiff(nextManifest, activeRemoteSnapshot?.manifest || []);
        onToast(
          'info',
          L(
            `Pemindaian folder browser selesai: ${nextManifest.length} berkas (${elapsed} ms).`,
            `Browser folder scan finished: ${nextManifest.length} files (${elapsed} ms).`,
          ),
        );
      } catch (err) {
        onToast(
          'error',
          err instanceof Error
            ? err.message
            : L('Gagal memindai berkas dari browser.', 'Failed to scan browser files.'),
        );
      } finally {
        setScanning(false);
      }
    },
    [L, activeRemoteSnapshot, computeAndSetDiff, onToast],
  );

  const inspectFileDiff = useCallback(
    async (filePath: string, changeType: 'added' | 'modified' | 'deleted') => {
      setInspectedFile(filePath);
      setLoadingDiff(true);
      try {
        const remoteMatch = remoteFiles.find((f) => f.relative_path === filePath);
        const remoteText =
          remoteMatch && remoteMatch.encoding === 'utf8'
            ? remoteMatch.content
            : remoteMatch
              ? `[Binary asset • ${(remoteMatch.size / 1024).toFixed(1)} KB]`
              : '';

        let localText = '';
        if (changeType !== 'deleted') {
          if (isDesktop && localFolder) {
            const items = await readLocalFilesContent(localFolder, [filePath]);
            const localItem = items[0];
            if (localItem) {
              localText =
                localItem.encoding === 'utf8'
                  ? localItem.content
                  : `[Binary asset • ${(localItem.size / 1024).toFixed(1)} KB]`;
            }
          } else {
            const browserFile = browserFileMap.get(filePath);
            if (browserFile) {
              localText = await browserFile.text();
            }
          }
        }

        if (isDesktop) {
          const unified = await computeLineDiff(remoteText, localText, filePath);
          setInspectedDiffText(
            unified ||
              (changeType === 'added'
                ? localText
                    .split(/\r?\n/)
                    .map((l) => `+${l}`)
                    .join('\n')
                : L('Tidak ada perbedaan teks.', 'No text differences.')),
          );
        } else {
          setInspectedDiffText(formatSimpleUnifiedDiff(remoteText, localText, filePath));
        }
      } catch (err) {
        setInspectedDiffText(
          err instanceof Error
            ? err.message
            : L('Gagal membaca diff berkas.', 'Failed to load file diff.'),
        );
      } finally {
        setLoadingDiff(false);
      }
    },
    [L, browserFileMap, isDesktop, localFolder, remoteFiles],
  );

  const pushSnapshot = useCallback(
    async (message: string, taskCode?: string | null) => {
      if (localManifest.length === 0) {
        onToast(
          'error',
          L(
            'Pilih dan pindai folder proyek lokal terlebih dahulu.',
            'Select and scan a local project folder first.',
          ),
        );
        return false;
      }

      const pathsToUpload = Array.from(
        new Set([...activeDiffSummary.added, ...activeDiffSummary.modified]),
      );
      setPushing(true);
      try {
        let payloads: SyncFilePayload[] = [];
        if (pathsToUpload.length > 0) {
          if (isDesktop) {
            payloads = await readLocalFilesContent(localFolder, pathsToUpload);
          } else {
            for (const p of pathsToUpload) {
              const file = browserFileMap.get(p);
              if (!file) continue;
              const buf = await file.arrayBuffer();
              const hash = await sha256HexBrowser(buf);
              const bytes = new Uint8Array(buf);
              const isText = !bytes.includes(0);
              const content = isText
                ? new TextDecoder().decode(bytes)
                : btoa(String.fromCharCode(...bytes));
              payloads.push({
                relative_path: p,
                hash,
                size: file.size,
                encoding: isText ? 'utf8' : 'base64',
                content,
              });
            }
          }
        }

        const { snapshot } = await api.pushZeroGitSnapshot(workspaceId, {
          message: message.trim() || L('Sinkronisasi snapshot lokal', 'Local snapshot sync'),
          taskCode: taskCode || null,
          manifest: localManifest,
          files: payloads,
        });

        setSnapshots((prev) => [snapshot, ...prev]);
        setSelectedSnapshotId(snapshot.id);
        const detail = await api.getZeroGitSnapshotDetail(workspaceId, snapshot.id);
        setRemoteFiles(detail.files);

        realtimeClient.broadcastWorkspaceEvent(workspaceId, {
          type: 'sync:pushed',
          workspaceId,
          snapshot,
        });

        onToast(
          'success',
          L(
            `Push Snapshot v${snapshot.version} berhasil (${snapshot.changedCount} perubahan disinkronkan)!`,
            `Pushed Snapshot v${snapshot.version} (${snapshot.changedCount} changes synced)!`,
          ),
        );
        return true;
      } catch (err) {
        onToast(
          'error',
          err instanceof Error
            ? err.message
            : L('Gagal mengunggah Zero-Git Snapshot.', 'Failed to push Zero-Git Snapshot.'),
        );
        return false;
      } finally {
        setPushing(false);
      }
    },
    [
      L,
      activeDiffSummary.added,
      activeDiffSummary.modified,
      browserFileMap,
      isDesktop,
      localFolder,
      localManifest,
      onToast,
      workspaceId,
    ],
  );

  const pullSnapshot = useCallback(
    async (snapshotId?: string) => {
      const targetId = snapshotId || activeRemoteSnapshot?.id;
      if (!targetId) {
        onToast('info', L('Belum ada snapshot tim untuk di-pull.', 'No team snapshot to pull yet.'));
        return;
      }
      if (!isDesktop) {
        onToast(
          'info',
          L(
            'Menulis file 1-klik ke disk lokal memerlukan CodePulse Desktop (.exe). Jalankan aplikasi versi Windows untuk Pull Sync otomatis.',
            '1-Click disk Pull Sync requires CodePulse Desktop (.exe). Run the Windows app for automatic folder synchronization.',
          ),
        );
        return;
      }
      if (!localFolder) {
        onToast(
          'error',
          L(
            'Tautkan folder proyek lokal Anda terlebih dahulu sebelum Pull Sync.',
            'Link your local project folder first before Pull Sync.',
          ),
        );
        return;
      }

      setPulling(true);
      try {
        const detail = await api.getZeroGitSnapshotDetail(workspaceId, targetId);
        const remoteSet = new Set(detail.snapshot.manifest.map((m) => m.relative_path));
        const pathsToDelete = localManifest
          .map((l) => l.relative_path)
          .filter((p) => !remoteSet.has(p));

        const res = await applyRemoteSnapshot(localFolder, detail.files, pathsToDelete);
        setRemoteFiles(detail.files);
        await scanFolderAtPath(localFolder, true);
        setInspectedFile(null);

        onToast(
          'success',
          L(
            `Pull Sync v${detail.snapshot.version} selesai: ${res.written} berkas ditulis, ${res.deleted} berkas dihapus.`,
            `Pull Sync v${detail.snapshot.version} complete: ${res.written} written, ${res.deleted} deleted.`,
          ),
        );
      } catch (err) {
        onToast(
          'error',
          err instanceof Error
            ? err.message
            : L('Gagal menyinkronkan snapshot ke folder lokal.', 'Failed to pull snapshot locally.'),
        );
      } finally {
        setPulling(false);
      }
    },
    [
      L,
      activeRemoteSnapshot?.id,
      isDesktop,
      localFolder,
      localManifest,
      onToast,
      scanFolderAtPath,
      workspaceId,
    ],
  );

  return {
    isDesktop,
    localFolder,
    snapshots,
    activeRemoteSnapshot,
    selectedSnapshotId,
    setSelectedSnapshotId,
    remoteFiles,
    localManifest,
    diffSummary: activeDiffSummary,
    scanMs,
    loadingSnapshots,
    scanning,
    pushing,
    pulling,
    inspectedFile,
    inspectedDiffText,
    loadingDiff,
    refreshSnapshots,
    linkNativeFolder,
    scanFolderAtPath,
    scanBrowserFolderSelection,
    inspectFileDiff,
    pushSnapshot,
    pullSnapshot,
  };
}
