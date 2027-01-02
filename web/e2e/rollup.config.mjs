// A small companion: the same plugins as a real one.

import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';

import { scanKitFiles } from '../src/rollup-plugin.mjs';

export default {
  input: 'web/e2e/app.ts',
  output: { dir: 'dist/e2e', format: 'es', chunkFileNames: 'chunks/[name]-[hash].js' },
  plugins: [json(), scanKitFiles(), nodeResolve({ browser: true }), typescript({ tsconfig: 'web/e2e/tsconfig.json', noEmit: false, outDir: 'dist/e2e' })],
};
