import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FolderGit2,
  FolderSync,
  GitBranch,
  Globe,
  Home,
  Kanban,
  KeyRound,
  Laptop,
  Layers,
  Lock,
  LogOut,
  Mail,
  Maximize2,
  Menu,
  Minimize2,
  Monitor,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import { getWorkspaceMemberRole } from '../shared/permissions.ts';
import type {
  Deployment,
  GitHubRepoItem,
  LiveSession,
  PublicUser,
  RealtimeServerMessage,
  SystemCapabilities,
  Task,
  WebhookEvent,
  Workspace,
  WorkspaceInvitation,
} from '../shared/types.ts';
import { type AuthNotice, AuthPage } from './components/AuthPage.tsx';
import { CodePulseLogo } from './components/CodePulseLogo.tsx';
import type { PaletteTab } from './components/CommandPalette.tsx';
import type { ConsoleSection } from './components/ConsoleViews.tsx';
import type { DeploymentSubTab } from './components/DeploymentsPanel.tsx';
import type { GatekeeperSubTab } from './components/GatekeeperCenter.tsx';
import { LanguageToggle } from './components/LanguageToggle.tsx';
import {
  LocalFolderPickerBox,
  type SelectedLocalFolder,
} from './components/LocalFolderPickerBox.tsx';
import { CodePulseSplashLoader, WorkspaceViewSkeleton } from './components/LoadingUI.tsx';
import { OtaUpdateBanner } from './components/OtaUpdateBanner.tsx';
import type { TeamPreviewSubTab } from './components/preview/TeamPreviewPanel.tsx';
import type { ProjectManageSubTab } from './components/ProjectManageView.tsx';
import type { ZeroGitSubTab } from './components/sync/ZeroGitSyncPanel.tsx';
import { useAutoOtaUpdate } from './hooks/useAutoOtaUpdate.ts';
import { useTauriEvents } from './hooks/useTauriEvents.ts';
import { api, getStoredSessionToken } from './lib/api.ts';
import { readStoredLocale, useLanguage } from './lib/i18nContext.ts';
import {
  clearAllLocalCaches,
  readCachedSession,
  readCachedWorkspaceBundle,
  writeCachedSession,
  writeCachedWorkspaceBundle,
} from './lib/localCache.ts';
import {
  FOLDER_STORAGE_PREFIX,
  pushZeroGitSnapshotWithChunking,
  readSelectedLocalPayloads,
} from './lib/localFolderUpload.ts';
import { realtimeClient } from './lib/realtime.ts';
import {
  isTauriRuntime,
  isWindowFullscreen,
  quitDesktopApp,
  toggleWindowFullscreen,
} from './lib/tauriBridge.ts';

const CommandPalette = lazy(() =>
  import('./components/CommandPalette.tsx').then((m) => ({ default: m.CommandPalette })),
);
const ConsoleViewRouter = lazy(() =>
  import('./components/ConsoleViews.tsx').then((m) => ({ default: m.ConsoleViewRouter })),
);
const DeploymentsPanel = lazy(() =>
  import('./components/DeploymentsPanel.tsx').then((m) => ({ default: m.DeploymentsPanel })),
);
const GatekeeperCenter = lazy(() =>
  import('./components/GatekeeperCenter.tsx').then((m) => ({ default: m.GatekeeperCenter })),
);
const KanbanBoard = lazy(() =>
  import('./components/KanbanBoard.tsx').then((m) => ({ default: m.KanbanBoard })),
);
const LiveMonitorPanel = lazy(() =>
  import('./components/LiveMonitorPanel.tsx').then((m) => ({ default: m.LiveMonitorPanel })),
);
const OnboardingView = lazy(() =>
  import('./components/OnboardingView.tsx').then((m) => ({ default: m.OnboardingView })),
);
const ProjectManageView = lazy(() =>
  import('./components/ProjectManageView.tsx').then((m) => ({ default: m.ProjectManageView })),
);
const TaskDiffModal = lazy(() =>
  import('./components/TaskDiffModal.tsx').then((m) => ({ default: m.TaskDiffModal })),
);
const TeamPreviewPanel = lazy(() =>
  import('./components/preview/TeamPreviewPanel.tsx').then((m) => ({
    default: m.TeamPreviewPanel,
  })),
);
const ZeroGitSyncPanel = lazy(() =>
  import('./components/sync/ZeroGitSyncPanel.tsx').then((m) => ({
    default: m.ZeroGitSyncPanel,
  })),
);

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

const CONSOLE_SECTION_LABELS: Record<ConsoleSection, { id: string; en: string }> = {
  home: { id: 'Ringkasan', en: 'Overview' },
  projects: { id: 'Proyek', en: 'Projects' },
  invitations: { id: 'Undangan Masuk', en: 'Incoming Invitations' },
  repos: { id: 'Repository GitHub', en: 'GitHub Repositories' },
  activity: { id: 'Aktivitas & Log Audit', en: 'Activity & Audit Logs' },
  guide: { id: 'Panduan Setup', en: 'Setup & Guide' },
  vault: { id: 'Integrasi & Vault', en: 'Integrations & Vault' },
};

const TAB_LABELS: Record<PaletteTab, { id: string; en: string }> = {
  board: { id: 'Papan Kanban', en: 'Kanban Board' },
  sync: { id: 'Zero-Git Sync', en: 'Zero-Git Sync' },
  preview: { id: 'Team Preview', en: 'Team Preview' },
  gatekeeper: { id: 'Gatekeeper & Webhook', en: 'Gatekeeper & Webhooks' },
  deployments: { id: 'Deployment Vercel', en: 'Vercel Deployments' },
  live: { id: 'Monitor Layar Langsung', en: 'Live Screen Monitor' },
  manage: { id: 'Kelola Tim & Proyek', en: 'Team & Project' },
};

const AUTH_ERROR_MESSAGES: Record<string, { id: string; en: string }> = {
  github_oauth_not_configured: {
    id: 'GitHub OAuth membutuhkan GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET di .env. Silakan masuk dengan Email & Kata Sandi.',
    en: 'GitHub OAuth requires GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET in .env. Please sign in with Email & Password.',
  },
  invalid_oauth_state: {
    id: 'Sesi GitHub OAuth telah berakhir. Silakan coba masuk kembali.',
    en: 'GitHub OAuth session expired. Please try signing in again.',
  },
  github_token_exchange_failed: {
    id: 'Penukaran token GitHub OAuth gagal. Silakan coba lagi.',
    en: 'GitHub OAuth token exchange failed. Please try again.',
  },
  github_oauth_exception: {
    id: 'Tidak dapat menyelesaikan login GitHub saat ini.',
    en: 'Unable to complete GitHub sign-in right now.',
  },
};

type AuthNoticeDescriptor =
  | { kind: 'github_account_not_found'; ghUser?: string }
  | { kind: 'github_account_exists'; ghUser?: string }
  | { kind: 'auth_error'; code: string };

function readInitialAuthRoute(): {
  route: 'login' | 'register';
  notice: AuthNoticeDescriptor | null;
} {
  if (typeof window === 'undefined') return { route: 'login', notice: null };
  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');
  const authMode = params.get('auth_mode');
  const ghUser = params.get('gh_user')?.trim();
  if (authError) {
    const targetRoute: 'login' | 'register' =
      authMode === 'register' || authError === 'github_account_not_found' ? 'register' : 'login';
    const nextPath = targetRoute === 'register' ? '/signup' : '/login';
    window.history.replaceState({}, '', nextPath);

    if (authError === 'github_account_not_found') {
      return {
        route: 'register',
        notice: { kind: 'github_account_not_found', ghUser: ghUser || undefined },
      };
    }

    if (authError === 'github_account_exists') {
      return {
        route: 'login',
        notice: { kind: 'github_account_exists', ghUser: ghUser || undefined },
      };
    }

    return {
      route: targetRoute,
      notice: { kind: 'auth_error', code: authError },
    };
  }
  if (window.location.pathname === '/signup' || window.location.pathname === '/register') {
    return { route: 'register', notice: null };
  }
  return { route: 'login', notice: null };
}

const PENDING_INVITE_STORAGE_KEY = 'cp_pending_invite_code';

