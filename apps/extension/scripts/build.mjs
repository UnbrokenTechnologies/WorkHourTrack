import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const distDir = resolve('dist');
mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: ['src/background.ts', 'src/popup.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120', 'edge120'],
  outdir: distDir,
});

cpSync('public/manifest.json', resolve(distDir, 'manifest.json'));
cpSync('public/popup.html', resolve(distDir, 'popup.html'));
console.log('Extension built to', distDir);
