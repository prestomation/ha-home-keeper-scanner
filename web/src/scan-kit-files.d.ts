// The module that `rollup-plugin.mjs` makes at build time.
declare module 'scan-kit-files' {
  export const workerUrl: string;
  export const files: import('./ocr-messages').OcrFiles;
}