function readInitialInviteCode(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('invite')?.trim();
  if (fromQuery) {
    try {
      window.sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, fromQuery);
    } catch {
      // ignore storage errors
    }
    params.delete('invite');
    const cleanSearch = params.toString();
    const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
    window.history.replaceState({}, '', nextUrl);
    return fromQuery;
  }
  try {
    return window.sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function App() {
  const { L, locale } = useLanguage();
  const isDesktop = isTauriRuntime();
  const [initialRoute] = useState(() => readInitialAuthRoute());
  const [pendingInviteCode, setPendingInviteCode] = useState<string>(() => readInitialInviteCode());
  const [initialCache] = useState(() => {
    const cached = readCachedSession();
    if (!cached) return null;
    if (isTauriRuntime() && !getStoredSessionToken()) return null;
    return cached;
  });
  const [initialWsBundle] = useState(() =>
    initialCache?.activeWorkspaceId
      ? readCachedWorkspaceBundle(initialCache.activeWorkspaceId)
      : null,
  );
  const [booting, setBooting] = useState(() => {
    if (initialCache) return false;
    if (isTauriRuntime() && !getStoredSessionToken()) return false;
    return true;
  });
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(
    () => initialCache?.user ?? null,
  );
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(
    () => initialCache?.capabilities ?? null,
  );
  const [authRoute, setAuthRoute] = useState<'login' | 'register'>(() => initialRoute.route);
  const [authNoticeDesc, setAuthNoticeDesc] = useState<AuthNoticeDescriptor | null>(
    initialRoute.notice,
  );
  const [showOnboarding, setShowOnboarding] = useState(false);

  const authInitialNotice: AuthNotice | null = (() => {
    if (!authNoticeDesc) return null;
    if (authNoticeDesc.kind === 'github_account_not_found') {
      return {
        tone: 'info',
        message: authNoticeDesc.ghUser
          ? L(
              `Akun CodePulse untuk @${authNoticeDesc.ghUser} belum ditemukan. Klik "Daftar dengan GitHub" di bawah untuk membuat akun dan mulai onboarding.`,
              `No CodePulse account found for @${authNoticeDesc.ghUser} yet. Click "Sign up with GitHub" below to create your account and start onboarding.`,
            )
          : L(
              'Akun CodePulse untuk profil GitHub tersebut belum ditemukan. Daftar di bawah untuk membuat akun.',
              'No CodePulse account found for that GitHub profile yet. Sign up below to create one.',
            ),
      };
    }
    if (authNoticeDesc.kind === 'github_account_exists') {
      return {
        tone: 'info',
        message: authNoticeDesc.ghUser
          ? L(
              `Akun GitHub @${authNoticeDesc.ghUser} sudah terdaftar di CodePulse. Klik "Masuk dengan GitHub" di bawah untuk membuka Konsol Anda.`,
              `GitHub account @${authNoticeDesc.ghUser} is already registered in CodePulse. Click "Sign in with GitHub" below to open your Console.`,
            )
          : L(
              'Akun GitHub tersebut sudah terdaftar. Masuk di bawah untuk melanjutkan.',
              'That GitHub account is already registered. Sign in below to continue.',
            ),
      };
    }
    const errEntry = AUTH_ERROR_MESSAGES[authNoticeDesc.code];
    return {
      tone: 'error',
      message: errEntry
        ? L(errEntry.id, errEntry.en)
        : L('Autentikasi gagal. Silakan coba lagi.', 'Authentication failed. Please try again.'),
    };
  })();

  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => initialCache?.workspaces ?? []);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(
    () => initialCache?.activeWorkspaceId ?? null,
  );
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [tasks, setTasks] = useState<Task[]>(() => initialWsBundle?.tasks ?? []);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEvent[]>(
    () => initialWsBundle?.events ?? [],
  );
  const [deployments, setDeployments] = useState<Deployment[]>(
    () => initialWsBundle?.deployments ?? [],
  );
  const [liveSessions, setLiveSessions] = useState<LiveSession[]>(
    () => initialWsBundle?.sessions ?? [],
  );
  const [incomingInvitations, setIncomingInvitations] = useState<WorkspaceInvitation[]>(
    () => initialCache?.invitations ?? [],
  );

  const [navScope, setNavScope] = useState<'console' | 'project'>('console');
  const [consoleSection, setConsoleSection] = useState<ConsoleSection>(() =>
    pendingInviteCode ? 'invitations' : 'home',
  );
  const [activeTab, setActiveTab] = useState<PaletteTab>('board');
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [manageSubTab, setManageSubTab] = useState<ProjectManageSubTab>('team');
  const [syncSubTab, setSyncSubTab] = useState<ZeroGitSubTab>('transfer');
  const [previewSubTab, setPreviewSubTab] = useState<TeamPreviewSubTab>('build');
  const [gatekeeperSubTab, setGatekeeperSubTab] = useState<GatekeeperSubTab>('queue');
  const [deploySubTab, setDeploySubTab] = useState<DeploymentSubTab>('monitor');
  const [expandedMenus, setExpandedMenus] = useState<
    Record<'sync' | 'preview' | 'gatekeeper' | 'deployments' | 'manage', boolean>
  >({
    sync: false,
    preview: false,
    gatekeeper: false,
    deployments: false,
    manage: false,
  });
  const [showNewWorkspace, setShowNewWorkspace] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [externalCreateOpen, setExternalCreateOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [repos, setRepos] = useState<GitHubRepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);
  const [importingRepoId, setImportingRepoId] = useState<number | null>(null);

  const pushToast = useCallback(
    (type: ToastItem['type'], message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const loadGitHubRepos = useCallback(async () => {
    setReposLoading(true);
    setReposError(null);
    try {
      const res = await api.listGitHubRepos();
      setRepos(res.repos);
    } catch (err) {
      setReposError(
        err instanceof Error
          ? err.message
          : L('Tidak dapat memuat repository GitHub', 'Unable to load GitHub repositories'),
      );
    } finally {
      setReposLoading(false);
    }
  }, [L]);

  const loadWorkspaceData = useCallback(async (workspaceId: string) => {
    try {
      const bundle = await api.getWorkspaceBundle(workspaceId);
      setTasks(bundle.tasks);
      setWebhookEvents(bundle.events);
      setDeployments(bundle.deployments);
      setLiveSessions(bundle.sessions);
      writeCachedWorkspaceBundle(workspaceId, bundle);
    } catch {
      const [taskRes, eventRes, deployRes, sessionRes] = await Promise.all([
        api.listTasks(workspaceId),
        api.listWebhookEvents(workspaceId),
        api.listDeployments(workspaceId),
        api.listLiveSessions(workspaceId),
      ]);
      const bundle = {
        tasks: taskRes.tasks,
        events: eventRes.events,
        deployments: deployRes.deployments,
        sessions: sessionRes.sessions,
      };
      setTasks(bundle.tasks);
      setWebhookEvents(bundle.events);
      setDeployments(bundle.deployments);
      setLiveSessions(bundle.sessions);
      writeCachedWorkspaceBundle(workspaceId, bundle);
    }
  }, []);

  const loadInvitations = useCallback(async (): Promise<WorkspaceInvitation[]> => {
    try {
      const res = await api.listMyInvitations();
      setIncomingInvitations(res.incoming);
      return res.incoming;
    } catch {
      return [];
    }
  }, []);

  const loadAuthenticatedState = useCallback(
    async (userOverride?: PublicUser | null, capsOverride?: SystemCapabilities | null) => {
      const [{ workspaces: wsList }, invitations] = await Promise.all([
        api.listWorkspaces(),
        loadInvitations(),
      ]);
      setWorkspaces(wsList);
      const targetId =
        wsList.length > 0
          ? activeWorkspaceId && wsList.some((w) => w.id === activeWorkspaceId)
            ? activeWorkspaceId
            : wsList[0].id
          : null;

      if (targetId) {
        setActiveWorkspaceId(targetId);
      }

      const resolvedUser = userOverride ?? currentUser;
      if (resolvedUser) {
        writeCachedSession({
          user: resolvedUser,
          capabilities: capsOverride ?? capabilities,
          workspaces: wsList,
          activeWorkspaceId: targetId,
          invitations,
        });
      }

      if (targetId) {
        await loadWorkspaceData(targetId);
      }
    },
    [activeWorkspaceId, capabilities, currentUser, loadInvitations, loadWorkspaceData],
  );

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        let me: Awaited<ReturnType<typeof api.getMe>> | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            me = await api.getMe();
            break;
          } catch {
            if (cancelled || attempt === 1) break;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
        if (cancelled || !me) return;
        setCapabilities(me.capabilities);
        setCurrentUser(me.user);
        if (!me.user) {
          clearAllLocalCaches();
          setWorkspaces([]);
          setTasks([]);
          setWebhookEvents([]);
          setDeployments([]);
          setLiveSessions([]);
          setIncomingInvitations([]);
          return;
        }

        const params = new URLSearchParams(window.location.search);
        const githubStatus = params.get('github');
        const connectError = params.get('github_connect_error');
        const ghUserParam = params.get('gh_user')?.trim();
        const wantOnboarding = params.get('onboarding') === '1';

        if (githubStatus || connectError || wantOnboarding) {
          window.history.replaceState({}, '', '/');
        }

        if (wantOnboarding) {
          setShowOnboarding(true);
        }

        const bootLocale = readStoredLocale();
        const tBoot = (idText: string, enText: string) => (bootLocale === 'en' ? enText : idText);

        if (connectError === 'already_linked') {
          pushToast(
            'error',
            ghUserParam
              ? tBoot(
                  `Akun GitHub @${ghUserParam} sudah terhubung ke pengguna CodePulse lain.`,
                  `GitHub account @${ghUserParam} is already linked to another CodePulse user.`,
                )
              : tBoot(
                  'Akun GitHub tersebut sudah terhubung ke pengguna CodePulse lain.',
                  'That GitHub account is already linked to another CodePulse user.',
                ),
          );
        } else if (githubStatus === 'signed_in') {
          pushToast(
            'success',
            tBoot(
              `Selamat datang kembali, ${me.user.displayName}!`,
              `Welcome back, ${me.user.displayName}!`,
            ),
          );
        } else if (githubStatus === 'registered') {
          pushToast(
            'success',
            tBoot(
              'Akun berhasil dibuat dengan GitHub! Selesaikan pengaturan singkat Anda.',
              'Account created with GitHub! Complete your quick setup.',
            ),
          );
        } else if (githubStatus === 'connected') {
          pushToast(
            'success',
            tBoot('GitHub OAuth berhasil terhubung!', 'GitHub OAuth connected cleanly!'),
          );
        }

        await loadAuthenticatedState(me.user, me.capabilities);
      } catch {
        // Unauthenticated or offline; keep SWR cache if available
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function fetchRepos() {
      if (!currentUser?.githubConnected) {
        setRepos([]);
        return;
      }
      setReposLoading(true);
      setReposError(null);
      try {
        const res = await api.listGitHubRepos();
        if (!cancelled) setRepos(res.repos);
      } catch (err) {
        if (!cancelled) {
          const loc = readStoredLocale();
          setReposError(
            err instanceof Error
              ? err.message
              : loc === 'en'
                ? 'Unable to load GitHub repositories'
                : 'Tidak dapat memuat repository GitHub',
          );
        }
      } finally {
        if (!cancelled) setReposLoading(false);
      }
    }
    void fetchRepos();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.githubConnected]);

  // Global Cmd+K / Ctrl+K shortcut for Command Palette (active project scope only)
  useEffect(() => {
    if (!currentUser || navScope !== 'project' || !activeWorkspaceId) return;
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentUser, navScope, activeWorkspaceId]);

  // Workspace realtime WebSocket & Supabase Broadcast sync
  const currentUserId = currentUser?.id ?? null;
  useEffect(() => {
    if (!currentUserId || !activeWorkspaceId) {
      realtimeClient.disconnect();
      return;
    }

    realtimeClient.connect(activeWorkspaceId, currentUserId);
    const unsubscribe = realtimeClient.subscribe((msg: RealtimeServerMessage) => {
      if (msg.type === 'task:created' && msg.workspaceId === activeWorkspaceId) {
        setTasks((prev) =>
          prev.some((t) => t.id === msg.task.id) ? prev : [...prev, msg.task],
        );
      } else if (msg.type === 'task:updated' && msg.workspaceId === activeWorkspaceId) {
        setTasks((prev) => prev.map((t) => (t.id === msg.task.id ? msg.task : t)));
        setSelectedTask((prev) => (prev?.id === msg.task.id ? msg.task : prev));
      } else if (msg.type === 'task:deleted' && msg.workspaceId === activeWorkspaceId) {
        setTasks((prev) => prev.filter((t) => t.id !== msg.taskId));
        setSelectedTask((prev) => (prev?.id === msg.taskId ? null : prev));
      } else if (msg.type === 'workspace:updated') {
        setWorkspaces((prev) =>
          prev.map((w) => (w.id === msg.workspace.id ? msg.workspace : w)),
        );
      } else if (msg.type === 'webhook:received' && msg.workspaceId === activeWorkspaceId) {
        setWebhookEvents((prev) =>
          prev.some((e) => e.id === msg.event.id)
            ? prev
            : [msg.event, ...prev].slice(0, 50),
        );
      } else if (msg.type === 'deployment:updated' && msg.workspaceId === activeWorkspaceId) {
        setDeployments((prev) => {
          const exists = prev.some((d) => d.id === msg.deployment.id);
          if (exists) {
            return prev.map((d) => (d.id === msg.deployment.id ? msg.deployment : d));
          }
          return [msg.deployment, ...prev];
        });
      } else if (msg.type === 'session:updated' && msg.workspaceId === activeWorkspaceId) {
        setLiveSessions(msg.sessions);
      } else if (msg.type === 'invitation:updated') {
        void loadInvitations();
      }
    });

    return () => {
      unsubscribe();
    };
  }, [currentUserId, activeWorkspaceId, loadInvitations]);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  async function handleSelectWorkspace(id: string) {
    setActiveWorkspaceId(id);
    setSelectedTask(null);
    setNavScope('project');
    setMobileMenuOpen(false);
    const cached = readCachedWorkspaceBundle(id);
    if (cached) {
      setTasks(cached.tasks);
      setWebhookEvents(cached.events);
      setDeployments(cached.deployments);
      setLiveSessions(cached.sessions);
      setWorkspaceLoading(false);
    } else {
      setWorkspaceLoading(true);
    }
    try {
      await loadWorkspaceData(id);
    } finally {
      setWorkspaceLoading(false);
    }
  }

  async function handleEnterProject(workspaceId: string, initialTab: PaletteTab = 'board') {
    setActiveTab(initialTab);
    if (
      initialTab === 'sync' ||
      initialTab === 'preview' ||
      initialTab === 'gatekeeper' ||
      initialTab === 'deployments' ||
      initialTab === 'manage'
    ) {
      setExpandedMenus((prev) => ({ ...prev, [initialTab]: true }));
    }
    setNavScope('project');
    setMobileMenuOpen(false);
    if (workspaceId !== activeWorkspaceId) {
      setActiveWorkspaceId(workspaceId);
      setSelectedTask(null);
      const cached = readCachedWorkspaceBundle(workspaceId);
      if (cached) {
        setTasks(cached.tasks);
        setWebhookEvents(cached.events);
        setDeployments(cached.deployments);
        setLiveSessions(cached.sessions);
        setWorkspaceLoading(false);
      } else {
        setWorkspaceLoading(true);
      }
      try {
        await loadWorkspaceData(workspaceId);
      } finally {
        setWorkspaceLoading(false);
      }
    }
  }

  async function handleWorkspaceJoined(ws: Workspace) {
    setWorkspaces((prev) =>
      prev.some((w) => w.id === ws.id)
        ? prev.map((w) => (w.id === ws.id ? ws : w))
        : [...prev, ws],
    );
    setPendingInviteCode('');
    try {
      window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    } catch {
      // ignore storage error
    }
    setActiveWorkspaceId(ws.id);
    await loadWorkspaceData(ws.id);
    setActiveTab('board');
    setNavScope('project');
  }

  function handleWorkspaceUpdated(ws: Workspace) {
    setWorkspaces((prev) => prev.map((w) => (w.id === ws.id ? ws : w)));
  }

  function handleWorkspaceDeleted(workspaceId: string) {
    setWorkspaces((prev) => {
      const next = prev.filter((w) => w.id !== workspaceId);
      if (activeWorkspaceId === workspaceId) {
        setActiveWorkspaceId(next[0]?.id ?? null);
      }
      return next;
    });
    if (activeWorkspaceId === workspaceId) {
      setTasks([]);
      setWebhookEvents([]);
      setDeployments([]);
      setLiveSessions([]);
      setSelectedTask(null);
      setNavScope('console');
      setConsoleSection('projects');
    }
    void loadInvitations();
  }

  async function handleImportRepo(repo: GitHubRepoItem): Promise<boolean> {
    setImportingRepoId(repo.id);
    try {
      const { workspace: created } = await api.createWorkspace({
        name: repo.name,
        description: L(
          `Repository GitHub terhubung: ${repo.fullName}`,
          `Connected GitHub repository: ${repo.fullName}`,
        ),
      });

      const { workspace: linked, notices } = await api.connectGitHubRepo(created.id, {
        owner: repo.owner,
        repo: repo.name,
        repoId: repo.id,
        defaultBranch: repo.defaultBranch,
        enableProtection: true,
      });

      setWorkspaces((prev) => [...prev, linked]);
      setActiveWorkspaceId(linked.id);
      await loadWorkspaceData(linked.id);
      setActiveTab('board');
      setNavScope('project');
      pushToast(
        'success',
        notices[0] ||
          L(
            `Proyek "${linked.name}" berhasil dibuat & terhubung!`,
            `Project "${linked.name}" initialized & linked!`,
          ),
      );
      return true;
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : L('Gagal membuat proyek', 'Failed to initialize project'),
      );
      return false;
    } finally {
      setImportingRepoId(null);
    }
  }

  useEffect(() => {
    function onPopState() {
      if (window.location.pathname === '/signup' || window.location.pathname === '/register') {
        setAuthRoute('register');
      } else {
        setAuthRoute('login');
      }
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateAuth(mode: 'login' | 'register') {
    setAuthNoticeDesc(null);
    setAuthRoute(mode);
    const nextPath = mode === 'register' ? '/signup' : '/login';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleLogout() {
    await api.logout();
    clearAllLocalCaches();
    realtimeClient.disconnect();
    setShowOnboarding(false);
    setNavScope('console');
    setConsoleSection('home');
    setCurrentUser(null);
    setWorkspaces([]);
    setTasks([]);
    setRepos([]);
    setIncomingInvitations([]);
    navigateAuth('login');
  }

  const ota = useAutoOtaUpdate();
  const [desktopFullscreen, setDesktopFullscreen] = useState(false);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    void isWindowFullscreen()
      .then((fs) => {
        if (!cancelled) setDesktopFullscreen(fs);
      })
      .catch(() => {});

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void toggleWindowFullscreen()
          .then((fs) => setDesktopFullscreen(fs))
          .catch(() => {});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isDesktop]);

  useTauriEvents({
    currentUser,
    activeWorkspaceId,
  });

  const toastOverlay = (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-xl border shadow-2xl text-xs ${
            toast.type === 'success'
              ? 'bg-[#082219] border-emerald-500/40 text-emerald-100'
              : toast.type === 'error'
                ? 'bg-[#260b14] border-rose-500/40 text-rose-100'
                : 'bg-[#12141e] border-white/15 text-zinc-100'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          ) : (
            <Activity className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          )}
          <span className="leading-snug flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );

  if (booting) {
    return <CodePulseSplashLoader />;
  }

  if (!currentUser) {
    return (
      <>
        <AuthPage
          mode={authRoute}
          initialNotice={authInitialNotice}
          capabilities={capabilities}
          fullscreen={desktopFullscreen}
          onToggleFullscreen={() => void toggleWindowFullscreen().then(setDesktopFullscreen)}
          onCapabilitiesLoaded={setCapabilities}
          onSwitchMode={(nextMode) => navigateAuth(nextMode)}
          onAuthenticated={(user, isNewAccount) => {
            setNavScope('console');
            setConsoleSection(pendingInviteCode ? 'invitations' : 'home');
            setCurrentUser(user);
            setAuthRoute('login');
            setAuthNoticeDesc(null);
            setShowOnboarding(isNewAccount);
            if (window.location.pathname !== '/') {
              window.history.replaceState({}, '', '/');
            }
            void loadAuthenticatedState(user, capabilities);
          }}
        />
        <OtaUpdateBanner ota={ota} />
      </>
    );
  }

  if (showOnboarding) {
    return (
      <>
        <Suspense fallback={<CodePulseSplashLoader />}>
          <OnboardingView
            currentUser={currentUser}
            capabilities={capabilities}
            repos={repos}
            reposLoading={reposLoading}
            pendingInviteCode={pendingInviteCode}
            onUserUpdated={setCurrentUser}
            onImportRepo={async (repo) => {
              const ok = await handleImportRepo(repo);
              if (ok) setShowOnboarding(false);
            }}
            onWorkspaceCreated={(ws, uploadedFilesCount = 0) => {
              setWorkspaces((prev) => [...prev, ws]);
              setActiveWorkspaceId(ws.id);
              setTasks([]);
              setWebhookEvents([]);
              setDeployments([]);
              setLiveSessions([]);
              setActiveTab(uploadedFilesCount > 0 ? 'sync' : 'board');
              if (uploadedFilesCount > 0) {
                setSyncSubTab('transfer');
                setExpandedMenus((prev) => ({ ...prev, sync: true }));
              }
              setNavScope('project');
              setShowOnboarding(false);
            }}
            onInviteAccepted={(ws) => {
              setShowOnboarding(false);
              void handleWorkspaceJoined(ws);
            }}
            onFinishToConsole={() => {
              setShowOnboarding(false);
              setNavScope('console');
              setConsoleSection(pendingInviteCode ? 'invitations' : 'home');
            }}
            onToast={pushToast}
          />
        </Suspense>
        <OtaUpdateBanner ota={ota} />
        {toastOverlay}
      </>
    );
  }

  const inReviewCount = tasks.filter((t) => t.status === 'in_review').length;
  const latestDeploy = deployments[0] || null;
  const liveUserIds = new Set(liveSessions.map((s) => s.userId));
  const activeProjectRole = activeWorkspace
    ? getWorkspaceMemberRole(activeWorkspace, currentUser)
    : null;

  function openConsoleSection(section: ConsoleSection) {
    setConsoleSection(section);
    setNavScope('console');
    setMobileMenuOpen(false);
  }

  type SidebarDropdownKey = keyof typeof expandedMenus;

  function openProjectTab(tab: PaletteTab) {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setActiveTab(tab);
    if (
      tab === 'sync' ||
      tab === 'preview' ||
      tab === 'gatekeeper' ||
      tab === 'deployments' ||
      tab === 'manage'
    ) {
      setExpandedMenus((prev) => ({ ...prev, [tab]: true }));
    }
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  function handleDropdownHeaderClick(key: SidebarDropdownKey) {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    const isAlreadyInGroup = navScope === 'project' && activeTab === key;
    if (!isAlreadyInGroup) {
      setActiveTab(key);
      setNavScope('project');
      setExpandedMenus((prev) => ({ ...prev, [key]: true }));
    } else {
      setExpandedMenus((prev) => ({ ...prev, [key]: !prev[key] }));
    }
  }

  function openZeroGitTab(subTab: ZeroGitSubTab = 'transfer') {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setSyncSubTab(subTab);
    setActiveTab('sync');
    setExpandedMenus((prev) => ({ ...prev, sync: true }));
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  function openPreviewTab(subTab: TeamPreviewSubTab = 'build') {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setPreviewSubTab(subTab);
    setActiveTab('preview');
    setExpandedMenus((prev) => ({ ...prev, preview: true }));
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  function openGatekeeperTab(subTab: GatekeeperSubTab = 'queue') {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setGatekeeperSubTab(subTab);
    setActiveTab('gatekeeper');
    setExpandedMenus((prev) => ({ ...prev, gatekeeper: true }));
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  function openDeployTab(subTab: DeploymentSubTab = 'monitor') {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setDeploySubTab(subTab);
    setActiveTab('deployments');
    setExpandedMenus((prev) => ({ ...prev, deployments: true }));
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  function openProjectManage(subTab: ProjectManageSubTab = 'team') {
    if (!activeWorkspace) {
      setShowNewWorkspace(true);
      setMobileMenuOpen(false);
      return;
    }
    setManageSubTab(subTab);
    setActiveTab('manage');
    setExpandedMenus((prev) => ({ ...prev, manage: true }));
    setNavScope('project');
    setMobileMenuOpen(false);
  }

  const activeSubTabLabel = (() => {
    if (navScope !== 'project') return null;
    if (activeTab === 'sync') {
      return syncSubTab === 'history'
        ? L('Riwayat Snapshot', 'Snapshot History')
        : syncSubTab === 'diff'
          ? L('Inspeksi & Diff', 'File Diff')
          : L('Push & Pull', 'Push & Pull');
    }
    if (activeTab === 'preview') {
      return previewSubTab === 'builds'
        ? L('Snapshot Build', 'Build Snapshots')
        : previewSubTab === 'viewport'
          ? L('Layar Pratinjau', 'Preview Screen')
          : L('Build & Publish', 'Build & Publish');
    }
    if (activeTab === 'gatekeeper') {
      return gatekeeperSubTab === 'audit'
        ? L('Audit Webhook', 'Webhook Audit')
        : gatekeeperSubTab === 'simulator'
          ? L('Simulator Webhook', 'Webhook Simulator')
          : L('Antrean Review', 'Review Queue');
    }
    if (activeTab === 'deployments') {
      return deploySubTab === 'config'
        ? L('Konfigurasi Vercel', 'Vercel Config')
        : L('Riwayat & Log Build', 'History & Logs');
    }
    if (activeTab === 'manage') {
      return manageSubTab === 'repo'
        ? L('Repository & Info', 'Repository & Info')
        : L('Tim & Undangan', 'Team & Invites');
    }
    return null;
  })();

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0b0c12] border-r border-white/8">
      {/* Sidebar Brand */}
      <button
        type="button"
        onClick={() => openConsoleSection('home')}
        className="h-14 px-4 flex items-center justify-between border-b border-white/8 hover:bg-white/[0.02] transition cursor-pointer text-left shrink-0"
      >
        <div className="flex items-center gap-2.5">
          <CodePulseLogo size="sm" />
          <span className="font-bold tracking-tight text-white text-sm">CodePulse</span>
        </div>
        <span
          className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
            navScope === 'project' && activeWorkspace
              ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/25'
              : 'bg-white/5 text-zinc-400'
          }`}
        >
          {navScope === 'project' && activeWorkspace ? L('PROYEK', 'PROJECT') : 'HUB'}
        </span>
      </button>

      {/* Scrollable Contextual Sidebar Navigation (Swaps between Hub & Project menus) */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {navScope === 'project' && activeWorkspace ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => openConsoleSection('home')}
              className="w-full px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/8 flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>{L('Kembali ke Hub', 'Back to Hub')}</span>
            </button>

            <div className="pt-3 border-t border-white/[0.07] space-y-2 px-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  {L('Proyek Aktif', 'Active Project')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowNewWorkspace(true)}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-300 hover:text-indigo-200 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{L('Baru', 'New')}</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <select
                  value={activeWorkspace.id}
                  onChange={(e) => void handleSelectWorkspace(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-medium text-white focus:outline-none focus:border-indigo-500 truncate"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>

                {activeWorkspace.githubOwner && activeWorkspace.githubRepo ? (
                  <button
                    type="button"
                    onClick={() => openProjectManage('repo')}
                    title={L(
                      'Kelola repository, webhook & detail proyek',
                      'Manage repository, webhook & project details',
                    )}
                    className={`w-full px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-[11px] font-mono transition cursor-pointer ${
                      navScope === 'project' && activeTab === 'manage' && manageSubTab === 'repo'
                        ? 'bg-indigo-500/15 border-indigo-400/40 text-white'
                        : 'bg-zinc-950/70 hover:bg-zinc-900 border-white/6 hover:border-white/15'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-zinc-300 truncate">
                      <GitBranch className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span className="truncate">
                        {activeWorkspace.githubOwner}/{activeWorkspace.githubRepo}
                      </span>
                    </span>
                    {activeWorkspace.branchProtected ? (
                      <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : (
                      <Unlock className="w-3 h-3 text-amber-400 shrink-0" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openProjectManage('repo')}
                    className={`w-full px-2.5 py-1.5 rounded-lg border border-dashed flex items-center justify-between gap-2 text-[11px] transition cursor-pointer ${
                      navScope === 'project' && activeTab === 'manage' && manageSubTab === 'repo'
                        ? 'bg-indigo-500/15 border-indigo-400/50 text-white'
                        : 'bg-zinc-950/50 hover:bg-zinc-900 border-white/15 hover:border-indigo-400/40 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <GitBranch className="w-3 h-3 text-amber-400 shrink-0" />
                      <span className="truncate">
                        {activeProjectRole === 'leader'
                          ? L('Hubungkan Repo GitHub', 'Connect GitHub Repo')
                          : L('Info Repository', 'Repository Info')}
                      </span>
                    </span>
                    <SlidersHorizontal className="w-3 h-3 text-zinc-500 shrink-0" />
                  </button>
                )}
              </div>
            </div>

          <nav className="space-y-1">
            <SidebarItem
              active={navScope === 'project' && activeTab === 'board'}
              onClick={() => openProjectTab('board')}
              icon={<Kanban className="w-4 h-4" />}
              label={L('Papan Kanban', 'Kanban Board')}
              badge={activeWorkspace && tasks.length > 0 ? String(tasks.length) : undefined}
            />

            <SidebarDropdown
              active={navScope === 'project' && activeTab === 'sync'}
              expanded={expandedMenus.sync}
              onToggle={() => handleDropdownHeaderClick('sync')}
              icon={<FolderSync className="w-4 h-4" />}
              label="Zero-Git Sync"
              badge={isDesktop ? 'SHA-256' : undefined}
              badgeTone="emerald"
              items={[
                {
                  label: L('Push & Pull', 'Push & Pull'),
                  active: navScope === 'project' && activeTab === 'sync' && syncSubTab === 'transfer',
                  onClick: () => openZeroGitTab('transfer'),
                },
                {
                  label: L('Riwayat Snapshot', 'Snapshot History'),
                  active: navScope === 'project' && activeTab === 'sync' && syncSubTab === 'history',
                  onClick: () => openZeroGitTab('history'),
                },
                {
                  label: L('Inspeksi & Diff', 'File Diff'),
                  active: navScope === 'project' && activeTab === 'sync' && syncSubTab === 'diff',
                  onClick: () => openZeroGitTab('diff'),
                },
              ]}
            />

            <SidebarDropdown
              active={navScope === 'project' && activeTab === 'preview'}
              expanded={expandedMenus.preview}
              onToggle={() => handleDropdownHeaderClick('preview')}
              icon={<Globe className="w-4 h-4" />}
              label="Team Preview"
              badge={isDesktop ? 'IN-APP' : undefined}
              badgeTone="cyan"
              items={[
                {
                  label: L('Build & Publish', 'Build & Publish'),
                  active: navScope === 'project' && activeTab === 'preview' && previewSubTab === 'build',
                  onClick: () => openPreviewTab('build'),
                },
                {
                  label: L('Snapshot Build', 'Build Snapshots'),
                  active: navScope === 'project' && activeTab === 'preview' && previewSubTab === 'builds',
                  onClick: () => openPreviewTab('builds'),
                },
                {
                  label: L('Layar Pratinjau', 'Preview Screen'),
                  active: navScope === 'project' && activeTab === 'preview' && previewSubTab === 'viewport',
                  onClick: () => openPreviewTab('viewport'),
                },
              ]}
            />

            <SidebarDropdown
              active={navScope === 'project' && activeTab === 'gatekeeper'}
              expanded={expandedMenus.gatekeeper}
              onToggle={() => handleDropdownHeaderClick('gatekeeper')}
              icon={<ShieldCheck className="w-4 h-4" />}
              label="Gatekeeper"
              badge={activeWorkspace && inReviewCount > 0 ? `${inReviewCount} PR` : undefined}
              badgeTone="violet"
              items={[
                {
                  label: L('Antrean Review', 'Review Queue'),
                  active:
                    navScope === 'project' && activeTab === 'gatekeeper' && gatekeeperSubTab === 'queue',
                  badge: activeWorkspace && inReviewCount > 0 ? String(inReviewCount) : undefined,
                  onClick: () => openGatekeeperTab('queue'),
                },
                {
                  label: L('Audit Webhook', 'Webhook Audit'),
                  active:
                    navScope === 'project' && activeTab === 'gatekeeper' && gatekeeperSubTab === 'audit',
                  badge: webhookEvents.length > 0 ? String(webhookEvents.length) : undefined,
                  onClick: () => openGatekeeperTab('audit'),
                },
                {
                  label: L('Simulator Webhook', 'Webhook Simulator'),
                  active:
                    navScope === 'project' &&
                    activeTab === 'gatekeeper' &&
                    gatekeeperSubTab === 'simulator',
                  onClick: () => openGatekeeperTab('simulator'),
                },
              ]}
            />

            <SidebarDropdown
              active={navScope === 'project' && activeTab === 'deployments'}
              expanded={expandedMenus.deployments}
              onToggle={() => handleDropdownHeaderClick('deployments')}
              icon={<Rocket className="w-4 h-4" />}
              label={L('Deployment', 'Deployments')}
              badge={activeWorkspace && latestDeploy ? latestDeploy.status : undefined}
              badgeTone={
                latestDeploy?.status === 'READY'
                  ? 'emerald'
                  : latestDeploy?.status === 'ERROR'
                    ? 'rose'
                    : 'amber'
              }
              items={[
                {
                  label: L('Riwayat & Log Build', 'History & Logs'),
                  active:
                    navScope === 'project' && activeTab === 'deployments' && deploySubTab === 'monitor',
                  onClick: () => openDeployTab('monitor'),
                },
                {
                  label: L('Konfigurasi Vercel', 'Vercel Config'),
                  active:
                    navScope === 'project' && activeTab === 'deployments' && deploySubTab === 'config',
                  onClick: () => openDeployTab('config'),
                },
              ]}
            />

            <SidebarItem
              active={navScope === 'project' && activeTab === 'live'}
              onClick={() => openProjectTab('live')}
              icon={<Monitor className="w-4 h-4" />}
              label={L('Monitor Langsung', 'Live Monitor')}
              badge={
                activeWorkspace && liveSessions.length > 0
                  ? `${liveSessions.length} LIVE`
                  : undefined
              }
              badgeTone="cyan"
            />

            <SidebarDropdown
              active={navScope === 'project' && activeTab === 'manage'}
              expanded={expandedMenus.manage}
              onToggle={() => handleDropdownHeaderClick('manage')}
              icon={<SlidersHorizontal className="w-4 h-4" />}
              label={L('Kelola Proyek', 'Project Settings')}
              items={[
                {
                  label: L('Tim & Undangan', 'Team & Invites'),
                  active: navScope === 'project' && activeTab === 'manage' && manageSubTab === 'team',
                  badge: activeWorkspace ? String(activeWorkspace.members.length) : undefined,
                  onClick: () => openProjectManage('team'),
                },
                {
                  label: L('Repo & Info Proyek', 'Repo & Details'),
                  active: navScope === 'project' && activeTab === 'manage' && manageSubTab === 'repo',
                  onClick: () => openProjectManage('repo'),
                },
              ]}
            />
          </nav>

            {/* Project Members (Contextual to Selected Project Only) */}
            <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
              <div className="flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  {L(
                    `Tim Proyek (${activeWorkspace.members.length})`,
                    `Project Team (${activeWorkspace.members.length})`,
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => openProjectManage('team')}
                  className={`inline-flex items-center gap-1 text-[10px] font-medium transition cursor-pointer px-1.5 py-0.5 rounded-md ${
                    navScope === 'project' && activeTab === 'manage' && manageSubTab === 'team'
                      ? 'bg-indigo-500/20 border border-indigo-400/40 text-indigo-200'
                      : 'text-indigo-300 hover:text-indigo-200 hover:bg-white/[0.04]'
                  }`}
                  title={
                    activeProjectRole === 'leader'
                      ? L('Kelola anggota tim & undangan proyek', 'Manage team members & invitations')
                      : L('Lihat tim & opsi proyek', 'View team & project options')
                  }
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>
                    {activeProjectRole === 'leader'
                      ? L('Kelola', 'Manage')
                      : L('Detail', 'Details')}
                  </span>
                </button>
              </div>
              {activeWorkspace.members.map((m) => {
                const isLive = liveUserIds.has(m.userId);
                return (
                  <div
                    key={m.userId}
                    className="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="relative shrink-0">
                        <img
                          src={m.avatarUrl}
                          alt={m.username}
                          className="w-6 h-6 rounded-full ring-1 ring-white/15 bg-zinc-800"
                        />
                        {isLive && (
                          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-cyan-400 ring-2 ring-[#0b0c12] animate-pulse" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-zinc-200 truncate">
                          @{m.username}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${
                        isLive
                          ? 'bg-cyan-500/15 text-cyan-300'
                          : m.role === 'leader'
                            ? 'bg-indigo-500/15 text-indigo-300'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {isLive ? 'LIVE' : m.role === 'leader' ? 'Lead' : L('Anggota', 'Member')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <nav className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-2 pb-1">
              Platform
            </div>
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'home'}
              onClick={() => openConsoleSection('home')}
              icon={<Home className="w-4 h-4" />}
              label={L('Ringkasan', 'Overview')}
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'projects'}
              onClick={() => openConsoleSection('projects')}
              icon={<Layers className="w-4 h-4" />}
              label={L('Proyek', 'Projects')}
              badge={workspaces.length > 0 ? String(workspaces.length) : undefined}
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'invitations'}
              onClick={() => openConsoleSection('invitations')}
              icon={<Mail className="w-4 h-4" />}
              label={L('Undangan', 'Invitations')}
              badge={incomingInvitations.length > 0 ? String(incomingInvitations.length) : undefined}
              badgeTone="emerald"
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'repos'}
              onClick={() => openConsoleSection('repos')}
              icon={<FolderGit2 className="w-4 h-4" />}
              label={L('Repo GitHub', 'GitHub Repos')}
              badge={repos.length > 0 ? String(repos.length) : undefined}
              badgeTone="cyan"
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'activity'}
              onClick={() => openConsoleSection('activity')}
              icon={<Activity className="w-4 h-4" />}
              label={L('Log Aktivitas', 'Activity Logs')}
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'guide'}
              onClick={() => openConsoleSection('guide')}
              icon={<BookOpen className="w-4 h-4" />}
              label={L('Panduan Setup', 'Setup & Guide')}
            />
            <SidebarItem
              active={navScope === 'console' && consoleSection === 'vault'}
              onClick={() => openConsoleSection('vault')}
              icon={<KeyRound className="w-4 h-4" />}
              label={L('Integrasi & Vault', 'Integrations & Vault')}
            />
          </nav>
        )}
      </div>

      {/* Neutral Account Footer */}
      <div className="p-3 border-t border-white/8 space-y-2 shrink-0">
        {isDesktop && (
          <button
            type="button"
            disabled={ota.checking}
            onClick={() => void ota.checkNow(true)}
            className="w-full px-2.5 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-500/25 flex items-center justify-between gap-2 text-[10px] font-mono text-emerald-300 transition cursor-pointer disabled:opacity-60"
            title={L('Klik untuk cek & pasang update otomatis OTA', 'Click to check & auto-apply OTA updates')}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Laptop className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{L('Desktop Aktif', 'Desktop Active')}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-200 shrink-0">
              <span>
                {ota.checking ? L('Mengecek...', 'Checking...') : L('Cek Update', 'Update')}
              </span>
              <RefreshCw className={`w-3 h-3 shrink-0 ${ota.checking ? 'animate-spin' : ''}`} />
            </span>
          </button>
        )}
        <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={currentUser.avatarUrl}
            alt={currentUser.username}
            className="w-7 h-7 rounded-full border border-white/15 bg-zinc-800 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-zinc-200 truncate">
              {currentUser.displayName}
            </div>
            <div className="text-[10px] font-mono text-zinc-500 truncate">
              @{currentUser.username}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          title={L('Keluar', 'Sign out')}
        >
          <LogOut className="w-4 h-4" />
        </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-cp-grid text-zinc-100 flex">
      {/* Unified Desktop Left Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/80"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Slim Top Command Header */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 border-b border-white/8 bg-[#07080c]/95 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-zinc-500 hidden sm:inline truncate max-w-[160px]">
                {navScope === 'console'
                  ? L('Konsol', 'Console')
                  : activeWorkspace?.name || L('Workspace Proyek', 'Project Workspace')}
              </span>
              <span className="text-zinc-700 hidden sm:inline">/</span>
              <span className="font-semibold text-white truncate">
                {navScope === 'console'
                  ? L(
                      CONSOLE_SECTION_LABELS[consoleSection].id,
                      CONSOLE_SECTION_LABELS[consoleSection].en,
                    )
                  : L(TAB_LABELS[activeTab].id, TAB_LABELS[activeTab].en)}
              </span>
              {activeSubTabLabel && (
                <>
                  <span className="text-zinc-700 hidden md:inline">/</span>
                  <span className="text-indigo-200 font-medium hidden md:inline truncate max-w-[170px]">
                    {activeSubTabLabel}
                  </span>
                </>
              )}
              {navScope === 'project' && activeProjectRole && (
                <span
                  className={`hidden sm:inline-flex text-[10px] font-mono uppercase px-2 py-0.5 rounded-md border ${
                    activeProjectRole === 'leader'
                      ? 'bg-indigo-500/12 border-indigo-500/25 text-indigo-300'
                      : 'bg-cyan-500/12 border-cyan-500/25 text-cyan-300'
                  }`}
                >
                  {activeProjectRole === 'leader' ? 'Project Lead' : L('Kontributor', 'Contributor')}
                </span>
              )}
            </div>
          </div>

          {/* Center Search / Command Palette Trigger (active project scope only) */}
          {navScope === 'project' && activeWorkspace && (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden md:flex items-center justify-between gap-6 px-3 py-1.5 rounded-xl bg-zinc-900/90 hover:bg-zinc-900 border border-white/10 text-xs text-zinc-400 transition cursor-pointer w-64"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-zinc-500" />
                <span>{L('Cari tugas atau perintah...', 'Search tasks or commands...')}</span>
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-zinc-950 border border-white/10 font-mono text-[10px] text-zinc-400">
                Ctrl K
              </kbd>
            </button>
          )}

          {/* Right Controls (Neutral Identity) */}
          <div className="flex items-center gap-2.5 shrink-0">
            {navScope === 'project' &&
              latestDeploy?.previewUrl &&
              latestDeploy.status === 'READY' &&
              !latestDeploy.vercelDeploymentId?.startsWith('dpl_sim_') && (
                <a
                  href={latestDeploy.previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-300 text-[11px] font-mono transition"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>{L('Pratinjau Langsung', 'Live Preview')}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}

            <LanguageToggle />

            {isDesktop && (
              <button
                type="button"
                onClick={() => void toggleWindowFullscreen().then(setDesktopFullscreen)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
                title={
                  desktopFullscreen
                    ? L('Keluar Layar Penuh (F11)', 'Exit Fullscreen (F11)')
                    : L('Mode Layar Penuh (F11)', 'Fullscreen (F11)')
                }
              >
                {desktopFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => openConsoleSection('vault')}
              className="flex items-center gap-2 pl-2 border-l border-white/10 hover:opacity-90 transition cursor-pointer"
              title={L('Pengaturan Akun & Vault', 'Account & Vault Settings')}
            >
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.username}
                className="w-7 h-7 rounded-full border border-white/15 bg-zinc-800"
              />
              <span className="hidden sm:inline text-xs font-medium text-zinc-200">
                @{currentUser.username}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
              title={L('Keluar Akun', 'Sign out')}
            >
              <LogOut className="w-4 h-4" />
            </button>
            {isDesktop && (
              <button
                type="button"
                onClick={() => void quitDesktopApp()}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15 transition cursor-pointer"
                title={L('Tutup Aplikasi', 'Close App')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* Unified Dynamic Canvas */}
        <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6">
          <Suspense fallback={<WorkspaceViewSkeleton tab={activeTab} />}>
            {navScope === 'console' ? (
              <ConsoleViewRouter
                section={consoleSection}
                currentUser={currentUser}
                workspaces={workspaces}
                capabilities={capabilities}
                repos={repos}
                reposLoading={reposLoading}
                reposError={reposError}
                incomingInvitations={incomingInvitations}
                pendingInviteCode={pendingInviteCode}
                onRefreshRepos={loadGitHubRepos}
                onRefreshInvitations={async () => {
                  await loadInvitations();
                }}
                onWorkspaceJoined={handleWorkspaceJoined}
                onImportRepo={async (repo) => {
                  await handleImportRepo(repo);
                }}
                importingRepoId={importingRepoId}
                onNavigateSection={openConsoleSection}
                onEnterProject={handleEnterProject}
                onOpenNewWorkspaceModal={() => setShowNewWorkspace(true)}
                onWorkspaceUpdated={handleWorkspaceUpdated}
                onWorkspaceDeleted={handleWorkspaceDeleted}
                onUserUpdated={setCurrentUser}
                onToast={pushToast}
              />
            ) : !activeWorkspace ? (
              <div className="cp-panel p-12 rounded-2xl text-center space-y-4 max-w-xl mx-auto mt-8">
                <h2 className="text-xl font-semibold text-white">
                  {L('Belum ada proyek yang dipilih', 'No project selected')}
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  {locale === 'id' ? (
                    <>
                      Buat workspace proyek pertamamu untuk menghubungkan repository GitHub,
                      mengaktifkan proteksi branch <code>main</code>, mengatur tugas Kanban, dan
                      deploy ke Vercel.
                    </>
                  ) : (
                    <>
                      Create your first project workspace to link a GitHub repository, enable{' '}
                      <code>main</code> branch protection, organize Kanban tasks, and deploy to
                      Vercel.
                    </>
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewWorkspace(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{L('Buat Proyek Pertama', 'Create First Project')}</span>
                </button>
              </div>
            ) : workspaceLoading ? (
              <WorkspaceViewSkeleton tab={activeTab} />
            ) : (
              <>
                {activeTab === 'board' && (
                  <KanbanBoard
                    workspace={activeWorkspace}
                    tasks={tasks}
                    currentUser={currentUser}
                    externalCreateOpen={externalCreateOpen}
                    onCloseExternalCreate={() => setExternalCreateOpen(false)}
                    onTasksChange={setTasks}
                    onOpenTask={(t) => setSelectedTask(t)}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'sync' && (
                  <ZeroGitSyncPanel
                    key={`sync-${activeWorkspace.id}`}
                    workspace={activeWorkspace}
                    tasks={tasks}
                    activeSubTab={syncSubTab}
                    onChangeSubTab={openZeroGitTab}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'preview' && (
                  <TeamPreviewPanel
                    key={`preview-${activeWorkspace.id}`}
                    workspace={activeWorkspace}
                    activeSubTab={previewSubTab}
                    onChangeSubTab={openPreviewTab}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'gatekeeper' && (
                  <GatekeeperCenter
                    workspace={activeWorkspace}
                    tasks={tasks}
                    events={webhookEvents}
                    currentUser={currentUser}
                    activeSubTab={gatekeeperSubTab}
                    onChangeSubTab={openGatekeeperTab}
                    onWorkspaceUpdated={(ws) =>
                      setWorkspaces((prev) => prev.map((w) => (w.id === ws.id ? ws : w)))
                    }
                    onOpenTask={(t) => setSelectedTask(t)}
                    onOpenRepoConnect={() => openProjectManage('repo')}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'deployments' && (
                  <DeploymentsPanel
                    workspace={activeWorkspace}
                    deployments={deployments}
                    currentUser={currentUser}
                    activeSubTab={deploySubTab}
                    onChangeSubTab={openDeployTab}
                    onWorkspaceUpdated={(ws) =>
                      setWorkspaces((prev) => prev.map((w) => (w.id === ws.id ? ws : w)))
                    }
                    onUserUpdated={setCurrentUser}
                    onDeploymentCreated={(dep) =>
                      setDeployments((prev) =>
                        prev.some((d) => d.id === dep.id) ? prev : [dep, ...prev],
                      )
                    }
                    onOpenSettings={() => openConsoleSection('vault')}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'live' && (
                  <LiveMonitorPanel
                    key={activeWorkspace.id}
                    workspace={activeWorkspace}
                    tasks={tasks}
                    sessions={liveSessions}
                    currentUser={currentUser}
                    iceServers={
                      capabilities?.iceServers || [
                        { urls: 'stun:stun.l.google.com:19302' },
                      ]
                    }
                    onSessionsChange={setLiveSessions}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'manage' && (
                  <ProjectManageView
                    key={activeWorkspace.id}
                    workspace={activeWorkspace}
                    currentUser={currentUser}
                    capabilities={capabilities}
                    activeSubTab={manageSubTab}
                    onChangeSubTab={setManageSubTab}
                    onWorkspaceUpdated={handleWorkspaceUpdated}
                    onWorkspaceDeleted={handleWorkspaceDeleted}
                    onInvitationsChanged={() => void loadInvitations()}
                    onToast={pushToast}
                  />
                )}
              </>
            )}
          </Suspense>
        </main>
      </div>

      {/* Global Command Palette */}
      <Suspense fallback={null}>
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          tasks={tasks}
          onNavigate={(tab) => openProjectTab(tab)}
          onSelectTask={(task) => setSelectedTask(task)}
          onNewTask={() => {
            setNavScope('project');
            setActiveTab('board');
            setExternalCreateOpen(true);
          }}
        />
      </Suspense>

      {/* Task Detail & Gatekeeper Diff Modal */}
      {selectedTask && activeWorkspace && (
        <Suspense fallback={null}>
          <TaskDiffModal
            workspace={activeWorkspace}
            task={selectedTask}
            currentUser={currentUser}
            onClose={() => setSelectedTask(null)}
            onTaskUpdated={(updated) => {
              setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
              setSelectedTask(updated);
            }}
            onToast={pushToast}
          />
        </Suspense>
      )}

      {/* Create Workspace Modal */}
      {showNewWorkspace && (
        <CreateWorkspaceModal
          onClose={() => setShowNewWorkspace(false)}
          onCreated={async (ws, uploadedFilesCount = 0) => {
            setWorkspaces((prev) => [...prev, ws]);
            setActiveWorkspaceId(ws.id);
            await loadWorkspaceData(ws.id);
            setShowNewWorkspace(false);
            setActiveTab(uploadedFilesCount > 0 ? 'sync' : 'board');
            if (uploadedFilesCount > 0) {
              setSyncSubTab('transfer');
              setExpandedMenus((prev) => ({ ...prev, sync: true }));
            }
            setNavScope('project');
            pushToast(
              'success',
              uploadedFilesCount > 0
                ? L(
                    `Proyek "${ws.name}" dibuat & ${uploadedFilesCount} berkas lokal berhasil diunggah ke Zero-Git!`,
                    `Project "${ws.name}" created & ${uploadedFilesCount} local files uploaded to Zero-Git!`,
                  )
                : L(`Proyek "${ws.name}" berhasil dibuat!`, `Project "${ws.name}" created!`),
            );
          }}
          onError={(msg) => pushToast('error', msg)}
        />
      )}

      {/* Toast Stack & OTA Update Prompt */}
      <OtaUpdateBanner ota={ota} />
      {toastOverlay}
    </div>
  );
}

const SIDEBAR_BADGE_TONES = {
  zinc: 'bg-zinc-800 text-zinc-300',
  violet: 'bg-violet-500/20 text-violet-300',
  emerald: 'bg-emerald-500/20 text-emerald-300',
  rose: 'bg-rose-500/20 text-rose-300',
  amber: 'bg-amber-500/20 text-amber-300',
  cyan: 'bg-cyan-500/20 text-cyan-300',
} as const;

type SidebarBadgeTone = keyof typeof SIDEBAR_BADGE_TONES;

function SidebarItem({
  active,
  onClick,
  icon,
  label,
  badge,
  badgeTone = 'zinc',
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: string;
  badgeTone?: SidebarBadgeTone;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
        active
          ? 'bg-indigo-500/15 text-white border border-indigo-500/30 shadow-sm'
          : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span className={active ? 'text-indigo-400' : 'text-zinc-500'}>{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {badge && (
        <span
          className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 tabular-nums ${SIDEBAR_BADGE_TONES[badgeTone]}`}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

function SidebarDropdown({
  active,
  expanded,
  onToggle,
  icon,
  label,
  badge,
  badgeTone = 'zinc',
  items,
}: {
  active: boolean;
  expanded: boolean;
  onToggle: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: string;
  badgeTone?: SidebarBadgeTone;
  items: Array<{
    label: string;
    active: boolean;
    badge?: string;
    onClick: () => void;
  }>;
}) {
  return (
    <div className="space-y-0.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
          active
            ? 'bg-indigo-500/15 text-white border border-indigo-500/30 shadow-sm'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span className={active ? 'text-indigo-400 shrink-0' : 'text-zinc-500 shrink-0'}>
            {icon}
          </span>
          <span className="truncate">{label}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {badge && (
            <span
              className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 tabular-nums ${SIDEBAR_BADGE_TONES[badgeTone]}`}
            >
              {badge}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-150 ${
              expanded ? 'rotate-180 text-zinc-300' : ''
            }`}
          />
        </span>
      </button>

      {expanded && (
        <div className="ml-4 pl-2.5 border-l border-white/10 space-y-0.5 py-0.5">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                item.active
                  ? 'bg-indigo-500/18 text-white border border-indigo-400/25'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    item.active ? 'bg-indigo-400' : 'bg-zinc-600'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge && (
                <span className="px-1.5 py-0.5 rounded bg-zinc-800/90 text-zinc-300 font-mono text-[9px] shrink-0 tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CreateWorkspaceModal({
  onClose,
  onCreated,
  onError,
}: {
  onClose: () => void;
  onCreated: (ws: Workspace, uploadedFilesCount?: number) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const { L } = useLanguage();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [localFolder, setLocalFolder] = useState<SelectedLocalFolder | null>(null);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setUploadStage(null);
    let createdWorkspace: Workspace | null = null;
    try {
      const { workspace } = await api.createWorkspace({
        name: name.trim(),
        description: description.trim(),
      });
      createdWorkspace = workspace;

      let uploadedFilesCount = 0;
      if (localFolder) {
        if (!localFolder.folderPath.startsWith('[Browser]')) {
          window.localStorage.setItem(
            `${FOLDER_STORAGE_PREFIX}${workspace.id}`,
            localFolder.folderPath,
          );
        }
        setUploadStage(
          L('Membaca & mengunggah berkas lokal...', 'Reading & uploading local files...'),
        );
        const payloads = await readSelectedLocalPayloads({
          folderPath: localFolder.folderPath,
          relativePaths: localFolder.manifest.map((m) => m.relative_path),
          browserFileMap: localFolder.browserFileMap,
        });
        await pushZeroGitSnapshotWithChunking({
          workspaceId: workspace.id,
          message: L(
            `Upload awal folder proyek (${localFolder.displayName})`,
            `Initial project folder upload (${localFolder.displayName})`,
          ),
          manifest: localFolder.manifest,
          payloads,
          onProgress: (done, total) => {
            setUploadStage(
              L(`Mengunggah berkas ${done}/${total}...`, `Uploading files ${done}/${total}...`),
            );
          },
        });
        uploadedFilesCount = localFolder.manifest.length;
      }

      await onCreated(workspace, uploadedFilesCount);
    } catch (err) {
      onError(
        err instanceof Error
          ? err.message
          : L('Gagal membuat workspace', 'Failed to create workspace'),
      );
      if (createdWorkspace) {
        await onCreated(createdWorkspace, 0);
      }
    } finally {
      setSaving(false);
      setUploadStage(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#10121b] border border-white/12 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-base font-semibold text-white">
            {L('Buat Workspace / Upload Proyek Lokal', 'Create Workspace / Upload Local Project')}
          </h3>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              {L('Nama Proyek / Workspace', 'Project / Workspace Name')}
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={L('mis. SmartLibrary Capstone', 'e.g. SmartLibrary Capstone')}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              {L('Deskripsi', 'Description')}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={L(
                'Ringkasan singkat proyek tim Anda...',
                'Short summary of your team project...',
              )}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <LocalFolderPickerBox
            value={localFolder}
            onChange={(next) => {
              setLocalFolder(next);
              if (next && !name.trim()) {
                setName(next.displayName);
              }
            }}
            onError={onError}
            disabled={saving}
          />

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-medium hover:bg-zinc-700 cursor-pointer disabled:opacity-40"
            >
              {L('Batal', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {saving
                ? uploadStage || L('Membuat...', 'Creating...')
                : localFolder
                  ? L('Buat & Upload Folder', 'Create & Upload Folder')
                  : L('Buat Workspace', 'Create Workspace')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default App;
