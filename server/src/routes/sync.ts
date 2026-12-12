import { Router } from 'express';
import type { FileManifestEntry, SyncFilePayload } from '../../../shared/types.js';
import { getStore } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import {
  getZeroGitSnapshotDetail,
  listZeroGitSnapshots,
  pushZeroGitSnapshot,
} from '../services/desktopSyncService.js';
import { realtimeHub } from '../ws/realtime.js';

export const syncRouter = Router({ mergeParams: true });

syncRouter.get('/', requireAuth, async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const store = await getStore();
  const ws = await store.getWorkspaceById(workspaceId);
  if (!ws) {
    res.status(404).json({ error: 'Workspace not found' });
    return;
  }
  const isMember =
    ws.ownerId === req.currentUser!.id ||
    ws.members.some((m) => m.userId === req.currentUser!.id);
  if (!isMember) {
    res.status(403).json({ error: 'Not a member of this workspace' });
    return;
  }

  const snapshots = await listZeroGitSnapshots(workspaceId);
  res.json({ snapshots, latest: snapshots[0] || null });
});

syncRouter.get('/:snapshotId', requireAuth, async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const snapshotId = String(req.params.snapshotId);
  const store = await getStore();
  const ws = await store.getWorkspaceById(workspaceId);
  if (!ws) {
    res.status(404).json({ error: 'Workspace not found' });
    return;
  }
  const isMember =
    ws.ownerId === req.currentUser!.id ||
    ws.members.some((m) => m.userId === req.currentUser!.id);
  if (!isMember) {
    res.status(403).json({ error: 'Not a member of this workspace' });
    return;
  }

  const detail = await getZeroGitSnapshotDetail(workspaceId, snapshotId);
  if (!detail) {
    res.status(404).json({ error: 'Snapshot not found' });
    return;
  }
  res.json(detail);
});

syncRouter.post('/', requireAuth, async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const { message, taskCode, manifest, files } = req.body as {
    message?: string;
    taskCode?: string | null;
    manifest?: FileManifestEntry[];
    files?: SyncFilePayload[];
  };

  const store = await getStore();
  const ws = await store.getWorkspaceById(workspaceId);
  if (!ws) {
    res.status(404).json({ error: 'Workspace not found' });
    return;
  }
  const isMember =
    ws.ownerId === req.currentUser!.id ||
    ws.members.some((m) => m.userId === req.currentUser!.id);
  if (!isMember) {
    res.status(403).json({ error: 'Not a member of this workspace' });
    return;
  }

  if (!Array.isArray(manifest)) {
    res.status(400).json({ error: 'Manifest array is required' });
    return;
  }

  const snapshot = await pushZeroGitSnapshot({
    workspaceId,
    authorId: req.currentUser!.id,
    authorUsername: req.currentUser!.username,
    authorAvatarUrl: req.currentUser!.avatarUrl,
    message: message || '',
    taskCode: taskCode ?? null,
    manifest,
    uploadedFiles: Array.isArray(files) ? files : [],
  });

  realtimeHub.broadcastToWorkspace(workspaceId, {
    type: 'sync:pushed',
    workspaceId,
    snapshot,
  });

  res.status(201).json({ snapshot });
});

