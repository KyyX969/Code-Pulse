import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { AutoOtaState } from '../hooks/useAutoOtaUpdate.ts';
import { useLanguage } from '../lib/i18nContext.ts';

export function OtaUpdateBanner({ ota }: { ota: AutoOtaState }) {
  const { L } = useLanguage();
  const isUpdating = ota.modalPhase === 'downloading' || ota.modalPhase === 'applying';
  const showProgress = ota.modalPhase === 'checking' || isUpdating;

  if (!ota.isDesktop || ota.modalPhase === 'closed') {
    return null;
  }

  const activeHashShort = (
    ota.pendingUpdate?.latestHash ||
    ota.otaStatus?.activeHash ||
    'local'
  ).slice(0, 7);

  const stageLabel = (() => {
    if (ota.modalPhase === 'checking') {
      return L('Memeriksa pembaruan...', 'Checking for updates...');
    }
    if (ota.modalPhase === 'downloading') {
      const filesCount = ota.pendingUpdate?.filesDownloaded ?? 0;
      const sizeKb = ((ota.pendingUpdate?.totalBytes ?? 0) / 1024).toFixed(1);
      return L(
        `Mengunduh pembaruan (${filesCount} berkas • ${sizeKb} KB)...`,
        `Downloading update (${filesCount} files • ${sizeKb} KB)...`,
      );
    }
    if (ota.modalPhase === 'applying') {
      return ota.progress >= 100
        ? L('100% siap — memuat ulang otomatis...', '100% ready — reloading app...')
        : L('Memasang paket pembaruan...', 'Applying update package...');
    }
    if (ota.modalPhase === 'up_to_date') {
      return L(
        `Sudah versi terbaru (Build ${activeHashShort}).`,
        `Up to date (Build ${activeHashShort}).`,
      );
    }
    return '';
  })();

  return (
    <div className="fixed bottom-4 left-4 z-50 w-[336px] max-w-[calc(100vw-2rem)] pointer-events-none">
      <AnimatePresence mode="wait">
        <motion.div
          key="ota-corner-card"
          initial={{ opacity: 0, y: 14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.97 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className={`pointer-events-auto rounded-2xl border p-3.5 shadow-2xl space-y-2.5 ${
            ota.modalPhase === 'native_required'
              ? 'border-amber-500/40 bg-[#17130b]'
              : ota.modalPhase === 'up_to_date'
                ? 'border-emerald-500/35 bg-[#0b1312]'
                : isUpdating
                  ? 'border-cyan-500/45 bg-[#0b101b]'
                  : 'border-white/12 bg-[#0d111a]'
          }`}
        >
          {/* Top Compact Header */}
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                  ota.modalPhase === 'up_to_date'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : ota.modalPhase === 'native_required'
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                      : isUpdating
                        ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                        : 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
                }`}
              >
                {ota.modalPhase === 'checking' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                {ota.modalPhase === 'downloading' && <DownloadCloud className="w-3.5 h-3.5" />}
                {ota.modalPhase === 'applying' && <Sparkles className="w-3.5 h-3.5" />}
                {ota.modalPhase === 'up_to_date' && <CheckCircle2 className="w-3.5 h-3.5" />}
                {ota.modalPhase === 'native_required' && <AlertTriangle className="w-3.5 h-3.5" />}
              </div>

              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {ota.modalPhase === 'checking' && L('CodePulse Updater', 'CodePulse Updater')}
                  {isUpdating && L('Memperbarui CodePulse', 'Updating CodePulse')}
                  {ota.modalPhase === 'up_to_date' && L('Aplikasi Siap', 'Up to Date')}
                  {ota.modalPhase === 'native_required' &&
                    L('Installer Baru Tersedia', 'New Installer Ready')}
                </div>
                <div className="text-[10px] font-mono text-zinc-400 truncate">
                  {isUpdating
                    ? `OTA • Build ${activeHashShort}`
                    : `Build ${activeHashShort}`}
                </div>
              </div>
            </div>

            {isUpdating ? (
              <span className="font-mono text-[11px] font-bold text-cyan-300 tabular-nums shrink-0">
                {ota.progress}%
              </span>
            ) : (
              <button
                type="button"
                onClick={ota.closeModal}
                className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer shrink-0"
                aria-label={L('Tutup', 'Close')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Inline Progress / Status Message */}
          {ota.modalPhase === 'native_required' && ota.nativeRequired ? (
            <p className="text-[11px] leading-relaxed text-amber-100/90">
              {ota.nativeRequired.message}
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] text-zinc-300 truncate">{stageLabel}</div>

              {showProgress && (
                <div className="h-1.5 w-full rounded-full bg-zinc-900 border border-white/8 overflow-hidden">
                  <div
                    style={{ width: `${ota.progress}%` }}
                    className={`h-full rounded-full transition-[width] duration-150 ease-out ${
                      isUpdating
                        ? 'bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400'
                        : 'bg-indigo-400'
                    }`}
                  />
                </div>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
