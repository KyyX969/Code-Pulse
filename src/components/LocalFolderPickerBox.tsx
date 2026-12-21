import { useRef, useState } from 'react';
import { FolderOpen, FolderSync, Loader2, Trash2, UploadCloud } from 'lucide-react';
import type { FileManifestEntry } from '../../shared/types.ts';
import { useLanguage } from '../lib/i18nContext.ts';
import {
  extractFolderBasename,
  formatBytesShort,
  scanBrowserFileList,
} from '../lib/localFolderUpload.ts';
import {
  isTauriRuntime,
  pickLocalProjectFolder,
  scanProjectFiles,
} from '../lib/tauriBridge.ts';

export interface SelectedLocalFolder {
  folderPath: string;
  displayName: string;
  manifest: FileManifestEntry[];
  browserFileMap: Map<string, File>;
  totalBytes: number;
}

export function LocalFolderPickerBox({
  value,
  onChange,
  onError,
  disabled = false,
}: {
  value: SelectedLocalFolder | null;
  onChange: (next: SelectedLocalFolder | null) => void;
  onError: (msg: string) => void;
  disabled?: boolean;
}) {
  const { L } = useLanguage();
  const isDesktop = isTauriRuntime();
  const [scanning, setScanning] = useState(false);
  const browserInputRef = useRef<HTMLInputElement | null>(null);

  async function handlePickNativeFolder() {
    if (disabled || scanning) return;
    setScanning(true);
    try {
      const picked = await pickLocalProjectFolder(
        L('Pilih Folder Proyek Lokal untuk Diunggah', 'Select Local Project Folder to Upload'),
      );
      if (!picked) return;
      const manifest = await scanProjectFiles(picked);
      if (manifest.length === 0) {
        onError(
          L(
            'Folder yang dipilih kosong atau tidak memiliki berkas proyek yang dapat disinkronkan.',
            'Selected folder is empty or contains no syncable project files.',
          ),
        );
        return;
      }
      const totalBytes = manifest.reduce((acc, f) => acc + (f.size || 0), 0);
      onChange({
        folderPath: picked,
        displayName: extractFolderBasename(picked) || picked,
        manifest,
        browserFileMap: new Map(),
        totalBytes,
      });
    } catch (err) {
      onError(
        err instanceof Error
          ? err.message
          : L('Gagal memindai folder proyek lokal.', 'Failed to scan local project folder.'),
      );
    } finally {
      setScanning(false);
    }
  }

  async function handleBrowserDirectoryChange(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || disabled || scanning) return;
    setScanning(true);
    try {
      const res = await scanBrowserFileList(fileList);
      if (res.manifest.length === 0) {
        onError(
          L(
            'Folder yang dipilih kosong atau semua berkas melebihi batas ukuran.',
            'Selected folder is empty or all files exceed size limits.',
          ),
        );
        return;
      }
      const totalBytes = res.manifest.reduce((acc, f) => acc + (f.size || 0), 0);
      onChange({
        folderPath: res.folderLabel,
        displayName: res.rootName,
        manifest: res.manifest,
        browserFileMap: res.fileMap,
        totalBytes,
      });
    } catch (err) {
      onError(
        err instanceof Error
          ? err.message
          : L('Gagal membaca folder proyek lokal.', 'Failed to read local project folder.'),
      );
    } finally {
      setScanning(false);
    }
  }

  function triggerPick() {
    if (isDesktop) {
      void handlePickNativeFolder();
    } else {
      browserInputRef.current?.click();
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-medium text-zinc-300">
          {L('Upload Folder Proyek Lokal (Zero-Git)', 'Upload Local Project Folder (Zero-Git)')}
        </label>
        <span className="text-[10px] font-mono text-zinc-500">
          {L('Opsional • Tanpa GitHub', 'Optional • No GitHub needed')}
        </span>
      </div>

      <input
        ref={(el) => {
          browserInputRef.current = el;
          if (el) {
            el.setAttribute('webkitdirectory', '');
            el.setAttribute('directory', '');
          }
        }}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleBrowserDirectoryChange(e.target.files);
          e.target.value = '';
        }}
      />

      {!value ? (
        <button
          type="button"
          disabled={disabled || scanning}
          onClick={triggerPick}
          className="w-full p-3.5 rounded-xl border border-dashed border-emerald-500/35 bg-emerald-500/[0.05] hover:bg-emerald-500/[0.1] hover:border-emerald-400/55 transition text-left flex items-center gap-3 cursor-pointer disabled:opacity-50"
        >
          <span className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 flex items-center justify-center shrink-0">
            {scanning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UploadCloud className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-emerald-200">
              {scanning
                ? L('Memindai folder & SHA-256...', 'Scanning folder & SHA-256...')
                : L('Pilih Folder Proyek dari Komputer', 'Pick Local Project Folder')}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              {L(
                'Mengabaikan node_modules/.git/dist otomatis & mengunggah snapshot v1 ke tim.',
                'Auto-ignores node_modules/.git/dist and uploads initial v1 snapshot for your team.',
              )}
            </div>
          </div>
        </button>
      ) : (
        <div className="p-3 rounded-xl border border-emerald-500/35 bg-emerald-500/[0.07] space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <FolderSync className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">{value.displayName}</div>
                <div className="text-[11px] font-mono text-zinc-400 truncate">
                  {value.folderPath}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={disabled || scanning}
                onClick={triggerPick}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 hover:text-white transition cursor-pointer"
                title={L('Ganti Folder', 'Change Folder')}
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={disabled || scanning}
                onClick={() => onChange(null)}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-rose-500/20 border border-white/10 hover:border-rose-500/35 text-zinc-400 hover:text-rose-200 transition cursor-pointer"
                title={L('Hapus pilihan folder', 'Clear folder')}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-emerald-300 pt-1 border-t border-emerald-500/15">
            <span>
              {value.manifest.length} {L('berkas siap upload', 'files ready')}
            </span>
            <span>{formatBytesShort(value.totalBytes)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

