// The Rollup plugin that puts the files of the text reader in the bundle.
//
// `assets.json` names each file with its SHA-256. The plugin takes the WebAssembly file
// from node_modules and downloads the 2 models 1 time. A file with a different hash
// stops the build, so a release never has a file that nobody tested.
//
// The module `scan-kit-files` gives the addresses. Each file name has a hash, because a
// browser keeps these files for a long time. Each large file also gets a `.gz` copy,
// which Home Assistant sends when it is there.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE = 'scan-kit-files';
const LANG = '\0scan-kit-lang-';
const TRIES = 4;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Stop the build if the data is not the file that `assets.json` names. */
export function check(name, data, want) {
  const got = sha256(data);
  if (got !== want) throw new Error(`${name} has the SHA-256 ${got}, not ${want}`);
  return data;
}

async function download(url, pause = 2000) {
  for (let i = 1; ; i++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (err) {
      if (i === TRIES) throw err;
      await wait(pause * 2 ** (i - 1));
    }
  }
}

/** The data of 1 asset. A damaged file in the cache is downloaded again. */
export async function load(asset, cacheDir, pause) {
  if (asset.file) return readFileSync(join(HERE, asset.file));
  if (asset.package) {
    // The package does not export this file, so find it next to the entry that it has.
    const entry = createRequire(import.meta.url).resolve('onnxruntime-web/wasm');
    return readFileSync(join(dirname(entry), asset.name));
  }
  const file = join(cacheDir, `${asset.sha256}-${asset.name}`);
  try {
    return check(asset.name, readFileSync(file), asset.sha256);
  } catch {
    const data = check(asset.name, await download(asset.url, pause), asset.sha256);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, data);
    return data;
  }
}

export function scanKitFiles({ cacheDir = 'node_modules/.cache/scan-kit' } = {}) {
  return {
    name: MODULE,
    // The texts of the screens are JSON. They get a name with no ".json", so a companion can
    // have a JSON plugin or none.
    resolveId: {
      order: 'pre',
      handler(id, importer) {
        if (id === MODULE) return `\0${MODULE}`;
        const lang = /[\\/]screen[\\/]text\.ts$/.test(importer ?? '') && /^\.\/lang\/([\w-]+)\.json$/.exec(id);
        return lang ? `${LANG}${lang[1]}` : null;
      },
    },
    async load(id) {
      if (id.startsWith(LANG)) return `export default ${readFileSync(join(HERE, 'screen', 'lang', `${id.slice(LANG.length)}.json`), 'utf8')}`;
      if (id !== `\0${MODULE}`) return null;
      const assets = JSON.parse(readFileSync(join(HERE, 'assets.json'), 'utf8'));
      const urls = [];
      for (const [key, asset] of Object.entries(assets)) {
        const source = check(asset.name, await load(asset, cacheDir), asset.sha256);
        urls.push([key, this.emitFile({ type: 'asset', name: asset.name, source })]);
      }
      const worker = this.emitFile({ type: 'chunk', id: join(HERE, 'ocr-worker.ts'), name: 'ocr-worker' });
      const files = urls.map(([key, ref]) => `${key}: import.meta.ROLLUP_FILE_URL_${ref}`).join(', ');
      return `export const workerUrl = import.meta.ROLLUP_FILE_URL_${worker};\nexport const files = { ${files} };`;
    },
    generateBundle(_options, bundle) {
      for (const [fileName, file] of Object.entries(bundle)) {
        if (file.type !== 'asset' || !/\.(wasm|onnx|json)$/.test(fileName)) continue;
        this.emitFile({ type: 'asset', fileName: `${fileName}.gz`, source: gzipSync(file.source, { level: 9 }) });
      }
    },
  };
}
