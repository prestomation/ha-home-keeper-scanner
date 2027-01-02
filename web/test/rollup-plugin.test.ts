// @vitest-environment node
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import assets from '../src/assets.json';
// @ts-expect-error A build script with no types.
import { check, load } from '../src/rollup-plugin.mjs';

it('stops the build for a file with a different hash', () => {
  const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  expect(check('a.onnx', 'abc', abc)).toBe('abc');
  expect(() => check('a.onnx', 'abd', abc)).toThrow('a.onnx has the SHA-256');
});

describe('load', () => {
  const asset = { name: 'a.onnx', url: 'https://example.org/a.onnx', sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' };
  const answer = (body: string, status = 200) => async () => new Response(body, { status });
  let cache: string;
  beforeEach(() => (cache = mkdtempSync(join(tmpdir(), 'scan-'))));
  afterEach(() => vi.unstubAllGlobals());

  it('downloads a file 1 time', async () => {
    const fetch = vi.fn(answer('abc'));
    vi.stubGlobal('fetch', fetch);
    for (let i = 0; i < 2; i++) expect(String(await load(asset, cache))).toBe('abc');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('downloads a damaged file in the cache again', async () => {
    vi.stubGlobal('fetch', vi.fn(answer('abc')));
    writeFileSync(join(cache, `${asset.sha256}-a.onnx`), 'damaged');
    expect(String(await load(asset, cache))).toBe('abc');
  });
  it('never keeps a download with a different hash', async () => {
    vi.stubGlobal('fetch', vi.fn(answer('other')));
    await expect(load(asset, cache)).rejects.toThrow('not ba7816');
    expect(readdirSync(cache)).toEqual([]);
  });
  it('tries again after an error of the server, and then stops the build', async () => {
    const fetch = vi.fn().mockImplementationOnce(answer('', 503)).mockImplementation(answer('abc'));
    vi.stubGlobal('fetch', fetch);
    expect(String(await load(asset, cache, 1))).toBe('abc');
    vi.stubGlobal('fetch', vi.fn(answer('', 503)));
    await expect(load({ ...asset, sha256: 'x' }, cache, 1)).rejects.toThrow('503');
  });
  it('has a hash for each file, also for the list of characters', async () => {
    for (const item of Object.values(assets)) expect(item.sha256).toMatch(/^[0-9a-f]{64}$/);
    check('chars', await load(assets.chars, cache), assets.chars.sha256);
  });
});
