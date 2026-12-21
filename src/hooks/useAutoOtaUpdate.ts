import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiBaseUrl } from '../lib/api.ts';
import {
  checkOtaUpdate,
  getOtaStatus,
  isTauriRuntime,
  type OtaCheckResult,
  type OtaStatusInfo,
} from '../lib/tauriBridge.ts';

const OTA_POLL_INTERVAL_MS = 15 * 60 * 1000;

export type OtaModalPhase =
  | 'closed'
  | 'checking'
  | 'downloading'
  | 'applying'
  | 'up_to_date'
  | 'native_required'
  | 'error';

export interface AutoOtaState {
  isDesktop: boolean;
  otaStatus: OtaStatusInfo | null;
  checking: boolean;
  modalPhase: OtaModalPhase;
  progress: number;
  pendingUpdate: OtaCheckResult | null;
  nativeRequired: OtaCheckResult | null;
  errorMessage: string | null;
  checkNow: (manual?: boolean) => Promise<void>;
  closeModal: () => void;
}

export function useAutoOtaUpdate(): AutoOtaState {
  const isDesktop = isTauriRuntime();
  const [otaStatus, setOtaStatus] = useState<OtaStatusInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [modalPhase, setModalPhase] = useState<OtaModalPhase>('closed');
  const [progress, setProgress] = useState(0);
  const [pendingUpdate, setPendingUpdate] = useState<OtaCheckResult | null>(null);
  const [nativeRequired, setNativeRequired] = useState<OtaCheckResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const inFlightRef = useRef<Promise<OtaCheckResult | null> | null>(null);
  const showModalOnResultRef = useRef(false);
  const progressRef = useRef(0);
  const easingTimerRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<number | null>(null);

  const stopTimers = useCallback(() => {
    if (easingTimerRef.current !== null) {
      window.clearInterval(easingTimerRef.current);
      easingTimerRef.current = null;
    }
    if (reloadTimerRef.current !== null) {
      window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = null;
    }
  }, []);

  const setProgressValue = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(next)));
    progressRef.current = clamped;
    setProgress(clamped);
  }, []);

  const startCheckingProgressCurve = useCallback(() => {
    stopTimers();
    const initial = Math.max(10, progressRef.current);
    setProgressValue(initial);
    easingTimerRef.current = window.setInterval(() => {
      const current = progressRef.current;
      // Ease smoothly up to 80% while waiting for manifest check & Rust SHA-256 download
      if (current < 80) {
        const delta = Math.max(1, Math.round((82 - current) * 0.14));
        setProgressValue(Math.min(80, current + delta));
      }
    }, 110);
  }, [setProgressValue, stopTimers]);

  const animateTo100AndReload = useCallback(
    (result: OtaCheckResult) => {
      stopTimers();
      setPendingUpdate(result);
      setOtaStatus((prev) =>
        prev
          ? {
              ...prev,
              source: 'ota',
              activeHash: result.latestHash,
              builtAt: result.builtAt,
            }
          : prev,
      );

      const startPct = Math.max(progressRef.current, 24);
      setProgressValue(startPct);
      setModalPhase(startPct >= 88 ? 'applying' : 'downloading');

      easingTimerRef.current = window.setInterval(() => {
        const current = progressRef.current;
        if (current >= 100) {
          stopTimers();
          setModalPhase('applying');
          reloadTimerRef.current = window.setTimeout(() => {
            window.location.reload();
          }, 420);
          return;
        }

        const step = current < 75 ? 6 : current < 92 ? 4 : 2;
        const next = Math.min(100, current + step);
        setProgressValue(next);
        if (next >= 86) {
          setModalPhase('applying');
        }
      }, 42);
    },
    [setProgressValue, stopTimers],
  );

  const checkNow = useCallback(
    async (manual = false): Promise<void> => {
      if (!isDesktop) return;

      if (manual) {
        showModalOnResultRef.current = true;
        setErrorMessage(null);
        setPendingUpdate(null);
        setNativeRequired(null);
        if (!inFlightRef.current) {
          setProgressValue(10);
        }
        setModalPhase('checking');
        startCheckingProgressCurve();
      } else if (!inFlightRef.current) {
        showModalOnResultRef.current = false;
      }

      if (inFlightRef.current) {
        await inFlightRef.current;
        return;
      }

      setChecking(true);
      const task = checkOtaUpdate(getApiBaseUrl());
      inFlightRef.current = task;

      try {
        const res = await task;
        inFlightRef.current = null;
        if (!res) {
          stopTimers();
          if (showModalOnResultRef.current) setModalPhase('closed');
          return;
        }

        if (res.status === 'updated') {
          animateTo100AndReload(res);
          return;
        }

        if (res.status === 'native_update_required') {
          stopTimers();
          setNativeRequired(res);
          setProgressValue(100);
          setModalPhase('native_required');
          return;
        }

        if (res.status === 'up_to_date') {
          stopTimers();
          setProgressValue(100);
          if (showModalOnResultRef.current) {
            setModalPhase('up_to_date');
          }
          return;
        }

        if (res.status === 'busy') {
          // Rust check was still settling; reflect clean completion if manual popup opened
          stopTimers();
          setProgressValue(100);
          if (showModalOnResultRef.current) {
            setModalPhase('up_to_date');
          }
        }
      } catch (err) {
        inFlightRef.current = null;
        stopTimers();
        if (showModalOnResultRef.current) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Gagal memeriksa pembaruan OTA.',
          );
          setModalPhase('error');
        }
      } finally {
        setChecking(false);
      }
    },
    [animateTo100AndReload, isDesktop, setProgressValue, startCheckingProgressCurve, stopTimers],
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
      stopTimers();
    };
  }, [checkNow, isDesktop, stopTimers]);

  const closeModal = useCallback(() => {
    if (
      modalPhase === 'checking' ||
      modalPhase === 'downloading' ||
      modalPhase === 'applying'
    ) {
      return;
    }
    stopTimers();
    setProgressValue(0);
    setPendingUpdate(null);
    setNativeRequired(null);
    setErrorMessage(null);
    setModalPhase('closed');
  }, [modalPhase, setProgressValue, stopTimers]);

  return {
    isDesktop,
    otaStatus,
    checking,
    modalPhase,
    progress,
    pendingUpdate,
    nativeRequired,
    errorMessage,
    checkNow,
    closeModal,
  };
}
