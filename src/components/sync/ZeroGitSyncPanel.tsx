import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  FileCode2,
  FileMinus2,
  FilePlus2,
  FileWarning,
  FolderOpen,
  HardDrive,
  Laptop,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { Task, Workspace } from '../../../shared/types.ts';
import { useZeroGitSync } from '../../hooks/useZeroGitSync.ts';
import { useLanguage } from '../../lib/i18nContext.ts';

interface ZeroGitSyncPanelProps {
  workspace: Workspace;
  tasks: Task[];
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function ZeroGitSyncPanel({
  workspace,
  tasks,
  onToast,
}: ZeroGitSyncPanelProps) {
  const { L, locale } = useLanguage();
  const browserFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [pushMessage, setPushMessage] = useState('');
  const [linkedTaskCode, setLinkedTaskCode] = useState('');

  const sync = useZeroGitSync({
    workspaceId: workspace.id,
    onToast,
  });

  const totalLocalChanges =
    sync.diffSummary.added.length +
    sync.diffSummary.modified.length +
    sync.diffSummary.deleted.length;

  async function handlePush(e: React.FormEvent) {
    e.preventDefault();
    const ok = await sync.pushSnapshot(pushMessage, linkedTaskCode || null);
    if (ok) {
      setPushMessage('');
    }
  }

  return (
    <div className="space-y-6">
      {/* Zero-Git Architecture Header */}
      <div className="cp-panel rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              {L('ZERO-GIT SHA-256 SYNC ENGINE', 'ZERO-GIT SHA-256 SYNC ENGINE')}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md border ${
                sync.isDesktop
                  ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                  : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
              }`}
            >
              <Laptop className="w-3 h-3" />
              {sync.isDesktop
                ? L('Engine Native Rust Aktif', 'Native Rust Engine Active')
                : L('Mode Browser (Baca Saja)', 'Browser Mode (Read-Only)')}
            </span>
            {sync.scanMs !== null && (
              <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 px-2 py-0.5 rounded-md tabular-nums">
                {sync.localManifest.length} {L('berkas', 'files')} • {sync.scanMs} ms
              </span>
            )}
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">
            {L(
              'Sinkronisasi Kode Tim Tanpa Git CLI',
              'Team Code Sync Without Git CLI',
            )}
          </h1>
          <p className="text-xs text-zinc-400 max-w-2xl">
            {L(
              'Tautkan folder proyek lokal Anda — Rust memindai & menghitung sidik jari SHA-256 setiap berkas secara otomatis (mengabaikan node_modules/.git/dist) lalu melakukan Push atau Pull 1-klik.',
              'Link your local project folder — Rust scans and computes SHA-256 fingerprints for every file automatically (skipping node_modules/.git/dist) for 1-click Push & Pull.',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sync.isDesktop ? (
            <button
              type="button"
              onClick={() => void sync.linkNativeFolder()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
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
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                <span>{L('Pindai Folder (Browser)', 'Scan Folder (Browser)')}</span>
              </button>
            </>
          )}

          {sync.localFolder && sync.isDesktop && (
            <button
              type="button"
              disabled={sync.scanning}
              onClick={() => void sync.scanFolderAtPath(sync.localFolder, false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-medium transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sync.scanning ? 'animate-pulse text-cyan-400' : ''}`} />
              <span>{sync.scanning ? L('Memindai...', 'Scanning...') : L('Pindai Ulang', 'Rescan')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Linked Folder Status Bar + 1-Click Sync Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 cp-panel rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="text-xs font-semibold text-white">
                {L('Folder Terhubung:', 'Linked Folder:')}
              </span>
              {sync.localFolder ? (
                <code className="text-[11px] font-mono text-cyan-300 bg-zinc-950 px-2.5 py-1 rounded-lg border border-white/10 truncate max-w-[340px]">
                  {sync.localFolder}
                </code>
              ) : (
                <span className="text-xs text-zinc-500">
                  {L('Belum ada folder ditautkan', 'No local folder linked yet')}
                </span>
              )}
            </div>
          </div>

          {/* 3-Column Diff Metric Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-zinc-950/85 border border-emerald-500/20">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{L('Ditambahkan', 'Added')}</span>
                <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
              </div>
              <div className="text-xl font-bold text-emerald-300 mt-1 tabular-nums">
                {sync.diffSummary.added.length}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-zinc-950/85 border border-amber-500/20">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{L('Diubah', 'Modified')}</span>
                <FileWarning className="w-3.5 h-3.5 text-amber-400" />
              </div>
              <div className="text-xl font-bold text-amber-300 mt-1 tabular-nums">
                {sync.diffSummary.modified.length}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-zinc-950/85 border border-rose-500/20">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{L('Hanya di Cloud / Dihapus', 'Cloud-Only / Deleted')}</span>
                <FileMinus2 className="w-3.5 h-3.5 text-rose-400" />
              </div>
              <div className="text-xl font-bold text-rose-300 mt-1 tabular-nums">
                {sync.diffSummary.deleted.length}
              </div>
            </div>
          </div>

          {/* Push Composer Form */}
          <form onSubmit={handlePush} className="space-y-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={pushMessage}
                onChange={(e) => setPushMessage(e.target.value)}
                placeholder={L(
                  'Catatan perubahan (mis. Selesai halaman login)',
                  'Change summary (e.g. Finished login page)',
                )}
                className="sm:col-span-2 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
              />
              <select
                value={linkedTaskCode}
                onChange={(e) => setLinkedTaskCode(e.target.value)}
                className="px-3 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="">{L('Tanpa tugas tertaut', 'No linked task')}</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.taskCode}>
                    #{t.taskCode} — {t.title.slice(0, 26)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={sync.pushing || sync.localManifest.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg transition cursor-pointer disabled:opacity-45"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {sync.pushing
                      ? L('Mengunggah Snapshot...', 'Pushing Snapshot...')
                      : L('Push Snapshot (1-Klik)', '1-Click Push Snapshot')}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={sync.pulling || !sync.activeRemoteSnapshot}
                  onClick={() => void sync.pullSnapshot()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-xs font-semibold transition cursor-pointer disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {sync.pulling
                      ? L('Menarik ke Lokal...', 'Pulling to Local...')
                      : sync.activeRemoteSnapshot
                        ? L(
                            `Pull v${sync.activeRemoteSnapshot.version} ke Lokal`,
                            `Pull v${sync.activeRemoteSnapshot.version} to Local`,
                          )
                        : L('Pull Sync ke Lokal', 'Pull Sync to Local')}
                  </span>
                </button>
              </div>

              {sync.localManifest.length > 0 && totalLocalChanges === 0 && sync.activeRemoteSnapshot && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{L('Selaras dengan tim', 'In sync with team')}</span>
                </span>
              )}
            </div>
          </form>
        </div>

