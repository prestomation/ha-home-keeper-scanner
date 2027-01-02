import { defineConfig } from 'vitest/config';

/** The build of a companion makes this module, so the tests get one with no files. */
const files = {
  name: 'scan-kit-files',
  resolveId: (id) => (id === 'scan-kit-files' ? 'virtual:files' : null),
  load: (id) => (id === 'virtual:files' ? "export const files = {}; export const workerUrl = 'worker.js';" : null),
};

export default defineConfig({ plugins: [files], test: { environment: 'jsdom', include: ['web/test/**/*.test.ts'] } });
