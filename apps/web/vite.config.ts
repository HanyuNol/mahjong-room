import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function pwaPrecachePlugin(): Plugin {
  return {
    name: 'mahjong-pwa-precache',
    apply: 'build',
    closeBundle() {
      const outDir = resolve(fileURLToPath(new URL('./dist', import.meta.url)));
      const assetsDir = resolve(outDir, 'assets');
      let assets: string[] = [];
      try {
        assets = readdirSync(assetsDir)
          .filter((name) => /^index-.*\.(js|css)$/.test(name) || /^bot\.worker-.*\.js$/.test(name))
          .map((name) => `/assets/${name}`);
      } catch {
        assets = [];
      }
      const swPath = resolve(outDir, 'sw.js');
      try {
        const source = readFileSync(swPath, 'utf8');
        const placeholder = 'const PRECACHE_BUILD_ASSETS = [];';
        if (source.includes(placeholder)) {
          writeFileSync(
            swPath,
            source.replace(placeholder, `const PRECACHE_BUILD_ASSETS = ${JSON.stringify(assets)};`),
          );
        }
      } catch {
        // 没有 sw.js 时保持构建结果不变
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pwaPrecachePlugin()],
});
