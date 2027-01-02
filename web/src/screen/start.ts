// The text reader loads only when something must be read.

import type { TextReader } from './eye';

export type StartReader = () => Promise<TextReader>;

export const startReader: StartReader = async () => (await import('../start-ocr')).startOcr();
