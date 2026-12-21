import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AutoOtaState } from '../hooks/useAutoOtaUpdate.ts';
import { useLanguage } from '../lib/i18nContext.ts';

export function OtaUpdateBanner({ ota }: { ota: AutoOtaState }) {
  const { L } = useLanguage();
  const isLocked =
    ota.modalPhase === 'checking' ||
    ota.modalPhase === 'downloading' ||
    ota.modalPhase === 'applying';

  useEffect(() => {
    if (ota.modalPhase === 'closed' || isLocked) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        ota.closeModal();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLocked, ota]);

  if (!ota.isDesktop || ota.modalPhase === 'closed') {
    return null;
  }

  const activeHashShort = (
    ota.pendingUpdate?.latestHash ||
    ota.otaStatus?.activeHash ||
    'local'
  ).slice(0, 7);

  const stageDescription = (() => {
    if (ota.modalPhase === 'checking') {
      return ota.progress < 32
        ? L(
            'Menghubungi server rilis & memeriksa manifest aplikasi...',
            'Connecting to release server & checking manifest...',
          )
        : L(
            'Membandingkan hash SHA-256 & menyiapkan paket pembaruan...',
            'Comparing SHA-256 bundle hash & preparing update package...',
          );
    }
    if (ota.modalPhase === 'downloading') {
      const filesCount = ota.pendingUpdate?.filesDownloaded ?? 0;
      const sizeKb = ((ota.pendingUpdate?.totalBytes ?? 0) / 1024).toFixed(1);
      return L(
        `Mengunduh ${filesCount} berkas UI terbaru (${sizeKb} KB)...`,
        `Downloading ${filesCount} updated UI files (${sizeKb} KB)...`,
      );
    }
    if (ota.modalPhase === 'applying') {
      return ota.progress >= 100
        ? L(
            'Pembaruan 100% siap — memulai ulang tampilan secara otomatis...',
            'Update 100% ready — reloading application automatically...',
          )
        : L(
            'Memverifikasi SHA-256 & menerapkan paket ke cache lokal...',
            'Verifying SHA-256 integrity & applying local bundle...',
          );
    }
    return '';
  })();

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        onClick={() => {
          if (!isLocked) ota.closeModal();
        }}
      >
        <motion.div
          key="ota-updater-modal"
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0d111a] p-6 shadow-2xl space-y-5"
        >
          {/* Modal Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  ota.modalPhase === 'up_to_date'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : ota.modalPhase === 'native_required'
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                      : ota.modalPhase === 'error'
                        ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                        : 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                }`}
              >
                {ota.modalPhase === 'checking' && <RefreshCw className="w-5 h-5 animate-spin" />}
                {ota.modalPhase === 'downloading' && <DownloadCloud className="w-5 h-5" />}
                {ota.modalPhase === 'applying' && <Sparkles className="w-5 h-5" />}
                {ota.modalPhase === 'up_to_date' && <CheckCircle2 className="w-5 h-5" />}
                {ota.modalPhase === 'native_required' && <AlertTriangle className="w-5 h-5" />}
                {ota.modalPhase === 'error' && <AlertTriangle className="w-5 h-5" />}
              </div>

              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white truncate">
                  {ota.modalPhase === 'checking' &&
                    L('Memeriksa Pembaruan Aplikasi', 'Checking for Updates')}
                  {ota.modalPhase === 'downloading' &&
                    L('Pembaruan Ditemukan', 'Update Found')}
                  {ota.modalPhase === 'applying' &&
                    L('Memasang Pembaruan Otomatis', 'Installing Update Automatically')}
                  {ota.modalPhase === 'up_to_date' &&
                    L('Aplikasi Sudah Versi Terbaru', 'You Are Up to Date')}
                  {ota.modalPhase === 'native_required' &&
                    L('Rilis Native Baru Tersedia', 'New Native Release Available')}
                  {ota.modalPhase === 'error' &&
                    L('Gagal Memeriksa Pembaruan', 'Update Check Failed')}
                </h2>
                <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-1.5 mt-0.5">
                  <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>
                    CodePulse OTA • Build {activeHashShort}
                  </span>
                </div>
              </div>
            </div>

            {!isLocked && (
              <button
                type="button"
                onClick={ota.closeModal}
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                aria-label={L('Tutup', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Active Loading Progress Section (Checking / Downloading / Applying -> 100%) */}
          {isLocked && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-300 truncate">{stageDescription}</span>
                <span className="font-mono font-bold text-cyan-300 tabular-nums shrink-0">
                  {ota.progress}%
                </span>
              </div>

              <div className="h-2.5 w-full rounded-full bg-zinc-900 border border-white/10 overflow-hidden">
                <div
                  style={{ width: `${ota.progress}%` }}
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 transition-[width] duration-150 ease-out"
                />
              </div>

              <div className="text-[11px] text-zinc-500 flex items-center justify-between gap-2">
                <span>
                  {L(
                    'Jangan tutup aplikasi hingga proses mencapai 100%.',
                    'Please keep the app open until progress reaches 100%.',
                  )}
                </span>
                {ota.pendingUpdate && (
                  <span className="font-mono text-zinc-400 shrink-0">
                    {ota.pendingUpdate.filesDownloaded} {L('berkas', 'files')}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Up to Date */}
          {ota.modalPhase === 'up_to_date' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 leading-relaxed">
                {L(
                  `CodePulse Desktop sudah menjalankan UI versi terbaru (${activeHashShort}). Tidak ada file yang perlu diunduh.`,
                  `CodePulse Desktop is already running the latest UI build (${activeHashShort}). Everything is up to date.`,
                )}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={ota.closeModal}
                  className="h-9 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                >
                  {L('Tutup', 'Done')}
                </button>
              </div>
            </div>
          )}

          {/* Native Update Required */}
          {ota.modalPhase === 'native_required' && ota.nativeRequired && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 leading-relaxed">
                {ota.nativeRequired.message}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={ota.closeModal}
                  className="h-9 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                >
                  {L('Mengerti', 'Got It')}
                </button>
              </div>
            </div>
          )}

          {/* Error */}
          {ota.modalPhase === 'error' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 leading-relaxed">
                {ota.errorMessage ||
                  L(
                    'Tidak dapat menghubungi server pembaruan saat ini.',
                    'Unable to reach the update server right now.',
                  )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={ota.closeModal}
                  className="h-9 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 text-xs font-medium transition cursor-pointer whitespace-nowrap"
                >
                  {L('Tutup', 'Close')}
                </button>
                <button
                  type="button"
                  onClick={() => void ota.checkNow(true)}
                  className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  <span>{L('Coba Lagi', 'Retry')}</span>
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
