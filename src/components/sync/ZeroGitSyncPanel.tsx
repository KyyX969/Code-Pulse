import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  FileCode2,
  FileMinus2,
  FilePlus2,
  FileWarning,
  FolderOpen,
  HardDrive,
  History,
  Laptop,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { Task, Workspace } from '../../../shared/types.ts';
import { useZeroGitSync } from '../../hooks/useZeroGitSync.ts';
import { useLanguage } from '../../lib/i18nContext.ts';
import { sanitizeProjectFolderName } from '../../lib/localFolderUpload.ts';

export type ZeroGitSubTab = 'transfer' | 'history' | 'diff';

interface ZeroGitSyncPanelProps {
  workspace: Workspace;
  tasks: Task[];
  activeSubTab?: ZeroGitSubTab;
  onChangeSubTab?: (tab: ZeroGitSubTab) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function ZeroGitSyncPanel({
  workspace,
  tasks,
  activeSubTab = 'transfer',
  onChangeSubTab,
  onToast,
}: ZeroGitSyncPanelProps) {
  const { L, locale } = useLanguage();
  const browserFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [pushMessage, setPushMessage] = useState('');
  const [linkedTaskCode, setLinkedTaskCode] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [diffFilter, setDiffFilter] = useState<'all' | 'added' | 'modified' | 'deleted'>('all');
  const [diffQuery, setDiffQuery] = useState('');

  const sync = useZeroGitSync({
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    onToast,
  });
  const safeProjectFolder = useMemo(
    () => sanitizeProjectFolderName(workspace.name),
    [workspace.name],
  );

  const totalLocalChanges =
    sync.diffSummary.added.length +
    sync.diffSummary.modified.length +
    sync.diffSummary.deleted.length;

  const filteredSnapshots = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return sync.snapshots;
    return sync.snapshots.filter(
      (snap) =>
        snap.message.toLowerCase().includes(q) ||
        snap.authorUsername.toLowerCase().includes(q) ||
        `v${snap.version}`.includes(q) ||
        (snap.taskCode || '').toLowerCase().includes(q),
    );
  }, [historyQuery, sync.snapshots]);

  const diffEntries = useMemo(() => {
    const q = diffQuery.trim().toLowerCase();
    const list: Array<{ path: string; kind: 'added' | 'modified' | 'deleted' }> = [];
    if (diffFilter === 'all' || diffFilter === 'added') {
      for (const path of sync.diffSummary.added) list.push({ path, kind: 'added' });
    }
    if (diffFilter === 'all' || diffFilter === 'modified') {
      for (const path of sync.diffSummary.modified) list.push({ path, kind: 'modified' });
    }
    if (diffFilter === 'all' || diffFilter === 'deleted') {
      for (const path of sync.diffSummary.deleted) list.push({ path, kind: 'deleted' });
    }
    if (!q) return list;
    return list.filter((item) => item.path.toLowerCase().includes(q));
  }, [diffFilter, diffQuery, sync.diffSummary]);

  async function handlePush(e: React.FormEvent) {
    e.preventDefault();
    const ok = await sync.pushSnapshot(pushMessage, linkedTaskCode || null);
    if (ok) {
      setPushMessage('');
    }
  }

  function renderFolderActions() {
    return (
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {sync.isDesktop ? (
          <button
            type="button"
            onClick={() => void sync.linkNativeFolder()}
            className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-4 h-4 shrink-0" />
            <span>
              {sync.localFolder
                ? L('Ganti Folder Proyek', 'Change Project Folder')
                : L('Pilih Folder Lokal', 'Select Local Folder')}
            </span>
          </button>
        ) : (
          <>
            <input
              ref={browserFolderInputRef}
              type="file"
              // @ts-expect-error webkitdirectory is supported in Chromium/Edge/Firefox
              webkitdirectory=""
              multiple
              className="hidden"
              onChange={(e) => void sync.scanBrowserFolderSelection(e.target.files)}
            />
            <button
              type="button"
              onClick={() => browserFolderInputRef.current?.click()}
              className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>{L('Pindai Folder (Browser)', 'Scan Folder (Browser)')}</span>
            </button>
          </>
        )}

        {sync.localFolder && sync.isDesktop && (
          <button
            type="button"
            disabled={sync.scanning}
            onClick={() => void sync.scanFolderAtPath(sync.localFolder, false)}
            className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-medium transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${sync.scanning ? 'animate-pulse text-cyan-400' : ''}`}
            />
            <span>{sync.scanning ? L('Memindai...', 'Scanning...') : L('Pindai Ulang', 'Rescan')}</span>
          </button>
        )}
      </div>
    );
  }

  /* ============================================================================
   * PAGE 1: Push & Pull Sync
   * ============================================================================ */
  if (activeSubTab === 'transfer') {
    return (
      <div className="space-y-6">
        {/* Compact Header */}
        <div className="cp-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-1.5 min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                {L('SINKRONISASI PROYEK', 'PROJECT SYNC')}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md border ${
                  sync.isDesktop
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                    : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
                }`}
              >
                <Laptop className="w-3 h-3 shrink-0" />
                {sync.isDesktop
                  ? L('Sinkronisasi Lokal Aktif', 'Local Sync Active')
                  : L('Mode Browser (Baca Saja)', 'Browser Mode (Read-Only)')}
              </span>
              {sync.scanMs !== null && (
                <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 px-2 py-0.5 rounded-md tabular-nums">
                  {sync.localManifest.length} {L('berkas', 'files')} • {sync.scanMs} ms
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {L('Sinkronisasi Push & Pull', 'Push & Pull Sync')}
            </h1>
            <p className="text-xs text-zinc-400">
              {L(
                'Tautkan folder proyek lokal Anda untuk mengirim (Push) perubahan ke tim atau menarik (Pull) versi terbaru ke komputer Anda.',
                'Link your local project folder to Push changes to teammates or Pull the latest version to your machine.',
              )}
            </p>
          </div>

          {renderFolderActions()}
        </div>

        {/* Main Transfer Workspace Card */}
        <div className="cp-panel rounded-2xl p-6 space-y-5">
          {/* Linked Folder + Target Snapshot Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center gap-2.5 min-w-0">
              <HardDrive className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="text-xs font-semibold text-white whitespace-nowrap">
                {L('Folder Terhubung:', 'Linked Folder:')}
              </span>
              {sync.localFolder ? (
                <code className="text-[11px] font-mono text-cyan-300 bg-zinc-950 px-2.5 py-1 rounded-lg border border-white/10 truncate max-w-[420px]">
                  {sync.localFolder}
                </code>
              ) : (
                <span className="text-xs text-zinc-500">
                  {L('Belum ada folder ditautkan', 'No local folder linked yet')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {sync.activeRemoteSnapshot ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-lg bg-indigo-500/12 border border-indigo-500/25 text-indigo-200">
                  <span>
                    {L('Versi Tim:', 'Team Version:')} v{sync.activeRemoteSnapshot.version}
                  </span>
                  <span className="text-zinc-500">•</span>
                  <span className="text-zinc-300">@{sync.activeRemoteSnapshot.authorUsername}</span>
                </span>
              ) : (
                <span className="text-[11px] font-mono text-zinc-500">
                  {L('Belum ada versi tersimpan', 'No saved versions yet')}
                </span>
              )}

              {onChangeSubTab && (
                <button
                  type="button"
                  onClick={() => onChangeSubTab('history')}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[11px] font-medium text-zinc-200 transition cursor-pointer whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>
                    {L(
                      `Riwayat Versi (${sync.snapshots.length})`,
                      `Version History (${sync.snapshots.length})`,
                    )}
                  </span>
                </button>
              )}
            </div>
          </div>

          {!sync.localFolder && sync.activeRemoteSnapshot && (
            <div className="p-4 rounded-xl bg-emerald-500/8 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>
                    {L(
                      'Belum punya folder proyek ini di komputer Anda?',
                      "Don't have this project folder on your machine yet?",
                    )}
                  </span>
                </p>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  {sync.isDesktop
                    ? L(
                        `Versi tim v${sync.activeRemoteSnapshot.version} (${sync.activeRemoteSnapshot.manifest.length} berkas) sudah tersedia. Klik Pull di bawah lalu pilih tempat menyimpannya — folder "${safeProjectFolder}" akan dibuat otomatis dan seluruh file tim langsung diunduh.`,
                        `Team version v${sync.activeRemoteSnapshot.version} (${sync.activeRemoteSnapshot.manifest.length} files) is ready. Click Pull below and pick where to save it — folder "${safeProjectFolder}" will be created automatically and all team files downloaded.`,
                      )
                    : L(
                        `Versi tim v${sync.activeRemoteSnapshot.version} (${sync.activeRemoteSnapshot.manifest.length} berkas) sudah tersedia di cloud. Buka lewat CodePulse Desktop (.exe) untuk mengunduh proyek ke folder lokal.`,
                        `Team version v${sync.activeRemoteSnapshot.version} (${sync.activeRemoteSnapshot.manifest.length} files) is ready in the cloud. Use CodePulse Desktop (.exe) to Pull onto your machine.`,
                      )}
                </p>
              </div>
            </div>
          )}

          {/* 3-Column Diff Summary Cards (clean flex-gap so labels never collide with icons) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="p-4 rounded-xl bg-zinc-950/85 border border-emerald-500/20">
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span className="truncate">{L('File Ditambahkan', 'Files Added')}</span>
                <FilePlus2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-emerald-300 mt-1.5 tabular-nums">
                {sync.diffSummary.added.length}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-zinc-950/85 border border-amber-500/20">
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span className="truncate">{L('File Diubah', 'Files Modified')}</span>
                <FileWarning className="w-4 h-4 text-amber-400 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-amber-300 mt-1.5 tabular-nums">
                {sync.diffSummary.modified.length}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-zinc-950/85 border border-rose-500/20">
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span className="truncate">{L('File Tim / Terhapus', 'Team / Deleted')}</span>
                <FileMinus2 className="w-4 h-4 text-rose-400 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-rose-300 mt-1.5 tabular-nums">
                {sync.diffSummary.deleted.length}
              </div>
            </div>
          </div>

          {/* Push Composer Form */}
          <form onSubmit={handlePush} className="space-y-4 pt-1">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                value={pushMessage}
                onChange={(e) => setPushMessage(e.target.value)}
                placeholder={L(
                  'Catatan perubahan (mis. Selesai halaman login)',
                  'Change summary (e.g. Finished login page)',
                )}
                className="md:col-span-2 h-10 px-3.5 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
              />
              <select
                value={linkedTaskCode}
                onChange={(e) => setLinkedTaskCode(e.target.value)}
                className="h-10 px-3 rounded-xl bg-zinc-950 border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="">{L('Tanpa tugas tertaut', 'No linked task')}</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.taskCode}>
                    #{t.taskCode} — {t.title.slice(0, 26)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={sync.pushing || sync.localManifest.length === 0}
                  className="h-10 inline-flex items-center gap-2 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg transition cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>{sync.pushing ? L('Mengirim...', 'Pushing...') : 'Push'}</span>
                </button>

                <button
                  type="button"
                  disabled={sync.pulling || !sync.activeRemoteSnapshot}
                  onClick={() => void sync.pullSnapshot()}
                  className="h-10 inline-flex items-center gap-2 px-5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-xs font-semibold transition cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{sync.pulling ? L('Menarik...', 'Pulling...') : 'Pull'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {sync.localManifest.length > 0 &&
                  totalLocalChanges === 0 &&
                  sync.activeRemoteSnapshot && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium whitespace-nowrap">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{L('Selaras dengan tim', 'In sync with team')}</span>
                    </span>
                  )}

                {totalLocalChanges > 0 && onChangeSubTab && (
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('diff')}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-cyan-300 transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {L(
                        `Lihat ${totalLocalChanges} File Berbeda`,
                        `View ${totalLocalChanges} Changed Files`,
                      )}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    );
  }

  /* ============================================================================
   * PAGE 2: Team Cloud Snapshot History
   * ============================================================================ */
  if (activeSubTab === 'history') {
    return (
      <div className="space-y-6">
        <div className="cp-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{L('VERSI TERSIMPAN', 'SAVED VERSIONS')}</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {sync.snapshots.length} {L('versi tersimpan', 'saved versions')}
              </span>
            </div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {L('Riwayat Versi Proyek', 'Project Version History')}
            </h1>
            <p className="text-xs text-zinc-400">
              {L(
                'Pilih versi kode tim untuk di-Pull ke komputer Anda (jika belum menautkan folder, lokasi simpan akan diminta otomatis) atau lihat daftar file yang berubah.',
                'Pick any team version to Pull locally (destination folder will be requested automatically if none is linked yet) or compare its changed files.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder={L('Cari versi, pesan, @user...', 'Search version, note, @user...')}
                className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void sync.refreshSnapshots()}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${sync.loadingSnapshots ? 'animate-spin' : ''}`}
              />
              <span>{L('Segarkan', 'Refresh')}</span>
            </button>
            {onChangeSubTab && (
              <button
                type="button"
                onClick={() => onChangeSubTab('transfer')}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>{L('Kembali ke Push & Pull', 'Back to Push & Pull')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="cp-panel rounded-2xl p-5">
          {sync.loadingSnapshots ? (
            <div className="space-y-3">
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
              <div className="h-16 rounded-xl bg-zinc-900/70 animate-pulse" />
            </div>
          ) : filteredSnapshots.length === 0 ? (
            <div className="p-10 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center space-y-3">
              <p className="text-xs text-zinc-400">
                {sync.snapshots.length === 0
                  ? L(
                      'Belum ada snapshot Zero-Git yang diunggah di proyek ini. Unggah snapshot pertama Anda di halaman Push & Pull.',
                      'No Zero-Git snapshots pushed yet in this project. Push your first snapshot on the Push & Pull page.',
                    )
                  : L(
                      'Tidak ada snapshot yang cocok dengan filter pencarian.',
                      'No snapshots match your search filter.',
                    )}
              </p>
              {sync.snapshots.length === 0 && onChangeSubTab && (
                <button
                  type="button"
                  onClick={() => onChangeSubTab('transfer')}
                  className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>{L('Buka Push & Pull', 'Open Push & Pull')}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredSnapshots.map((snap) => {
                const isSelected = sync.activeRemoteSnapshot?.id === snap.id;
                return (
                  <div
                    key={snap.id}
                    className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-4 transition ${
                      isSelected
                        ? 'bg-indigo-500/12 border-indigo-400/50'
                        : 'bg-zinc-950/85 border-white/8 hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-semibold">
                          v{snap.version}
                        </span>
                        <span className="text-sm font-semibold text-white truncate">
                          {snap.message}
                        </span>
                        {snap.taskCode && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                            #{snap.taskCode}
                          </span>
                        )}
                        {isSelected && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                            {L('Target Aktif', 'Active Target')}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono text-zinc-400">
                        <span>@{snap.authorUsername}</span>
                        <span>•</span>
                        <span>
                          {snap.manifest.length} {L('berkas', 'files')}
                        </span>
                        <span>•</span>
                        <span>
                          {snap.changedCount} {L('perubahan', 'changes')}
                        </span>
                        <span>•</span>
                        <span>
                          {new Date(snap.createdAt).toLocaleString(
                            locale === 'id' ? 'id-ID' : 'en-US',
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => sync.setSelectedSnapshotId(snap.id)}
                        className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border transition cursor-pointer whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                            : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-300'
                        }`}
                      >
                        <span>
                          {isSelected
                            ? L('Terpilih', 'Selected')
                            : L('Pilih Target', 'Set Target')}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={sync.pulling}
                        onClick={() => void sync.pullSnapshot(snap.id)}
                        className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-medium transition cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>Pull</span>
                      </button>

                      {onChangeSubTab && (
                        <button
                          type="button"
                          onClick={() => {
                            sync.setSelectedSnapshotId(snap.id);
                            onChangeSubTab('diff');
                          }}
                          className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{L('Lihat File', 'View Files')}</span>
                        </button>
                      )}
                    </div>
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
   * PAGE 3: File Diff Inspector
   * ============================================================================ */
  return (
    <div className="space-y-5">
      <div className="cp-panel rounded-2xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold">
              <FileCode2 className="w-3 h-3 shrink-0" />
              <span>{L('PERBANDINGAN FILE', 'FILE COMPARISON')}</span>
            </span>
            {sync.activeRemoteSnapshot && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/25 text-indigo-300">
                {L('Bandingkan dgn', 'Compared to')} v{sync.activeRemoteSnapshot.version}
              </span>
            )}
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
              +{sync.diffSummary.added.length} / ~{sync.diffSummary.modified.length} / -
              {sync.diffSummary.deleted.length}
            </span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">
            {L('Perbandingan File Lokal vs Tim', 'Changed Files & Code Preview')}
          </h1>
          <p className="text-xs text-zinc-400">
            {L(
              'Periksa perbedaan baris demi baris antara folder proyek di komputer Anda dan versi tim sebelum Push atau Pull.',
              'Inspect line-by-line differences between your local project folder and the team version before Push or Pull.',
            )}
          </p>
        </div>

        {renderFolderActions()}
      </div>

      {/* Dedicated Split IDE Diff View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 cp-panel rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              {L('Daftar Berkas Berbeda', 'Changed Files')} ({diffEntries.length})
            </h2>
            <div className="inline-flex rounded-xl bg-zinc-950 border border-white/10 p-0.5 text-[11px]">
              {(
                [
                  { id: 'all', label: L('Semua', 'All') },
                  { id: 'added', label: L('Baru', 'Added') },
                  { id: 'modified', label: L('Diubah', 'Edited') },
                  { id: 'deleted', label: L('Cloud', 'Remote') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDiffFilter(tab.id)}
                  className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
                    diffFilter === tab.id
                      ? 'bg-zinc-800 text-white font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={diffQuery}
              onChange={(e) => setDiffQuery(e.target.value)}
              placeholder={L('Cari jalur berkas...', 'Filter file path...')}
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {totalLocalChanges === 0 ? (
            <div className="p-8 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center space-y-3 text-xs text-zinc-500">
              <p>
                {sync.localFolder
                  ? L(
                      'Tidak ada perbedaan berkas antara folder lokal dan snapshot terpilih.',
                      'No file differences between your local folder and the selected snapshot.',
                    )
                  : L(
                      'Pilih folder proyek lokal di atas untuk melihat daftar perubahan berkas SHA-256.',
                      'Select a local project folder above to inspect SHA-256 file changes.',
                    )}
              </p>
            </div>
          ) : diffEntries.length === 0 ? (
            <div className="p-6 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center text-xs text-zinc-500">
              {L('Tidak ada berkas yang cocok dengan filter.', 'No changed files match that filter.')}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
              {diffEntries.map((item) => {
                const isSelected = sync.inspectedFile === item.path;
                const badgeStyle =
                  item.kind === 'added'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : item.kind === 'modified'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-rose-500/15 text-rose-300';
                const activeBorder =
                  item.kind === 'added'
                    ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                    : item.kind === 'modified'
                      ? 'bg-amber-500/15 border-amber-400/50 text-white'
                      : 'bg-rose-500/15 border-rose-400/50 text-white';
                const badgeText =
                  item.kind === 'added'
                    ? 'ADDED'
                    : item.kind === 'modified'
                      ? 'MODIFIED'
                      : 'REMOTE';

                return (
                  <button
                    key={`${item.kind}-${item.path}`}
                    type="button"
                    onClick={() => void sync.inspectFileDiff(item.path, item.kind)}
                    className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-mono transition cursor-pointer ${
                      isSelected
                        ? activeBorder
                        : 'bg-zinc-950/85 border-white/8 text-zinc-300 hover:border-white/20'
                    }`}
                  >
                    <span className="truncate">{item.path}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${badgeStyle}`}>
                      {badgeText}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 cp-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2 truncate">
              <FileCode2 className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="truncate">
                {sync.inspectedFile ||
                  L('Pratinjau Perbandingan Baris (Diff Engine)', 'Line-by-Line Diff Preview')}
              </span>
            </h2>
          </div>

          <div className="rounded-xl bg-[#06070b] border border-white/10 p-4 font-mono text-xs min-h-[420px] max-h-[540px] overflow-auto leading-relaxed">
            {sync.loadingDiff ? (
              <div className="space-y-2">
                <div className="h-3.5 w-3/4 rounded bg-zinc-900 animate-pulse" />
                <div className="h-3.5 w-full rounded bg-zinc-900 animate-pulse" />
                <div className="h-3.5 w-5/6 rounded bg-zinc-900 animate-pulse" />
              </div>
            ) : !sync.inspectedFile ? (
              <div className="h-80 flex items-center justify-center text-zinc-500 font-sans text-xs">
                {L(
                  'Klik salah satu berkas di panel kiri untuk memeriksa perbandingan baris kode.',
                  'Click any file on the left to inspect its line-by-line diff.',
                )}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words">
                {sync.inspectedDiffText.split('\n').map((line, idx) => {
                  const cls =
                    line.startsWith('+') && !line.startsWith('+++')
                      ? 'text-emerald-300 bg-emerald-500/10 block px-1.5'
                      : line.startsWith('-') && !line.startsWith('---')
                        ? 'text-rose-300 bg-rose-500/10 block px-1.5'
                        : line.startsWith('@@')
                          ? 'text-cyan-300 block py-1'
                          : 'text-zinc-400 block px-1.5';
                  return (
                    <span key={idx} className={cls}>
                      {line}
                    </span>
                  );
                })}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
