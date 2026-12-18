import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

interface OtaManifestFileEntry {
  path: string;
  sha256: string;
  sizeBytes: number;
}

function collectDistFiles(dir: string, rootDir: string, out: OtaManifestFileEntry[]) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(fullPath, rootDir, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name === 'desktop-manifest.json' || entry.name.endsWith('.map')) continue;
    const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
    const buf = fs.readFileSync(fullPath);
    const sha256 = createHash('sha256').update(buf).digest('hex');
    out.push({
      path: relPath,
      sha256,
      sizeBytes: buf.byteLength,
    });
  }
}

function codepulseOtaManifestPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'codepulse-ota-manifest',
    apply: 'build',
    configResolved(resolved) {
      outDir = resolved.build.outDir || 'dist';
    },
    closeBundle() {
      const distDir = path.resolve(process.cwd(), outDir);
      if (!fs.existsSync(distDir)) return;

      let nativeVersion = '0.1.0';
      try {
        const tauriConfPath = path.resolve(process.cwd(), 'src-tauri/tauri.conf.json');
        if (fs.existsSync(tauriConfPath)) {
          const parsed = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8')) as { version?: string };
          if (parsed.version) nativeVersion = parsed.version;
        }
      } catch {
        // fallback to 0.1.0
      }

      const files: OtaManifestFileEntry[] = [];
      collectDistFiles(distDir, distDir, files);
      files.sort((a, b) => a.path.localeCompare(b.path));

      const bundleHash = createHash('sha256')
        .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
        .digest('hex');
      const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);

      const manifest = {
        schemaVersion: 1,
        nativeVersion,
        bundleHash,
        builtAt: new Date().toISOString(),
        totalBytes,
        files,
      };

      fs.writeFileSync(
        path.join(distDir, 'desktop-manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
      );
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), codepulseOtaManifestPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:4000',
        ws: true,
      },
    },
  },
});
