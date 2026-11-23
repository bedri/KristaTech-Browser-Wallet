import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { build as viteBuild } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  // 1) Bundle extension HTML pages (popup, sidepanel, approval) + static assets from public/
  await viteBuild({ configFile: path.resolve(rootDir, 'vite.config.ts') });

  // Optionally inject localhost/127.0.0.1 origins ONLY for explicit local dev builds
  if (process.env.KRISTA_DEV_LOCALHOST === '1') {
    const manifestPath = path.resolve(rootDir, 'dist/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const devHosts = ['http://127.0.0.1/*', 'http://localhost/*'];
    manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), ...devHosts])];
    for (const cs of manifest.content_scripts || []) {
      cs.matches = [...new Set([...(cs.matches || []), ...devHosts])];
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log('[Build] Enabled localhost dev origins in dist/manifest.json (KRISTA_DEV_LOCALHOST=1)');
  }

  // 2) Bundle background MV3 Service Worker as a single self-contained ESM module
  await esbuild.build({
    entryPoints: [path.resolve(rootDir, 'src/background/service-worker.ts')],
    outfile: path.resolve(rootDir, 'dist/background/service-worker.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    sourcemap: false
  });

  // 3) Bundle content scripts as self-contained IIFE scripts (no external imports allowed)
  await Promise.all([
    esbuild.build({
      entryPoints: [path.resolve(rootDir, 'src/content/bridge.ts')],
      outfile: path.resolve(rootDir, 'dist/content/bridge.js'),
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      sourcemap: false
    }),
    esbuild.build({
      entryPoints: [path.resolve(rootDir, 'src/content/inpage.ts')],
      outfile: path.resolve(rootDir, 'dist/content/inpage.js'),
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      sourcemap: false
    })
  ]);

  console.log('[Build] KRISTA Browser Wallet MV3 bundle generated cleanly in dist/');
}

main().catch((err) => {
  console.error('[Build] Failed:', err);
  process.exit(1);
});
