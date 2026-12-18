import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import type { AutoOtaState } from '../hooks/useAutoOtaUpdate.ts';
import { useLanguage } from '../lib/i18nContext.ts';

export function OtaUpdateBanner({ ota }: { ota: AutoOtaState }) {
  const { L } = useLanguage();

  if (!ota.isDesktop || (!ota.pendingUpdate && !ota.nativeRequired)) {
    return null;
  }

  return (
    <div className="fixed bottom-4 left-4 z-50 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      <AnimatePresence>
        {ota.pendingUpdate && (
          <motion.div
            key="ota-ready"
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto p-3.5 rounded-2xl border border-cyan-500/40 bg-[#0d121d]/95 backdrop-blur-md shadow-2xl space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
                <div>
                  <div className="text-xs font-semibold text-white">
                    {L('Update OTA Siap Diterapkan', 'OTA Update Ready')}
                  </div>
                  <div className="text-[10px] font-mono text-cyan-300">
                    Build {ota.pendingUpdate.latestHash.slice(0, 7)} •{' '}
                    {L('Tanpa Installer .exe', 'Zero .exe Reinstall')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={ota.dismissUpdateBanner}
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                aria-label={L('Tutup', 'Close')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-zinc-300">
              {L(
                `Versi UI terbaru (${ota.pendingUpdate.filesDownloaded} berkas baru) sudah diunduh ke cache lokal. Terapkan sekarang tanpa menutup atau instal ulang aplikasi.`,
                `Latest UI bundle (${ota.pendingUpdate.filesDownloaded} updated files) is downloaded locally. Apply now without reinstalling.`,
              )}
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={ota.applyUpdateNow}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-xs font-semibold transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{L('Terapkan Sekarang', 'Apply Now')}</span>
              </button>
              <button
                type="button"
                onClick={ota.dismissUpdateBanner}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-zinc-300 hover:text-white text-xs transition cursor-pointer"
              >
                {L('Nanti', 'Later')}
              </button>
            </div>
          </motion.div>
        )}

        {!ota.pendingUpdate && ota.nativeRequired && (
          <motion.div
            key="ota-native"
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            className="pointer-events-auto p-3.5 rounded-2xl border border-amber-500/40 bg-[#17130b]/95 backdrop-blur-md shadow-2xl space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs font-semibold text-amber-200">
                {L('Rilis Native Baru Tersedia', 'New Native Release Available')}
              </div>
              <button
                type="button"
                onClick={ota.dismissUpdateBanner}
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-zinc-300">{ota.nativeRequired.message}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

