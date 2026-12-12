import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, isSupabaseConfigured } from './config.js';
import { attachUser } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { deploymentsRouter } from './routes/deployments.js';
import { gatekeeperRouter } from './routes/gatekeeper.js';
import { invitationsRouter } from './routes/invitations.js';
import { previewsRouter } from './routes/previews.js';
import { sessionsRouter } from './routes/sessions.js';
import { syncRouter } from './routes/sync.js';
import { tasksRouter } from './routes/tasks.js';
import { webhooksRouter } from './routes/webhooks.js';
import { workspacesRouter } from './routes/workspaces.js';

const safeDirname =
  typeof import.meta !== 'undefined' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          origin === config.appUrl ||
          origin === config.apiPublicUrl ||
          origin === 'http://tauri.localhost' ||
          origin === 'https://tauri.localhost' ||
          origin === 'tauri://localhost' ||
          origin === 'http://localhost:5173' ||
          origin === 'http://localhost:1420' ||
          origin.endsWith('.vercel.app')
        ) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    }),
  );

  app.use(attachUser);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'CodePulse API',
      mode: isSupabaseConfigured() ? 'supabase' : 'local',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/invitations', invitationsRouter);
  app.use('/api/workspaces', workspacesRouter);
  app.use('/api/workspaces/:workspaceId/tasks', tasksRouter);
  app.use('/api/workspaces/:workspaceId/gatekeeper', gatekeeperRouter);
  app.use('/api/workspaces/:workspaceId/deployments', deploymentsRouter);
  app.use('/api/workspaces/:workspaceId/sessions', sessionsRouter);
  app.use('/api/workspaces/:workspaceId/sync', syncRouter);
  app.use('/api/workspaces/:workspaceId/previews', previewsRouter);
  app.use('/api/webhooks', webhooksRouter);

  // Serve built frontend in non-Vercel Node production if dist/ exists
  const distDir = path.resolve(safeDirname, '../../dist');
  if (!process.env.VERCEL && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[CodePulse API Error]', err);
    res.status(500).json({ error: message });
  });

  return app;
}