        {/* Right: Team Snapshot History */}
        <div className="lg:col-span-5 cp-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-400" />
              <span>{L('Riwayat Snapshot Cloud Tim', 'Team Cloud Snapshot History')}</span>
            </h2>
            <button
              type="button"
              onClick={() => void sync.refreshSnapshots()}
              className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
            >
              {L('Segarkan', 'Refresh')}
            </button>
          </div>

          {sync.loadingSnapshots ? (
            <div className="space-y-2">
              <div className="h-14 rounded-xl bg-zinc-900/70 animate-pulse" />
              <div className="h-14 rounded-xl bg-zinc-900/70 animate-pulse" />
            </div>
          ) : sync.snapshots.length === 0 ? (
            <div className="p-6 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center text-xs text-zinc-500">
              {L(
                'Belum ada snapshot Zero-Git yang diunggah di proyek ini. Pilih folder lokal dan klik Push Snapshot untuk memulai!',
                'No Zero-Git snapshots pushed yet in this project. Pick your local folder and click Push Snapshot to start!',
              )}
            </div>
          ) : (
            <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
              {sync.snapshots.map((snap) => {
                const isSelected = sync.activeRemoteSnapshot?.id === snap.id;
                return (
                  <button
                    key={snap.id}
                    type="button"
                    onClick={() => sync.setSelectedSnapshotId(snap.id)}
                    className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/12 border-indigo-400/50'
                        : 'bg-zinc-950/85 border-white/8 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-semibold">
                          v{snap.version}
                        </span>
                        <span className="text-xs font-semibold text-white truncate">
                          {snap.message}
                        </span>
                        {snap.taskCode && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                            #{snap.taskCode}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                        {new Date(snap.createdAt).toLocaleTimeString(
                          locale === 'id' ? 'id-ID' : 'en-US',
                        )}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>@{snap.authorUsername}</span>
                      <span className="font-mono text-zinc-500">
                        {snap.manifest.length} {L('berkas', 'files')} • {snap.changedCount}{' '}
                        {L('perubahan', 'changes')}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Split: Changed File Tree & Unified Line Diff Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 cp-panel rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            {L('Daftar Berkas Berbeda (Lokal vs Snapshot)', 'Changed Files (Local vs Snapshot)')}
          </h3>

          {totalLocalChanges === 0 ? (
            <div className="p-8 rounded-xl bg-zinc-950/60 border border-dashed border-white/10 text-center text-xs text-zinc-500">
              {sync.localFolder
                ? L(
                    'Tidak ada perbedaan berkas antara folder lokal dan snapshot terpilih.',
                    'No file differences between your local folder and the selected snapshot.',
                  )
                : L(
                    'Pilih folder proyek lokal di atas untuk melihat daftar perubahan berkas SHA-256.',
                    'Select a local project folder above to inspect SHA-256 file changes.',
                  )}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-1">
              {sync.diffSummary.added.map((path) => (
                <button
                  key={`add-${path}`}
                  type="button"
                  onClick={() => void sync.inspectFileDiff(path, 'added')}
                  className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-mono transition cursor-pointer ${
                    sync.inspectedFile === path
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                      : 'bg-zinc-950/85 border-white/8 text-zinc-300 hover:border-white/20'
                  }`}
                >
                  <span className="truncate">{path}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 shrink-0">
                    ADDED
                  </span>
                </button>
              ))}
              {sync.diffSummary.modified.map((path) => (
                <button
                  key={`mod-${path}`}
                  type="button"
                  onClick={() => void sync.inspectFileDiff(path, 'modified')}
                  className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-mono transition cursor-pointer ${
                    sync.inspectedFile === path
                      ? 'bg-amber-500/15 border-amber-400/50 text-white'
                      : 'bg-zinc-950/85 border-white/8 text-zinc-300 hover:border-white/20'
                  }`}
                >
                  <span className="truncate">{path}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                    MODIFIED
                  </span>
                </button>
              ))}
              {sync.diffSummary.deleted.map((path) => (
                <button
                  key={`del-${path}`}
                  type="button"
                  onClick={() => void sync.inspectFileDiff(path, 'deleted')}
                  className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-mono transition cursor-pointer ${
                    sync.inspectedFile === path
                      ? 'bg-rose-500/15 border-rose-400/50 text-white'
                      : 'bg-zinc-950/85 border-white/8 text-zinc-300 hover:border-white/20'
                  }`}
                >
                  <span className="truncate">{path}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 shrink-0">
                    REMOTE
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Line Diff Preview */}
        <div className="lg:col-span-7 cp-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2 truncate">
              <FileCode2 className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="truncate">
                {sync.inspectedFile ||
                  L('Pratinjau Perbandingan Baris (Diff Engine)', 'Line-by-Line Diff Preview')}
              </span>
            </h3>
          </div>

          <div className="rounded-xl bg-[#06070b] border border-white/10 p-4 font-mono text-xs min-h-[260px] max-h-[380px] overflow-auto leading-relaxed">
            {sync.loadingDiff ? (
              <div className="space-y-2">
                <div className="h-3.5 w-3/4 rounded bg-zinc-900 animate-pulse" />
                <div className="h-3.5 w-full rounded bg-zinc-900 animate-pulse" />
                <div className="h-3.5 w-5/6 rounded bg-zinc-900 animate-pulse" />
              </div>
            ) : !sync.inspectedFile ? (
              <div className="h-52 flex items-center justify-center text-zinc-500 font-sans text-xs">
                {L(
                  'Klik salah satu berkas di panel kiri untuk memeriksa perbandingan baris kode.',
                  'Click any file on the left to inspect its line-by-line diff.',
                )}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words">
                {sync.inspectedDiffText.split('\n').map((line, idx) => {
                  const cls = line.startsWith('+') && !line.startsWith('+++')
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

