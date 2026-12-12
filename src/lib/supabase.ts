import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

export function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const rawUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const url = rawUrl
    ?.trim()
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/$/, '');
  if (!url || !anonKey) return null;
  return { url, anonKey: anonKey.trim() };
}

export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const env = getSupabaseEnv();
  if (!env) return null;
  cachedClient = createClient(env.url, env.anonKey);
  return cachedClient;
}

