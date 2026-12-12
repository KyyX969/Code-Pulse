-- Additive migration for CodePulse Desktop (Zero-Git Snapshots & Team Previews)
-- Safe to execute on existing CodePulse Supabase databases.

CREATE TABLE IF NOT EXISTS public.zero_git_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  message TEXT NOT NULL DEFAULT '',
  task_code TEXT,
  manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  changed_count INTEGER NOT NULL DEFAULT 0,
  total_size_bytes BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.team_previews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  label TEXT NOT NULL DEFAULT '',
  command_ran TEXT NOT NULL DEFAULT 'npm run build',
  output_dir TEXT NOT NULL DEFAULT 'dist',
  file_count INTEGER NOT NULL DEFAULT 0,
  archive_size_bytes BIGINT NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zero_git_snapshots_workspace ON public.zero_git_snapshots (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_previews_workspace ON public.team_previews (workspace_id, created_at DESC);

ALTER TABLE public.zero_git_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_previews ENABLE ROW LEVEL SECURITY;

