import { useCallback, useRef } from 'react';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { isTauriRuntime, sendNativeToast } from '../lib/tauriBridge.ts';

export function useNativeNotif() {
  const permissionCheckedRef = useRef<boolean | null>(null);
  const recentKeysRef = useRef<Map<string, number>>(new Map());

  const ensurePermission = useCallback(async (): Promise<boolean> => {
    if (permissionCheckedRef.current === true) return true;

    if (isTauriRuntime()) {
      try {
        let granted = await isPermissionGranted();
        if (!granted) {
          const result = await requestPermission();
          granted = result === 'granted';
        }
        permissionCheckedRef.current = granted;
        return granted;
      } catch {
        // Fallback directly to Rust notifier command
        permissionCheckedRef.current = true;
        return true;
      }
    }

    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        permissionCheckedRef.current = true;
        return true;
      }
      if (Notification.permission !== 'denied') {
        const res = await Notification.requestPermission();
        permissionCheckedRef.current = res === 'granted';
        return res === 'granted';
      }
    }

    return false;
  }, []);

  const notify = useCallback(
    async (title: string, body: string, dedupKey?: string): Promise<void> => {
      if (dedupKey) {
        const now = Date.now();
        const prev = recentKeysRef.current.get(dedupKey);
        if (prev && now - prev < 4000) return;
        recentKeysRef.current.set(dedupKey, now);
      }

      if (isTauriRuntime()) {
        try {
          const ok = await ensurePermission();
          if (ok) {
            sendNotification({ title, body });
            return;
          }
        } catch {
          // Try Rust command fallback
        }
        try {
          await sendNativeToast(title, body);
        } catch {
          // Ignore if OS notification disabled
        }
        return;
      }

      if (typeof window !== 'undefined' && 'Notification' in window) {
        if (Notification.permission === 'granted' && document.hidden) {
          new Notification(title, { body });
        }
      }
    },
    [ensurePermission],
  );

  return { ensurePermission, notify };
}

