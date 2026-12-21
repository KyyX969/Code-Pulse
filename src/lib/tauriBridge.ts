import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type {
  FileManifestEntry,
  SyncFilePayload,
  ZeroGitDiffSummary,
} from '../../shared/types.ts';

export interface ApplySnapshotResult {
  written: number;
  deleted: number;
}

export interface BuiltSnapshotResult {
  zip_base64: string;
  archive_size_bytes: number;
  file_count: number;
  output_dir: string;
  command_ran: string;
  logs: string[];
}

export interface PreviewServerInfo {
  preview_id: string;
  url: string;
  port: number;
  files_served: number;
}

export interface DesktopRuntimeInfo {
  platform: string;
  arch: string;
  app_version: string;
  tray_enabled: boolean;
  cache_dir: string;
}

export interface OtaStatusInfo {
  source: string;
  nativeVersion: string;
  activeHash: string;
  builtAt: string;
  fileCount: number;
  otaDir: string;
}

export interface OtaCheckResult {
  status: 'updated' | 'up_to_date' | 'native_update_required' | 'busy' | string;
  source: string;
  activeHash: string;
  latestHash: string;
  builtAt: string;
  filesDownloaded: number;
  totalBytes: number;
  message: string;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}

export async function pickLocalProjectFolder(title?: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new Error('Folder picker native hanya tersedia di aplikasi CodePulse Desktop.');
  }
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: title || 'Pilih Folder Proyek Lokal',
  });
  if (typeof selected === 'string') return selected;
  if (Array.isArray(selected) && typeof selected[0] === 'string') return selected[0];
  return null;
}

export async function scanProjectFiles(path: string): Promise<FileManifestEntry[]> {
  return invoke<FileManifestEntry[]>('scan_project_files', { path });
}

export async function computeProjectDiff(
  local: FileManifestEntry[],
  remote: FileManifestEntry[],
): Promise<ZeroGitDiffSummary> {
  return invoke<ZeroGitDiffSummary>('compute_project_diff', { local, remote });
}

export async function readLocalFilesContent(
  rootPath: string,
  relativePaths: string[],
): Promise<SyncFilePayload[]> {
  return invoke<SyncFilePayload[]>('read_local_files_content_cmd', {
    rootPath,
    relativePaths,
  });
}

export async function computeLineDiff(
  oldText: string,
  newText: string,
  filePath: string,
): Promise<string> {
  return invoke<string>('compute_line_diff', { oldText, newText, filePath });
}

export async function applyRemoteSnapshot(
  rootPath: string,
  files: SyncFilePayload[],
  deletedPaths: string[],
): Promise<ApplySnapshotResult> {
  return invoke<ApplySnapshotResult>('apply_remote_snapshot_cmd', {
    rootPath,
    files,
    deletedPaths,
  });
}

export async function buildTeamPreview(
  rootPath: string,
  buildCommand?: string,
  outputDir?: string,
): Promise<BuiltSnapshotResult> {
  return invoke<BuiltSnapshotResult>('build_team_preview', {
    rootPath,
    buildCommand: buildCommand?.trim() || null,
    outputDir: outputDir?.trim() || null,
  });
}

export async function startLocalPreview(
  previewId: string,
  zipBase64: string,
): Promise<PreviewServerInfo> {
  return invoke<PreviewServerInfo>('start_local_preview', {
    previewId,
    zipBase64,
  });
}

export async function stopLocalPreview(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>('stop_local_preview');
}

export async function sendNativeToast(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>('send_native_toast', { title, body });
}

export async function getDesktopInfo(): Promise<DesktopRuntimeInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<DesktopRuntimeInfo>('get_desktop_info');
}

export async function getOtaStatus(): Promise<OtaStatusInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<OtaStatusInfo>('get_ota_status');
}

export async function checkOtaUpdate(baseUrl?: string): Promise<OtaCheckResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<OtaCheckResult>('check_ota_update', {
    baseUrl: baseUrl?.trim() || null,
  });
}

export async function clearOtaCache(): Promise<OtaStatusInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<OtaStatusInfo>('clear_ota_cache_cmd');
}

export async function restartDesktopApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>('restart_desktop_app');
}

export async function quitDesktopApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>('quit_desktop_app');
}

export async function isWindowFullscreen(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWindow().isFullscreen();
}

export async function toggleWindowFullscreen(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const win = getCurrentWindow();
  const next = !(await win.isFullscreen());
  await win.setFullscreen(next);
  return next;
}

