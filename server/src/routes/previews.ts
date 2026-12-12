import crypto from 'node:crypto';
import { Router } from 'express';
import { getStore } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import {
  createPreviewSignedUploadUrl,
  downloadTeamPreviewArchive,
  listTeamPreviews,
  publishTeamPreview,
} from '../services/desktopSyncService.js';
import { realtimeHub } from '../ws/realtime.js';

export const previewsRouter = Router({ mergeParams: true });

previewsRouter.get('/', requireAuth, async (req, res) => {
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

  const previews = await listTeamPreviews(workspaceId);
  res.json({ previews, latest: previews[0] || null });
});

previewsRouter.post('/upload-url', requireAuth, async (req, res) => {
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

  const previewId = crypto.randomUUID();
  const signed = await createPreviewSignedUploadUrl(workspaceId, previewId);
  res.json({ previewId, signed });
});

previewsRouter.post('/', requireAuth, async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const {
    previewId,
    label,
    commandRan,
    outputDir,
    fileCount,
    archiveSizeBytes,
    zipBase64,
    storagePath,
  } = req.body as {
    previewId?: string;
    label?: string;
    commandRan?: string;
    outputDir?: string;
    fileCount?: number;
    archiveSizeBytes?: number;
    zipBase64?: string;
    storagePath?: string;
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

  if (!zipBase64 && !storagePath) {
    res.status(400).json({ error: 'Either zipBase64 or storagePath is required' });
    return;
  }

  const preview = await publishTeamPreview({
    workspaceId,
    previewId,
    authorId: req.currentUser!.id,
    authorUsername: req.currentUser!.username,
    authorAvatarUrl: req.currentUser!.avatarUrl,
    label: label || '',
    commandRan: commandRan || 'npm run build',
    outputDir: outputDir || 'dist',
    fileCount: Number(fileCount || 0),
    archiveSizeBytes: Number(archiveSizeBytes || 0),
    zipBase64,
    storagePath,
  });

  realtimeHub.broadcastToWorkspace(workspaceId, {
    type: 'preview:published',
    workspaceId,
    preview,
  });

  res.status(201).json({ preview });
});

previewsRouter.get('/:previewId/download', requireAuth, async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const previewId = String(req.params.previewId);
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

  const result = await downloadTeamPreviewArchive(workspaceId, previewId);
  if (!result) {
    res.status(404).json({ error: 'Team preview not found' });
    return;
  }
  res.json(result);
});

