// The test page for a real phone, in dist/demo.

import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';

import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';

import { scanKitFiles } from '../src/rollup-plugin.mjs';

const OUT = 'dist/demo';
const commit = process.env.COMMIT || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const version = `${readFileSync('VERSION', 'utf8').trim()} (${commit.slice(0, 7)})`;

const page = {
  name: 'demo-page',
  buildStart() {
    rmSync(OUT, { recursive: true, force: true });
    this.emitFile({ type: 'asset', fileName: 'index.html', source: readFileSync('web/demo/index.html') });
  },
  renderChunk: (code) => ({ code: code.replace(/\bVERSION\b/g, JSON.stringify(version)), map: null }),
};

export default {
  input: 'web/demo/app.ts',
  output: { dir: OUT, format: 'es', chunkFileNames: 'chunks/[name]-[hash].js' },
  plugins: [page, json(), scanKitFiles(), nodeResolve({ browser: true }), typescript({ tsconfig: 'web/demo/tsconfig.json', noEmit: false, outDir: OUT })],
};
