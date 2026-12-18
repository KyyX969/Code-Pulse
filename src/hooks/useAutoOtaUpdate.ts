import { useCallback, useEffect, useState } from 'react';
import { getApiBaseUrl } from '../lib/api.ts';
import {
  checkOtaUpdate,
  getOtaStatus,
  isTauriRuntime,
  type OtaCheckResult,
  type OtaStatusInfo,
} from '../lib/tauriBridge.ts';

const OTA_POLL_INTERVAL_MS = 15 * 60 * 1000;

export interface OtaFeedback {
  tone: 'success' | 'info' | 'error';
  message: string;
}

export interface AutoOtaState {
  isDesktop: boolean;
  otaStatus: OtaStatusInfo | null;
  checking: boolean;
  pendingUpdate: OtaCheckResult | null;
  nativeRequired: OtaCheckResult | null;
  lastFeedback: OtaFeedback | null;
  checkNow: (manual?: boolean) => Promise<OtaFeedback | null>;
  applyUpdateNow: () => void;
  dismissUpdateBanner: () => void;
}

export function useAutoOtaUpdate(): AutoOtaState {
  const isDesktop = isTauriRuntime();
  const [otaStatus, setOtaStatus] = useState<OtaStatusInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<OtaCheckResult | null>(null);
  const [nativeRequired, setNativeRequired] = useState<OtaCheckResult | null>(null);
  const [lastFeedback, setLastFeedback] = useState<OtaFeedback | null>(null);

  const checkNow = useCallback(
    async (manual = false): Promise<OtaFeedback | null> => {
      if (!isDesktop) return null;
      setChecking(true);
      if (manual) setLastFeedback(null);
      try {
        const res = await checkOtaUpdate(getApiBaseUrl());
        if (!res) return null;
        if (res.status === 'updated') {
          setPendingUpdate(res);
          setOtaStatus((prev) =>
            prev
              ? {
                  ...prev,
                  source: 'ota',
                  activeHash: res.latestHash,
                  builtAt: res.builtAt,
                }
              : prev,
          );
          if (manual) {
            const fb: OtaFeedback = { tone: 'success', message: res.message };
            setLastFeedback(fb);
            return fb;
          }
          return null;
        }
        if (res.status === 'native_update_required') {
          setNativeRequired(res);
          if (manual) {
            const fb: OtaFeedback = { tone: 'info', message: res.message };
            setLastFeedback(fb);
            return fb;
          }
          return null;
        }
        if (manual && (res.status === 'up_to_date' || res.status === 'busy')) {
          const fb: OtaFeedback = { tone: 'info', message: res.message };
          setLastFeedback(fb);
          return fb;
        }
        return null;
      } catch (err) {
        if (manual) {
          const fb: OtaFeedback = {
            tone: 'error',
            message: err instanceof Error ? err.message : 'Gagal memeriksa pembaruan OTA.',
          };
          setLastFeedback(fb);
          return fb;
        }
        return null;
      } finally {
        setChecking(false);
      }
    },
    [isDesktop],
  );

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    void getOtaStatus()
      .then((status) => {
        if (!cancelled && status) setOtaStatus(status);
      })
      .catch(() => {
        // ignore startup query error
      });

    const initialTimer = window.setTimeout(() => {
      if (!cancelled) void checkNow(false);
    }, 2200);

    const periodicTimer = window.setInterval(() => {
      if (!cancelled) void checkNow(false);
    }, OTA_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(periodicTimer);
    };
  }, [checkNow, isDesktop]);

  const applyUpdateNow = useCallback(() => {
    window.location.reload();
  }, []);

  const dismissUpdateBanner = useCallback(() => {
    setPendingUpdate(null);
    setNativeRequired(null);
  }, []);

  return {
    isDesktop,
    otaStatus,
    checking,
    pendingUpdate,
    nativeRequired,
    lastFeedback,
    checkNow,
    applyUpdateNow,
    dismissUpdateBanner,
  };
}

