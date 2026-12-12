import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Laptop,
  Monitor,
  Play,
  RefreshCw,
  Rocket,
  Smartphone,
  Square,
  Tablet,
  Terminal,
} from 'lucide-react';
import type {
  RealtimeServerMessage,
  TeamPreviewSnapshot,
  Workspace,
} from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';
import { useLanguage } from '../../lib/i18nContext.ts';
import { realtimeClient } from '../../lib/realtime.ts';
import {
  buildTeamPreview,
  isTauriRuntime,
  pickLocalProjectFolder,
  startLocalPreview,
  stopLocalPreview,
  type PreviewServerInfo,
} from '../../lib/tauriBridge.ts';

const FOLDER_STORAGE_PREFIX = 'cp_zerogit_folder_';

interface TeamPreviewPanelProps {
  workspace: Workspace;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type ViewportMode = 'desktop' | 'tablet' | 'mobile';

export function TeamPreviewPanel({
  workspace,
  onToast,
}: TeamPreviewPanelProps) {
  const { L, locale } = useLanguage();
  const isDesktop = isTauriRuntime();

  const [localFolder, setLocalFolder] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(`${FOLDER_STORAGE_PREFIX}${workspace.id}`) || '';
  });
  const [label, setLabel] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [outputDir, setOutputDir] = useState('');

  const [previews, setPreviews] = useState<TeamPreviewSnapshot[]>([]);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null);
  const [refreshingList, setRefreshingList] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildLogs, setBuildLogs] = useState<string[]>([]);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [serverInfo, setServerInfo] = useState<PreviewServerInfo | null>(null);
  const [activePreview, setActivePreview] = useState<TeamPreviewSnapshot | null>(null);
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [frameKey, setFrameKey] = useState(0);

  const loadingList = loadedWorkspaceId !== workspace.id || refreshingList;

  const loadPreviews = useCallback(async () => {
    setRefreshingList(true);
    try {
      const { previews: list } = await api.listTeamPreviews(workspace.id);
      setPreviews(list);
      setLoadedWorkspaceId(workspace.id);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : L('Gagal memuat daftar Team Preview.', 'Failed to load Team Previews.'),
      );
    } finally {
      setRefreshingList(false);
    }
  }, [L, onToast, workspace.id]);

  useEffect(() => {
    let cancelled = false;
    api
      .listTeamPreviews(workspace.id)
      .then(({ previews: list }) => {
        if (!cancelled) setPreviews(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadedWorkspaceId(workspace.id);
      });
    return () => {
      cancelled = true;
    };
  }, [workspace.id]);

  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((msg: RealtimeServerMessage) => {
      if (msg.type === 'preview:published' && msg.workspaceId === workspace.id) {
        setPreviews((prev) =>
          prev.some((p) => p.id === msg.preview.id) ? prev : [msg.preview, ...prev],
        );
      }
    });
    return unsubscribe;
  }, [workspace.id]);

  async function handleChooseFolder() {
    if (!isDesktop) return;
    try {
      const picked = await pickLocalProjectFolder(
        L('Pilih Folder Proyek untuk Build Team Preview', 'Select Project Folder for Team Preview Build'),
      );
      if (picked) {
        window.localStorage.setItem(`${FOLDER_STORAGE_PREFIX}${workspace.id}`, picked);
        setLocalFolder(picked);
      }
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : L('Gagal memilih folder.', 'Failed to select folder.'),
      );
    }
  }

  async function handleBuildAndPublish(e: React.FormEvent) {
    e.preventDefault();
    if (!isDesktop) {
      onToast(
        'info',
        L(
          'Kompilasi lokal & kompresi .zip otomatis berjalan di CodePulse Desktop (.exe).',
          'Local compilation & .zip snapshot building runs in CodePulse Desktop (.exe).',
        ),
      );
      return;
    }
    if (!localFolder) {
      onToast(
        'error',
        L('Pilih folder proyek lokal terlebih dahulu.', 'Select a local project folder first.'),
      );
      return;
    }

    setBuilding(true);
    setBuildLogs([
      L(
        `[CodePulse] Memulai build lokal di ${localFolder}...`,
        `[CodePulse] Starting local build in ${localFolder}...`,
      ),
    ]);
    try {
      const built = await buildTeamPreview(localFolder, buildCommand, outputDir);
      setBuildLogs(built.logs);

      let uploadedStoragePath: string | undefined;
      let previewId: string | undefined;

      // For builds > 3 MB, use signed Supabase Storage upload URL directly to stay well below Vercel body limit
      if (built.archive_size_bytes > 3_000_000) {
        const prep = await api.createPreviewUploadUrl(workspace.id);
        if (prep.signed) {
          previewId = prep.previewId;
          const binaryStr = atob(built.zip_base64);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          const putRes = await fetch(prep.signed.signedUrl, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/zip' },
            body: bytes,
          });
          if (!putRes.ok) {
            throw new Error(`Signed upload failed (${putRes.status})`);
          }
          uploadedStoragePath = prep.signed.storagePath;
        }
      }

      const { preview } = await api.publishTeamPreview(workspace.id, {
        previewId,
        label: label.trim() || `${workspace.name} Build`,
        commandRan: built.command_ran,
        outputDir: built.output_dir,
        fileCount: built.file_count,
        archiveSizeBytes: built.archive_size_bytes,
        zipBase64: uploadedStoragePath ? undefined : built.zip_base64,
        storagePath: uploadedStoragePath,
      });

      setPreviews((prev) => [preview, ...prev]);
      setLabel('');

      realtimeClient.broadcastWorkspaceEvent(workspace.id, {
        type: 'preview:published',
        workspaceId: workspace.id,
        preview,
      });

      // Immediately mount the newly built preview inside the in-app frame!
      const info = await startLocalPreview(preview.id, built.zip_base64);
      setServerInfo(info);
      setActivePreview(preview);
      setFrameKey((k) => k + 1);

      onToast(
        'success',
        L(
          `Team Preview v${preview.version} diterbitkan & berjalan di ${info.url}`,
          `Team Preview v${preview.version} published & running at ${info.url}`,
        ),
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : L('Gagal membangun & menerbitkan Team Preview.', 'Failed to build & publish Team Preview.');
      setBuildLogs((prev) => [...prev, `[Error] ${msg}`]);
      onToast('error', msg);
    } finally {
      setBuilding(false);
    }
  }

  async function handleOpenPreview(preview: TeamPreviewSnapshot) {
    setLoadingPreviewId(preview.id);
    try {
      const { zipBase64 } = await api.downloadTeamPreview(workspace.id, preview.id);
      if (isDesktop) {
        const info = await startLocalPreview(preview.id, zipBase64);
        setServerInfo(info);
        setActivePreview(preview);
        setFrameKey((k) => k + 1);
        onToast(
          'success',
          L(
            `Pratinjau v${preview.version} dimuat (${info.files_served} berkas di ${info.url}).`,
            `Preview v${preview.version} mounted (${info.files_served} files at ${info.url}).`,
          ),
        );
      } else {
        // Web browser fallback: trigger clean .zip download
        const binaryStr = atob(zipBase64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${workspace.slug}-preview-v${preview.version}.zip`;
        a.click();
        URL.revokeObjectURL(url);
        onToast(
          'info',
          L(
            'Arsip .zip diunduh. Jalankan lewat CodePulse Desktop (.exe) untuk membuka pratinjau langsung di dalam jendela aplikasi.',
            'Downloaded preview .zip archive. Open in CodePulse Desktop (.exe) for instant embedded viewing.',
          ),
        );
      }
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : L('Gagal memuat pratinjau tim.', 'Failed to load team preview.'),
      );
    } finally {
      setLoadingPreviewId(null);
    }
  }

  async function handleStopServer() {
    await stopLocalPreview();
    setServerInfo(null);
    setActivePreview(null);
  }

  return (
    <div className="space-y-6">
      {/* Top Studio Header */}
      <div className="cp-panel rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold">
              <Globe className="w-3.5 h-3.5" />
              {L('IN-APP TEAM SNAPSHOT PREVIEW', 'IN-APP TEAM SNAPSHOT PREVIEW')}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md border ${
                isDesktop
                  ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                  : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
              }`}
            >
              <Laptop className="w-3 h-3" />
              {isDesktop
                ? L('TinyHTTP Embedded Server Siap', 'TinyHTTP Embedded Server Ready')
                : L('Mode Unduh Web', 'Web Download Mode')}
            </span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">
            {L(
              'Pratinjau Aplikasi Privat Tim (Tanpa Hosting Publik)',
              'Private In-App Team Preview (Zero Public Hosting)',
            )}
          </h1>
          <p className="text-xs text-zinc-400 max-w-2xl">
            {L(
              'Rust mengompilasi proyek lokal, mengompres hasil build (.zip) ke Supabase Storage privat, dan menjalankannya terisolasi di dalam jendela CodePulse lewat server lokal 127.0.0.1.',
              'Rust compiles your local project, compresses the build output (.zip) to private Supabase Storage, and runs it isolated inside CodePulse via a local 127.0.0.1 server.',
            )}
          </p>
        </div>

        {isDesktop && (
          <button
            type="button"
            onClick={() => void handleChooseFolder()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-semibold transition cursor-pointer shrink-0"
          >
            <FolderOpen className="w-4 h-4 text-cyan-400" />
            <span>
              {localFolder
                ? L('Ubah Folder Build', 'Change Build Folder')
                : L('Pilih Folder Proyek', 'Select Project Folder')}
            </span>
          </button>
        )}
      </div>

      {/* Publish Builder + Team Preview List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Publish Team Preview Composer */}
        <div className="lg:col-span-6 cp-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Rocket className="w-4 h-4 text-indigo-400" />
              <span>{L('Publish Team Preview Baru', 'Publish New Team Preview')}</span>
            </h2>
            {localFolder && (
              <code className="text-[10px] font-mono text-cyan-300 bg-zinc-950 px-2 py-0.5 rounded border border-white/10 truncate max-w-[200px]">
                {localFolder}
              </code>
            )}
          </div>

          <form onSubmit={handleBuildAndPublish} className="space-y-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {L('Label Pratinjau', 'Preview Label')}
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={L(
                  'mis. Sprint 2 — Fitur Login & Papan Kanban',
                  'e.g. Sprint 2 — Login Flow & Kanban Board',
                )}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L('Perintah Build (Opsional)', 'Build Command (Optional)')}
                </label>
                <input
                  type="text"
                  value={buildCommand}
                  onChange={(e) => setBuildCommand(e.target.value)}
                  placeholder={L('Otomatis: npm run build', 'Auto: npm run build')}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L('Folder Output (Opsional)', 'Output Folder (Optional)')}
                </label>
                <input
                  type="text"
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                  placeholder={L('Otomatis: dist / build / out', 'Auto: dist / build / out')}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={building || (isDesktop && !localFolder)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 text-zinc-950 text-xs font-bold shadow-lg transition cursor-pointer disabled:opacity-45"
            >
              <Archive className="w-4 h-4" />
              <span>
                {building
                  ? L('Membangun & Mengunggah .zip...', 'Building & Uploading .zip...')
                  : L('Build & Publish Team Preview', 'Build & Publish Team Preview')}
              </span>
            </button>
          </form>

          {buildLogs.length > 0 && (
            <div className="rounded-xl bg-[#06070b] border border-white/10 p-3 font-mono text-[11px] text-zinc-300 space-y-1 max-h-36 overflow-y-auto">
              <div className="flex items-center gap-1.5 text-cyan-400 mb-1">
                <Terminal className="w-3 h-3" />
                <span>{L('Log Builder Rust', 'Rust Builder Output')}</span>
              </div>
              {buildLogs.map((line, idx) => (
                <div
                  key={idx}
                  className={
                    line.startsWith('[Error]')
                      ? 'text-rose-300'
                      : line.startsWith('[CodePulse Builder]')
                        ? 'text-emerald-300'
                        : 'text-zinc-400'
                  }
                >
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Published Team Snapshots List */}
        <div className="lg:col-span-6 cp-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" />
              <span>{L('Snapshot Build Tersedia', 'Published Build Snapshots')}</span>
            </h2>
            <button
              type="button"
              onClick={() => void loadPreviews()}
              className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
            >
              {L('Segarkan', 'Refresh')}
            </button>
          </div>

          {loadingList ? (
            <div className="space-y-2.5">
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
            </div>
          ) : previews.length === 0 ? (
            <div className="p-8 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center text-xs text-zinc-500">
              {L(
                'Belum ada Team Snapshot Preview. Klik Build & Publish Team Preview di kiri untuk membagikan pratinjau build internal kepada tim.',
                'No Team Snapshot Previews yet. Click Build & Publish Team Preview on the left to share an internal build preview with teammates.',
              )}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
              {previews.map((item) => {
                const isRunning = activePreview?.id === item.id && Boolean(serverInfo);
                const isBusy = loadingPreviewId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition ${
                      isRunning
                        ? 'bg-cyan-500/10 border-cyan-400/45'
                        : 'bg-zinc-950/85 border-white/8'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-semibold">
                          v{item.version}
                        </span>
                        <span className="text-xs font-semibold text-white truncate">
                          {item.label}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-400">
                        <span>@{item.authorUsername}</span>
                        <span>•</span>
                        <span>{item.fileCount} {L('berkas', 'files')}</span>
                        <span>•</span>
                        <span>{(item.archiveSizeBytes / 1024).toFixed(1)} KB</span>
                        <span>•</span>
                        <span>
                          {new Date(item.createdAt).toLocaleTimeString(
                            locale === 'id' ? 'id-ID' : 'en-US',
                          )}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleOpenPreview(item)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 shrink-0 ${
                        isRunning
                          ? 'bg-emerald-500/20 border border-emerald-500/35 text-emerald-200'
                          : 'bg-white hover:bg-zinc-200 text-zinc-950'
                      }`}
                    >
                      {isDesktop ? (
                        <Play className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isBusy
                          ? L('Memuat...', 'Loading...')
                          : isDesktop
                            ? isRunning
                              ? L('Muat Ulang Preview', 'Reload Preview')
                              : L('Buka di Aplikasi', 'Launch In-App')
                            : L('Unduh .zip', 'Download .zip')}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Embedded Isolated App Frame */}
      <div className="cp-panel rounded-2xl overflow-hidden border border-white/10">
        <div className="px-4 py-3 bg-zinc-950/90 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/70" />
            </div>
            <div className="px-3 py-1 rounded-lg bg-zinc-900 border border-white/10 text-[11px] font-mono text-cyan-300 truncate max-w-[320px]">
              {serverInfo
                ? `${serverInfo.url} (v${activePreview?.version || 1} — ${activePreview?.label || ''})`
                : L('http://127.0.0.1:<port>/ (Siaga)', 'http://127.0.0.1:<port>/ (Standby)')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center rounded-lg bg-zinc-900 border border-white/10 p-0.5">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewport === 'desktop' ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'
                }`}
                title={L('Tampilan Desktop', 'Desktop View')}
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport('tablet')}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewport === 'tablet' ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'
                }`}
                title={L('Tampilan Tablet', 'Tablet View')}
              >
                <Tablet className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewport === 'mobile' ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'
                }`}
                title={L('Tampilan Ponsel', 'Mobile View')}
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
            </div>

            {serverInfo && (
              <>
                <button
                  type="button"
                  onClick={() => setFrameKey((k) => k + 1)}
                  className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 cursor-pointer"
                  title={L('Muat Ulang Pratinjau', 'Reload Preview')}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <a
                  href={serverInfo.url}
                  target="_blank"
                  rel="noreferrer"
                  className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300"
                  title={L('Buka di Browser Eksternal', 'Open in External Browser')}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleStopServer()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-[11px] font-medium cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  <span>{L('Tutup Preview', 'Stop')}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bg-[#050609] p-4 flex justify-center min-h-[500px]">
          {serverInfo ? (
            <iframe
              key={`${serverInfo.preview_id}-${frameKey}`}
              src={serverInfo.url}
              title={activePreview?.label || 'CodePulse In-App Team Preview'}
              className={`bg-white rounded-xl border border-white/15 shadow-2xl transition-all duration-200 ${
                viewport === 'mobile'
                  ? 'w-[390px] h-[640px]'
                  : viewport === 'tablet'
                    ? 'w-[768px] h-[600px]'
                    : 'w-full h-[600px]'
              }`}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-center space-y-3 py-20 px-6 max-w-md">
              <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-white/10 flex items-center justify-center">
                <Globe className="w-6 h-6 text-cyan-400" />
              </div>
              <div className="text-sm font-semibold text-zinc-200">
                {L('Belum Ada Pratinjau Tim Yang Dijalankan', 'No Team Preview Running Yet')}
              </div>
              <p className="text-xs text-zinc-500 leading-relaxed">
                {L(
                  'Klik "Buka di Aplikasi" pada salah satu snapshot di atas (atau "Build & Publish Team Preview") untuk menjalankan hasil build secara aman dan terisolasi di dalam CodePulse Desktop.',
                  'Click "Launch In-App" on any snapshot above (or "Build & Publish Team Preview") to run the compiled build cleanly isolated inside CodePulse Desktop.',
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

