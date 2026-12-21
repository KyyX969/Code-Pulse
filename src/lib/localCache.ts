import type {
  Deployment,
  LiveSession,
  PublicUser,
  SystemCapabilities,
  Task,
  WebhookEvent,
  Workspace,
  WorkspaceInvitation,
} from '../../shared/types.ts';

const SESSION_CACHE_KEY = 'cp_swr_session_v1';
const WORKSPACE_CACHE_PREFIX = 'cp_swr_ws_v1_';
const OVERVIEW_CACHE_KEY = 'cp_swr_overview_v1';

export interface CachedSessionState {
  user: PublicUser;
  capabilities: SystemCapabilities | null;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  invitations: WorkspaceInvitation[];
  updatedAt: number;
}

export interface CachedWorkspaceBundle {
  tasks: Task[];
  events: WebhookEvent[];
  deployments: Deployment[];
  sessions: LiveSession[];
  updatedAt: number;
}

export interface CachedOverviewProject {
  workspace: Workspace;
  tasks: Task[];
  deployments: Deployment[];
  events: WebhookEvent[];
}

export interface CachedOverviewState {
  byProject: CachedOverviewProject[];
  updatedAt: number;
}

function safeRead<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export function readCachedSession(): CachedSessionState | null {
  const cached = safeRead<CachedSessionState>(SESSION_CACHE_KEY);
  if (!cached || !cached.user?.id) return null;
  return cached;
}

export function writeCachedSession(state: Omit<CachedSessionState, 'updatedAt'>): void {
  safeWrite(SESSION_CACHE_KEY, {
    ...state,
    updatedAt: Date.now(),
  });
}

export function readCachedWorkspaceBundle(workspaceId: string): CachedWorkspaceBundle | null {
  if (!workspaceId) return null;
  return safeRead<CachedWorkspaceBundle>(`${WORKSPACE_CACHE_PREFIX}${workspaceId}`);
}

export function writeCachedWorkspaceBundle(
  workspaceId: string,
  bundle: Omit<CachedWorkspaceBundle, 'updatedAt'>,
): void {
  if (!workspaceId) return;
  safeWrite(`${WORKSPACE_CACHE_PREFIX}${workspaceId}`, {
    ...bundle,
    updatedAt: Date.now(),
  });
}

export function readCachedOverview(): CachedOverviewState | null {
  return safeRead<CachedOverviewState>(OVERVIEW_CACHE_KEY);
}

export function writeCachedOverview(byProject: CachedOverviewProject[]): void {
  safeWrite(OVERVIEW_CACHE_KEY, {
    byProject,
    updatedAt: Date.now(),
  });
}

export function clearAllLocalCaches(): void {
  if (typeof window === 'undefined') return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (
        k === SESSION_CACHE_KEY ||
        k === OVERVIEW_CACHE_KEY ||
        (k && k.startsWith(WORKSPACE_CACHE_PREFIX))
      ) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

