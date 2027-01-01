// Reads drawn covers and spines in a real browser, through the bundle of a companion.
// The server sends the `.gz` files, as Home Assistant does.
//
// Use: npm run e2e. CHROMIUM gives the path of a browser that is already there.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

import { chromium } from 'playwright';

const ROOT = 'dist/e2e';
const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  if (path === '/') {
    response.writeHead(200, { 'content-type': 'text/html' });
    return response.end('<script type="module" src="/files/app.js"></script>');
  }
  const file = join(ROOT, path.replace('/files/', ''));
  const zipped = existsSync(`${file}.gz`);
  if (!existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    ...(zipped && { 'content-encoding': 'gzip' }),
  });
  return response.end(readFileSync(zipped ? `${file}.gz` : file));
});
await new Promise((done) => server.listen(0, done));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => 'readDrawn' in window);
  for (const [title, turn] of [['BLADE RUNNER', 0], ['THE MATRIX', 90], ['GLADIATOR', -90]]) {
    const got = await page.evaluate(([t, a]) => window.readDrawn(t, a), [title, turn]);
    console.log(title, turn, got.titles.slice(0, 2), `${Math.round(got.ms)} ms`);
    assert.equal(got.titles[0]?.toUpperCase(), title);
    assert.ok(got.lines.every((line) => line.turn === turn));
  }
  // An error of the server is a message, and the next try works.
  await page.route('**/*.onnx', (route) => route.fulfill({ status: 503 }), { times: 1 });
  const failed = await page.evaluate(() => window.readDrawn('HEAT', 0).catch((err) => err.message));
  assert.match(failed, /503/);
  assert.equal((await page.evaluate(() => window.readDrawn('HEAT', 0))).titles[0], 'HEAT');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
