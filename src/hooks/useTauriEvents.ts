import { useEffect } from 'react';
import type {
  PublicUser,
  RealtimeServerMessage,
  TeamPreviewSnapshot,
  ZeroGitSnapshot,
} from '../../shared/types.ts';
import { useLanguage } from '../lib/i18nContext.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { useNativeNotif } from './useNativeNotif.ts';

interface UseTauriEventsParams {
  currentUser: PublicUser | null;
  activeWorkspaceId: string | null;
  onSyncPushed?: (snapshot: ZeroGitSnapshot) => void;
  onPreviewPublished?: (preview: TeamPreviewSnapshot) => void;
}

export function useTauriEvents({
  currentUser,
  activeWorkspaceId,
  onSyncPushed,
  onPreviewPublished,
}: UseTauriEventsParams) {
  const { L } = useLanguage();
  const { ensurePermission, notify } = useNativeNotif();

  useEffect(() => {
    if (!currentUser) return;
    void ensurePermission();
  }, [currentUser, ensurePermission]);

  useEffect(() => {
    if (!currentUser || !activeWorkspaceId) return;

    const unsubscribe = realtimeClient.subscribe((msg: RealtimeServerMessage) => {
      if (msg.type === 'sync:pushed' && msg.workspaceId === activeWorkspaceId) {
        onSyncPushed?.(msg.snapshot);
        if (msg.snapshot.authorId !== currentUser.id) {
          void notify(
            L('CodePulse • Zero-Git Push Baru', 'CodePulse • New Zero-Git Push'),
            L(
              `@${msg.snapshot.authorUsername} mengunggah v${msg.snapshot.version}: "${msg.snapshot.message}" (${msg.snapshot.changedCount} perubahan)`,
              `@${msg.snapshot.authorUsername} pushed v${msg.snapshot.version}: "${msg.snapshot.message}" (${msg.snapshot.changedCount} changes)`,
            ),
            `sync-${msg.snapshot.id}`,
          );
        }
        return;
      }

      if (msg.type === 'preview:published' && msg.workspaceId === activeWorkspaceId) {
        onPreviewPublished?.(msg.preview);
        if (msg.preview.authorId !== currentUser.id) {
          void notify(
            L('CodePulse • Team Preview Tersedia', 'CodePulse • Team Preview Ready'),
            L(
              `@${msg.preview.authorUsername} menerbitkan pratinjau "${msg.preview.label}" (v${msg.preview.version})`,
              `@${msg.preview.authorUsername} published preview "${msg.preview.label}" (v${msg.preview.version})`,
            ),
            `preview-${msg.preview.id}`,
          );
        }
        return;
      }

      if (msg.type === 'task:created' && msg.workspaceId === activeWorkspaceId) {
        void notify(
          L('CodePulse • Tugas Baru', 'CodePulse • New Task'),
          `#${msg.task.taskCode} — ${msg.task.title}`,
          `task-created-${msg.task.id}`,
        );
        return;
      }

      if (msg.type === 'task:updated' && msg.workspaceId === activeWorkspaceId) {
        if (msg.task.status === 'in_review' || msg.task.status === 'done') {
          const statusLabel =
            msg.task.status === 'done'
              ? L('Selesai (Done)', 'Done')
              : L('Siap Review', 'In Review');
          void notify(
            L(`CodePulse • Tugas ${statusLabel}`, `CodePulse • Task ${statusLabel}`),
            `#${msg.task.taskCode} — ${msg.task.title}`,
            `task-status-${msg.task.id}-${msg.task.status}`,
          );
        }
      }
    });

    return unsubscribe;
  }, [L, activeWorkspaceId, currentUser, notify, onPreviewPublished, onSyncPushed]);
}

