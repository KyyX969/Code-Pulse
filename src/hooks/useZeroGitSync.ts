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
import {
  extractFolderBasename,
  FOLDER_STORAGE_PREFIX,
  joinLocalFolderPath,
  pushZeroGitSnapshotWithChunking,
  readSelectedLocalPayloads,
  sanitizeProjectFolderName,
  scanBrowserFileList,
} from '../lib/localFolderUpload.ts';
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

const EMPTY_DIFF: ZeroGitDiffSummary = { added: [], modified: [], deleted: [] };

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
  workspaceName?: string;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function useZeroGitSync({ workspaceId, workspaceName, onToast }: UseZeroGitSyncParams) {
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
    async (folderPath: string, silent = false, remoteManifestOverride?: FileManifestEntry[]) => {
      if (!folderPath || !isDesktop) return;
      setScanning(true);
      const t0 = performance.now();
      try {
        const manifest = await scanProjectFiles(folderPath);
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        setLocalManifest(manifest);
        setScanMs(elapsed);
        await computeAndSetDiff(
          manifest,
          remoteManifestOverride ?? activeRemoteSnapshot?.manifest ?? [],
        );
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
        const { folderLabel, manifest, fileMap } = await scanBrowserFileList(fileList);
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        setBrowserFileMap(fileMap);
        setLocalFolder(folderLabel);
        setLocalManifest(manifest);
        setScanMs(elapsed);
        await computeAndSetDiff(manifest, activeRemoteSnapshot?.manifest || []);
        onToast(
          'info',
          L(
            `Pemindaian folder browser selesai: ${manifest.length} berkas (${elapsed} ms).`,
            `Browser folder scan finished: ${manifest.length} files (${elapsed} ms).`,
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
        const payloads = await readSelectedLocalPayloads({
          folderPath: localFolder,
          relativePaths: pathsToUpload,
          browserFileMap,
        });

        const snapshot = await pushZeroGitSnapshotWithChunking({
          workspaceId,
          message: message.trim() || L('Sinkronisasi snapshot lokal', 'Local snapshot sync'),
          taskCode: taskCode || null,
          manifest: localManifest,
          payloads,
        });

        setSnapshots((prev) => [snapshot, ...prev]);
        setSelectedSnapshotId(snapshot.id);
        const detail = await api.getZeroGitSnapshotDetail(workspaceId, snapshot.id);
        setRemoteFiles(detail.files);

        onToast(
          'success',
          L(
            `Push v${snapshot.version} berhasil (${snapshot.changedCount} file disinkronkan)!`,
            `Push v${snapshot.version} succeeded (${snapshot.changedCount} files synced)!`,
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
        onToast(
          'info',
          L('Belum ada versi tim untuk di-pull.', 'No team version available to pull yet.'),
        );
        return;
      }
      if (!isDesktop) {
        onToast(
          'info',
          L(
            'Menulis file ke disk lokal memerlukan CodePulse Desktop (.exe). Jalankan aplikasi Windows untuk melakukan Pull otomatis.',
            'Writing files directly to disk requires CodePulse Desktop (.exe). Run the Windows app to Pull automatically.',
          ),
        );
        return;
      }

      const isFirstTimeClone = !localFolder;
      const cleanProjectName = sanitizeProjectFolderName(workspaceName || 'codepulse-project');
      let applyRootPath = localFolder;
      let targetLinkedFolder = localFolder;
      let subfolderPrefix = '';

      if (isFirstTimeClone) {
        try {
          const pickedParent = await pickLocalProjectFolder(
            L(
              `Pilih folder tempat menyimpan proyek "${cleanProjectName}"`,
              `Choose destination folder to save "${cleanProjectName}"`,
            ),
          );
          if (!pickedParent) {
            return;
          }
          const pickedMatchesProjectName =
            extractFolderBasename(pickedParent).toLowerCase() === cleanProjectName.toLowerCase();
          applyRootPath = pickedParent;
          targetLinkedFolder = pickedMatchesProjectName
            ? pickedParent
            : joinLocalFolderPath(pickedParent, cleanProjectName);
          subfolderPrefix = pickedMatchesProjectName ? '' : `${cleanProjectName}/`;
        } catch (err) {
          onToast(
            'error',
            err instanceof Error
              ? err.message
              : L(
                  'Gagal membuka pemilih folder tujuan.',
                  'Failed to open destination folder picker.',
                ),
          );
          return;
        }
      }

      setPulling(true);
      try {
        const detail = await api.getZeroGitSnapshotDetail(workspaceId, targetId);
        if (isFirstTimeClone && detail.files.length === 0) {
          onToast(
            'info',
            L(
              'Versi tim ini belum berisi file untuk diunduh.',
              'This team version does not contain any files yet.',
            ),
          );
          return;
        }

        const filesToApply = subfolderPrefix
          ? detail.files.map((file) => ({
              ...file,
              relative_path: `${subfolderPrefix}${file.relative_path.replace(/^[/\\]+/, '')}`,
            }))
          : detail.files;

        const remoteSet = new Set(detail.snapshot.manifest.map((m) => m.relative_path));
        const pathsToDelete = isFirstTimeClone
          ? []
          : localManifest.map((l) => l.relative_path).filter((p) => !remoteSet.has(p));

        const res = await applyRemoteSnapshot(applyRootPath, filesToApply, pathsToDelete);
        if (isFirstTimeClone && typeof window !== 'undefined') {
          window.localStorage.setItem(`${FOLDER_STORAGE_PREFIX}${workspaceId}`, targetLinkedFolder);
          setLocalFolder(targetLinkedFolder);
        }

        setSelectedSnapshotId(detail.snapshot.id);
        setRemoteFiles(detail.files);
        await scanFolderAtPath(targetLinkedFolder, true, detail.snapshot.manifest);
        setInspectedFile(null);

        onToast(
          'success',
          isFirstTimeClone
            ? L(
                `Pull v${detail.snapshot.version} selesai (${res.written} file disimpan di ${targetLinkedFolder}).`,
                `Pull v${detail.snapshot.version} complete (${res.written} files saved to ${targetLinkedFolder}).`,
              )
            : L(
                `Pull v${detail.snapshot.version} selesai: ${res.written} file ditulis, ${res.deleted} file dihapus.`,
                `Pull v${detail.snapshot.version} complete: ${res.written} written, ${res.deleted} deleted.`,
              ),
        );
      } catch (err) {
        onToast(
          'error',
          err instanceof Error
            ? err.message
            : L(
                'Gagal menyinkronkan versi tim ke folder lokal.',
                'Failed to pull team version locally.',
              ),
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
      workspaceName,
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
