import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  FolderGit2,
  Lock,
  Radio,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import type {
  GitHubRepoItem,
  PublicUser,
  SystemCapabilities,
  Workspace,
} from '../../shared/types.ts';
import { useLanguage } from '../lib/i18nContext.ts';
import type { ConsoleSection } from './ConsoleViews.tsx';
import { GitHubIcon } from './GitHubIcon.tsx';

interface IntegrationsVaultViewProps {
  currentUser: PublicUser;
  capabilities: SystemCapabilities | null;
  workspaces: Workspace[];
  repos: GitHubRepoItem[];
  onNavigateSection: (section: ConsoleSection) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const GITHUB_SCOPES = [
  {
    scope: 'repo',
    labelId: 'Akses Repository & PR',
    labelEn: 'Repository & PR Access',
    descId: 'Baca repo, ambil diff, dan setujui/merge PR',
    descEn: 'Read repos, fetch diffs, and approve/merge PRs',
  },
  {
    scope: 'admin:repo_hook',
    labelId: 'Webhook & Proteksi',
    labelEn: 'Webhooks & Guard',
    descId: 'Daftarkan webhook push & terapkan proteksi branch',
    descEn: 'Register push webhooks & enforce branch protection',
  },
  {
    scope: 'read:user',
    labelId: 'Sinkronisasi Identitas',
    labelEn: 'Identity Sync',
    descId: 'Sinkronkan nama profil, avatar, dan handle GitHub',
    descEn: 'Sync profile name, avatar, and GitHub handle',
  },
];

export function IntegrationsVaultView({
  currentUser,
  capabilities,
  workspaces,
  repos,
  onNavigateSection,
  onToast,
}: IntegrationsVaultViewProps) {
  const { L, locale } = useLanguage();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const linkedRepoWorkspaces = workspaces.filter((w) => Boolean(w.githubRepo)).length;
  const webhookUrl = `${window.location.origin}/api/webhooks/github`;

  function copyValue(key: string, text: string, label: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    onToast('info', L(`${label} disalin ke papan klip.`, `${label} copied to clipboard.`));
    setTimeout(() => setCopiedKey(null), 1800);
  }

  return (
    <div className="space-y-6">
      {/* Hero Banner with Ambient Glow & Security Posture Chips */}
      <div className="cp-panel rounded-2xl p-6 relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-300">
                <ShieldCheck className="w-3 h-3" />
                <span>{L('Vault Terenkripsi AES-256-GCM', 'AES-256-GCM Encrypted Vault')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/12 border border-cyan-500/25 text-cyan-300">
                <Lock className="w-3 h-3" />
                <span>{L('Sesi HTTP-Only Bertanda Tangan', 'HTTP-Only Signed Session')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/25 text-indigo-300">
                <span>
                  {currentUser.githubConnected
                    ? L('GitHub Opsional: Terhubung', 'Optional GitHub: Connected')
                    : L('Mode Proyek Lokal Siap', 'Local Project Ready')}
                </span>
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {L('Integrasi GitHub & Keamanan Akun', 'GitHub Integration & Account Security')}
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl">
              {L(
                'Hubungkan GitHub secara opsional untuk mengimpor repository, dan kelola infrastruktur webhook serta signaling WebRTC kolaborasi tim.',
                'Optionally connect GitHub to import repositories, and inspect webhook and WebRTC signaling infrastructure powering team collaboration.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateSection('repos')}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <FolderGit2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span>{L(`Repo GitHub (${repos.length})`, `GitHub Repos (${repos.length})`)}</span>
            </button>
          </div>
        </div>

        {/* 3-Column Security & Stack Telemetry Strip */}
        <div className="relative z-10 mt-6 pt-5 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="p-3.5 rounded-xl bg-zinc-950/85 border border-white/8 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
              {L('Cipher Enkripsi', 'Encryption Cipher')}
            </div>
            <div className="text-sm font-bold font-mono text-emerald-300">AES-256-GCM</div>
            <div className="text-[11px] text-zinc-500">96-bit IV + GCM AuthTag</div>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-950/85 border border-white/8 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
              {L('Jejak GitHub (Opsional)', 'GitHub Footprint (Optional)')}
            </div>
            <div className="text-sm font-bold font-mono text-white tabular-nums">
              {L(
                `${repos.length} Repo · ${linkedRepoWorkspaces} Terhubung`,
                `${repos.length} Repos · ${linkedRepoWorkspaces} Linked`,
              )}
            </div>
            <div className="text-[11px] text-zinc-500">
              {currentUser.githubConnected
                ? L('Token OAuth aktif', 'OAuth token active')
                : L('Opsional — Sinkronisasi Lokal aktif', 'Optional — Local Sync active')}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-950/85 border border-white/8 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
              {L('Mesin Persistensi', 'Persistence Engine')}
            </div>
            <div className="text-sm font-bold font-mono text-indigo-300 uppercase">
              {capabilities?.mode || 'local'}
            </div>
            <div className="text-[11px] text-zinc-500">
              {L(
                `${capabilities?.iceServers.length || 1} server ICE WebRTC`,
                `${capabilities?.iceServers.length || 1} WebRTC ICE server(s)`,
              )}
            </div>
          </div>
        </div>
      </div>

      {/* GitHub OAuth & Repository Access */}
      <div className="cp-panel rounded-2xl p-6 space-y-5 overflow-hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-white/12 flex items-center justify-center shrink-0">
              <GitHubIcon className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-white">
                  {L('Penyedia GitHub OAuth', 'GitHub OAuth Provider')}
                </h2>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                  {L('Opsional', 'Optional')}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                {L(
                  'Dipakai hanya jika tim ingin mengimpor repository GitHub atau menghubungkan webhook PR. Folder lokal tetap berjalan via Sinkronisasi Proyek.',
                  'Only needed if your team wants to import GitHub repositories or connect PR webhooks. Local folders work seamlessly via Project Sync.',
                )}
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${
              currentUser.githubConnected
                ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                : 'bg-zinc-800 border border-white/10 text-zinc-400'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                currentUser.githubConnected ? 'bg-emerald-400' : 'bg-zinc-500'
              }`}
            />
            <span>
              {currentUser.githubConnected
                ? L('Terhubung', 'Connected')
                : L('Tidak Terhubung', 'Not Connected')}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Connected Identity Profile Box */}
          <div className="lg:col-span-5 space-y-4">
            <div className="p-4 rounded-xl bg-zinc-950/90 border border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.username}
                  className="w-11 h-11 rounded-full ring-2 ring-white/15 bg-zinc-800 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {currentUser.displayName}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-zinc-400">
                    <span className="text-cyan-300">@{currentUser.username}</span>
                    {currentUser.email && (
                      <>
                        <span className="text-zinc-600">•</span>
                        <span className="truncate">{currentUser.email}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  copyValue(
                    'gh-handle',
                    `@${currentUser.username}`,
                    L('Handle akun', 'Account handle'),
                  )
                }
                className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-400 hover:text-white transition cursor-pointer shrink-0"
                title={L('Salin handle akun', 'Copy account handle')}
              >
                {copiedKey === 'gh-handle' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2.5">
              {capabilities?.githubOAuthConfigured ? (
                <a
                  href="/api/auth/github?intent=connect"
                  className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/12 text-xs font-semibold text-zinc-100 transition whitespace-nowrap"
                >
                  <GitHubIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {currentUser.githubConnected
                      ? L('Hubungkan Ulang GitHub OAuth', 'Reconnect GitHub OAuth')
                      : L('Hubungkan GitHub OAuth', 'Connect GitHub OAuth')}
                  </span>
                </a>
              ) : (
                <span className="text-[11px] font-mono text-zinc-500">
                  {L(
                    'Kredensial klien OAuth dikelola melalui .env',
                    'OAuth client credentials managed via .env',
                  )}
                </span>
              )}

              <button
                type="button"
                onClick={() => onNavigateSection('repos')}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-indigo-200 cursor-pointer whitespace-nowrap"
              >
                <span>{L('Lihat Repository', 'Browse Repositories')}</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          </div>

          {/* Granted OAuth Scopes */}
          <div className="lg:col-span-7 space-y-2">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
              {L('Cakupan OAuth Terotorisasi', 'Authorized OAuth Scopes')}
            </div>
            <div className="space-y-2">
              {GITHUB_SCOPES.map((item) => (
                <div
                  key={item.scope}
                  className="px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/[0.07] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                        {item.scope}
                      </code>
                      <span className="text-xs font-medium text-zinc-200 truncate">
                        {L(item.labelId, item.labelEn)}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
                      {L(item.descId, item.descEn)}
                    </div>
                  </div>
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      currentUser.githubConnected ? 'text-emerald-400' : 'text-zinc-700'
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Infrastructure & Runtime Security Details */}
      <div className="cp-panel rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-indigo-400" />
              <span>
                {L(
                  'Keamanan Runtime & Infrastruktur Kolaborasi',
                  'Runtime Security & Collaboration Infrastructure',
                )}
              </span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {L(
                'Endpoint sisi server aktif dan transport signaling yang mendukung hub CodePulse Anda.',
                'Active server-side endpoints and signaling transports backing your CodePulse hub.',
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-zinc-950/90 border border-white/8 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Webhook className="w-3.5 h-3.5 text-cyan-400" />
                <span>{L('Endpoint Webhook', 'Webhook Endpoint')}</span>
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/12 text-cyan-300">
                HMAC-SHA256
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/8 text-[11px] font-mono text-zinc-300 truncate">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => copyValue('hook-url', webhookUrl, L('URL Webhook', 'Webhook URL'))}
                className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer shrink-0"
                title={L('Salin URL webhook', 'Copy webhook URL')}
              >
                {copiedKey === 'hook-url' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              {L(
                'Setiap payload push/PR GitHub divalidasi terhadap tanda tangan raw body sebelum disinkronkan.',
                'Every GitHub push/PR payload is validated against raw body signatures before syncing.',
              )}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-zinc-950/90 border border-white/8 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>{L('Vault Tanpa Eksposur', 'Zero-Exposure Vault')}</span>
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300">
                {L('KHUSUS SERVER', 'SERVER-ONLY')}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {locale === 'id' ? (
                <>
                  Token OAuth &amp; secret webhook dienkripsi dengan AES-256-GCM sebelum disimpan ke{' '}
                  <strong className="text-zinc-200 uppercase">{capabilities?.mode || 'local'}</strong>{' '}
                  dan tidak pernah dikirim ke respons API publik.
                </>
              ) : (
                <>
                  OAuth &amp; webhook secrets are encrypted via AES-256-GCM before persisting to{' '}
                  <strong className="text-zinc-200 uppercase">{capabilities?.mode || 'local'}</strong>{' '}
                  and are never exposed in public API responses.
                </>
              )}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-zinc-950/90 border border-white/8 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-indigo-400" />
                <span>{L('Signaling WebRTC', 'WebRTC Signaling')}</span>
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                P2P 60 FPS
              </span>
            </div>
            <div className="space-y-1 text-[11px] font-mono text-zinc-400 max-h-16 overflow-y-auto">
              {(capabilities?.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }]).map(
                (srv, idx) => (
                  <div key={idx} className="truncate">
                    {Array.isArray(srv.urls) ? srv.urls.join(', ') : srv.urls}
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
