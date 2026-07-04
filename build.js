/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { execSync } from 'child_process';
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

try {
  console.log('[Build Runner]: Compiling React Frontend via Vite...');
  execSync('npx vite build', { stdio: 'inherit' });

  const distDir = path.resolve(__dirname, 'dist');
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }

  console.log('[Build Runner]: Bundling Express Backend to CJS via Esbuild...');
  await esbuild.build({
    entryPoints: ['server.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    sourcemap: true,
    outfile: 'dist/server.cjs',
    external: ['better-sqlite3', 'express', '@hiveio/dhive', '@supabase/supabase-js', 'axios', '@google/genai', 'dotenv', 'multer'],
  });

  console.log('[Build Runner]: Bundling Electron main process to CJS via Esbuild...');
  await esbuild.build({
    entryPoints: ['src/electron/main.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    sourcemap: true,
    outfile: 'dist/main.cjs',
    external: ['electron', 'axios', 'child_process', 'path', 'fs'],
  });

  console.log('[Build Runner]: Copying splash screen assets to dist/');
  fs.copyFileSync(
    path.resolve(__dirname, 'src/electron/splash.html'),
    path.resolve(__dirname, 'dist/splash.html')
  );

  console.log('[Build Runner]: Enterprise application bundle generated successfully.');
} catch (error) {
  console.error('[Build Runner]: Build compilation failed:', error);
  process.exit(1);
}