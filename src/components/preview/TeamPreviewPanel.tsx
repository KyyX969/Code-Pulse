import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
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
  Search,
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

export type TeamPreviewSubTab = 'build' | 'builds' | 'viewport';

interface TeamPreviewPanelProps {
  workspace: Workspace;
  activeSubTab?: TeamPreviewSubTab;
  onChangeSubTab?: (tab: TeamPreviewSubTab) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type ViewportMode = 'desktop' | 'tablet' | 'mobile';

export function TeamPreviewPanel({
  workspace,
  activeSubTab = 'build',
  onChangeSubTab,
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
  const [buildsQuery, setBuildsQuery] = useState('');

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

  const filteredPreviews = useMemo(() => {
    const q = buildsQuery.trim().toLowerCase();
    if (!q) return previews;
    return previews.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.authorUsername.toLowerCase().includes(q) ||
        `v${p.version}`.includes(q),
    );
  }, [buildsQuery, previews]);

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
        L(
          'Pilih Folder Proyek untuk Build Team Preview',
          'Select Project Folder for Team Preview Build',
        ),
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

      // Immediately mount the newly built preview and focus the Preview Viewport page
      const info = await startLocalPreview(preview.id, built.zip_base64);
      setServerInfo(info);
      setActivePreview(preview);
      setFrameKey((k) => k + 1);
      onChangeSubTab?.('viewport');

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
        onChangeSubTab?.('viewport');
        onToast(
          'success',
          L(
            `Pratinjau v${preview.version} dimuat (${info.files_served} berkas di ${info.url}).`,
            `Preview v${preview.version} mounted (${info.files_served} files at ${info.url}).`,
          ),
        );
      } else {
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

  /* ============================================================================
   * PAGE 1: Build & Publish Studio
   * ============================================================================ */
  if (activeSubTab === 'build') {
    return (
      <div className="space-y-6">
        <div className="cp-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-1.5 min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                {L('IN-APP TEAM SNAPSHOT PREVIEW', 'IN-APP TEAM SNAPSHOT PREVIEW')}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md border ${
                  isDesktop
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                    : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
                }`}
              >
                <Laptop className="w-3 h-3 shrink-0" />
                {isDesktop
                  ? L('TinyHTTP Embedded Server Siap', 'TinyHTTP Embedded Server Ready')
                  : L('Mode Unduh Web', 'Web Download Mode')}
              </span>
            </div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {L('Build & Publish Snapshot Pratinjau', 'Build & Publish Preview Snapshot')}
            </h1>
            <p className="text-xs text-zinc-400">
              {L(
                'Rust mengompilasi proyek lokal, mengemas hasil build (.zip) ke Supabase Storage privat, dan siap dibuka tim terisolasi lewat server 127.0.0.1.',
                'Rust compiles your local project, packages the build (.zip) to private Supabase Storage, ready for teammates inside isolated 127.0.0.1 preview windows.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isDesktop && (
              <button
                type="button"
                onClick={() => void handleChooseFolder()}
                className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>
                  {localFolder
                    ? L('Ubah Folder Build', 'Change Build Folder')
                    : L('Pilih Folder Proyek', 'Select Project Folder')}
                </span>
              </button>
            )}
            {onChangeSubTab && (
              <button
                type="button"
                onClick={() => onChangeSubTab('builds')}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {L(`Snapshot Build (${previews.length})`, `Build Snapshots (${previews.length})`)}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Build Composer */}
          <div className="lg:col-span-7 cp-panel rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Rocket className="w-4 h-4 text-indigo-400 shrink-0" />
                <span>{L('Publish Team Preview Baru', 'Publish New Team Preview')}</span>
              </h2>
              {localFolder ? (
                <code className="text-[11px] font-mono text-cyan-300 bg-zinc-950 px-2.5 py-1 rounded-lg border border-white/10 truncate max-w-[300px]">
                  {localFolder}
                </code>
              ) : (
                <span className="text-[11px] text-zinc-500">
                  {L('Belum ada folder dipilih', 'No folder selected')}
                </span>
              )}
            </div>

            <form onSubmit={handleBuildAndPublish} className="space-y-4">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1.5">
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
                  className="w-full h-10 px-3.5 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1.5">
                    {L('Perintah Build (Opsional)', 'Build Command (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={buildCommand}
                    onChange={(e) => setBuildCommand(e.target.value)}
                    placeholder={L('Otomatis: npm run build', 'Auto: npm run build')}
                    className="w-full h-10 px-3 rounded-xl bg-zinc-950 border border-white/10 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1.5">
                    {L('Folder Output (Opsional)', 'Output Folder (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder={L('Otomatis: dist / build / out', 'Auto: dist / build / out')}
                    className="w-full h-10 px-3 rounded-xl bg-zinc-950 border border-white/10 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={building || (isDesktop && !localFolder)}
                  className="h-10 inline-flex items-center gap-2 px-5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 text-zinc-950 text-xs font-bold shadow-lg transition cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Archive className="w-4 h-4 shrink-0" />
                  <span>
                    {building
                      ? L('Membangun & Mengunggah .zip...', 'Building & Uploading .zip...')
                      : L('Build & Publish Team Preview', 'Build & Publish Team Preview')}
                  </span>
                </button>

                {serverInfo && onChangeSubTab && (
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('viewport')}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {L(
                        `Buka Layar Pratinjau (v${activePreview?.version || 1})`,
                        `Open Preview Screen (v${activePreview?.version || 1})`,
                      )}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Live Builder Logs */}
          <div className="lg:col-span-5 cp-panel rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>{L('Log Builder Rust', 'Rust Builder Output')}</span>
              </h2>
              <span className="text-[11px] font-mono text-zinc-500">
                {building ? L('Membangun...', 'Building...') : L('Siaga', 'Standby')}
              </span>
            </div>

            {buildLogs.length === 0 ? (
              <div className="h-56 rounded-xl bg-[#06070b] border border-white/10 p-5 flex items-center justify-center text-center text-xs text-zinc-500">
                {L(
                  'Output kompilasi Rust & kompresi .zip akan mengalir di terminal ini saat Anda memulai Build.',
                  'Rust build & .zip packaging logs will stream here once you trigger a build.',
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-[#06070b] border border-white/10 p-4 font-mono text-[11px] text-zinc-300 space-y-1 h-64 overflow-y-auto">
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
        </div>
      </div>
    );
  }

  /* ============================================================================
   * PAGE 2: Published Build Snapshots
   * ============================================================================ */
  if (activeSubTab === 'builds') {
    return (
      <div className="space-y-6">
        <div className="cp-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{L('DAFTAR BUILD TIM', 'TEAM BUILD ARCHIVES')}</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {previews.length} {L('build tersedia', 'builds available')}
              </span>
            </div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {L('Snapshot Build Tersedia', 'Published Build Snapshots')}
            </h1>
            <p className="text-xs text-zinc-400">
              {L(
                'Jalankan snapshot build rekan tim secara instan di dalam layar pratinjau CodePulse atau unduh arsip .zip.',
                'Launch any teammate build snapshot directly inside CodePulse’s isolated preview frame or download its .zip bundle.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="relative w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={buildsQuery}
                onChange={(e) => setBuildsQuery(e.target.value)}
                placeholder={L('Cari build, versi, @user...', 'Search build, version...')}
                className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadPreviews()}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${loadingList ? 'animate-spin' : ''}`}
              />
              <span>{L('Segarkan', 'Refresh')}</span>
            </button>
            {onChangeSubTab && (
              <button
                type="button"
                onClick={() => onChangeSubTab('build')}
                className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Rocket className="w-3.5 h-3.5 shrink-0" />
                <span>{L('Build Baru', 'New Build')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="cp-panel rounded-2xl p-5">
          {loadingList ? (
            <div className="space-y-2.5">
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
            </div>
          ) : filteredPreviews.length === 0 ? (
            <div className="p-10 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center space-y-3 text-xs text-zinc-400">
              <p>
                {previews.length === 0
                  ? L(
                      'Belum ada Team Snapshot Preview. Buat build pertama Anda untuk membagikan pratinjau internal kepada tim.',
                      'No Team Snapshot Previews yet. Create your first build to share an internal preview with teammates.',
                    )
                  : L('Tidak ada snapshot yang cocok dengan filter.', 'No snapshots match that filter.')}
              </p>
              {previews.length === 0 && onChangeSubTab && (
                <button
                  type="button"
                  onClick={() => onChangeSubTab('build')}
                  className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Rocket className="w-3.5 h-3.5 shrink-0" />
                  <span>{L('Mulai Build & Publish', 'Go to Build & Publish')}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredPreviews.map((item) => {
                const isRunning = activePreview?.id === item.id && Boolean(serverInfo);
                const isBusy = loadingPreviewId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                      isRunning
                        ? 'bg-cyan-500/10 border-cyan-400/45'
                        : 'bg-zinc-950/85 border-white/8 hover:border-white/15'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-semibold">
                          v{item.version}
                        </span>
                        <span className="text-sm font-semibold text-white truncate">
                          {item.label}
                        </span>
                        {isRunning && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                            {L('Sedang Berjalan', 'Running')}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-400">
                        <span>@{item.authorUsername}</span>
                        <span>•</span>
                        <span>
                          {item.fileCount} {L('berkas', 'files')}
                        </span>
                        <span>•</span>
                        <span>{(item.archiveSizeBytes / 1024).toFixed(1)} KB</span>
                        <span>•</span>
                        <span>
                          {new Date(item.createdAt).toLocaleString(
                            locale === 'id' ? 'id-ID' : 'en-US',
                          )}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleOpenPreview(item)}
                      className={`h-9 inline-flex items-center gap-1.5 px-4 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                        isRunning
                          ? 'bg-emerald-500/20 border border-emerald-500/35 text-emerald-200'
                          : 'bg-white hover:bg-zinc-200 text-zinc-950'
                      }`}
                    >
                      {isDesktop ? (
                        <Play className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Download className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {isBusy
                          ? L('Memuat...', 'Loading...')
                          : isDesktop
                            ? isRunning
                              ? L('Muat Ulang & Fokus', 'Reload & Focus')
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
    );
  }

  /* ============================================================================
   * PAGE 3: Isolated Embedded App Preview Screen
   * ============================================================================ */
  return (
    <div className="space-y-4">
      <div className="cp-panel rounded-2xl overflow-hidden border border-white/10">
        <div className="px-4 py-3 bg-zinc-950/90 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/70" />
            </div>

            {previews.length > 0 && isDesktop && (
              <select
                value={activePreview?.id || ''}
                onChange={(e) => {
                  const chosen = previews.find((p) => p.id === e.target.value);
                  if (chosen) void handleOpenPreview(chosen);
                }}
                aria-label={L('Pilih versi preview', 'Select preview version')}
                className="h-8 px-2.5 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-500 cursor-pointer max-w-[220px]"
              >
                <option value="">{L('Pilih versi snapshot...', 'Pick snapshot version...')}</option>
                {previews.map((p) => (
                  <option key={p.id} value={p.id}>
                    v{p.version} — {p.label}
                  </option>
                ))}
              </select>
            )}

            <div className="px-3 py-1 rounded-lg bg-zinc-900 border border-white/10 text-[11px] font-mono text-cyan-300 truncate max-w-[300px]">
              {serverInfo
                ? `${serverInfo.url} (v${activePreview?.version || 1})`
                : L('http://127.0.0.1:<port>/ (Siaga)', 'http://127.0.0.1:<port>/ (Standby)')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="h-8 inline-flex items-center rounded-lg bg-zinc-900 border border-white/10 p-0.5">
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
                  className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3 h-3 shrink-0" />
                  <span>{L('Tutup Preview', 'Stop')}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bg-[#050609] p-4 flex justify-center min-h-[560px]">
          {serverInfo ? (
            <iframe
              key={`${serverInfo.preview_id}-${frameKey}`}
              src={serverInfo.url}
              title={activePreview?.label || 'CodePulse In-App Team Preview'}
              className={`bg-white rounded-xl border border-white/15 shadow-2xl transition-all duration-200 ${
                viewport === 'mobile'
                  ? 'w-[390px] h-[680px]'
                  : viewport === 'tablet'
                    ? 'w-[768px] h-[calc(100vh-14.5rem)] min-h-[560px]'
                    : 'w-full h-[calc(100vh-14.5rem)] min-h-[560px]'
              }`}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-center space-y-4 py-24 px-6 max-w-md">
              <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-white/10 flex items-center justify-center">
                <Globe className="w-6 h-6 text-cyan-400" />
              </div>
              <div className="text-sm font-semibold text-zinc-200">
                {L('Belum Ada Pratinjau Tim Yang Dijalankan', 'No Team Preview Running Yet')}
              </div>
              <p className="text-xs text-zinc-500 leading-relaxed">
                {L(
                  'Pilih snapshot dari menu di atas, buka halaman Snapshot Build, atau jalankan Build & Publish untuk menampilkan aplikasi secara terisolasi di jendela ini.',
                  'Pick a snapshot version above, open the Build Snapshots page, or run Build & Publish to launch the app isolated right here.',
                )}
              </p>
              {onChangeSubTab && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('builds')}
                    className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{L('Lihat Daftar Snapshot', 'Browse Snapshots')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('build')}
                    className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                  >
                    <Rocket className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>{L('Buat Build Baru', 'Build New Preview')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
