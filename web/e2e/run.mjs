// Reads drawn covers and spines in a real browser, through the bundle of a companion.
// The server sends the `.gz` files, as Home Assistant does.
//
// Use: npm run e2e. CHROMIUM gives the path of a browser that is already there.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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
  // The whole screen with a drawn shelf as the camera.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.openDemo('ai'));
  const row = page.locator('.hks-row');
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await row.first().waitFor({ timeout: 60000 });
  assert.match(await page.locator('.hks-chip').innerText(), /kite season/i);
  const [[title, width, height]] = await page.evaluate(() => window.demo.sizes);
  console.log('cut to 1 spine:', title, width, height);
  assert.ok(height > 3 * width, 'the AI gets 1 spine and not the shelf');
  await page.click('[data-act=undo]');
  await page.waitForTimeout(3000);
  assert.equal(await row.count(), 0, 'the same spine is not taken 2 times in a row');
  const box = await page.locator('.hks-spines').boundingBox();
  await page.mouse.click(box.x + box.width * 0.17, box.y + box.height / 2);
  await row.first().waitFor({ timeout: 60000 });
  const titles = await page.evaluate(() => window.demo.commands.filter((c) => c.do === 'add').map((c) => c.titles[0]));
  assert.deepEqual(titles.map((t) => t.toUpperCase()), ['KITE SEASON', 'NIGHT FERRY']);
  await page.evaluate(() => window.examples());
  assert.equal(await wide(), 0);
  // The end of a picture gives the focus back to the button, and the page does not move.
  // A tap just after an automatic picture of the same spine makes no second one.
  await page.waitForTimeout(2100);
  await page.focus('[data-act=take]');
  await page.evaluate(() => document.activeElement.click());
  await page.evaluate(() => scrollTo(0, 800));
  const before = await page.evaluate(() => scrollY);
  const taken = () => window.demo.commands.filter((c) => c.do === 'add').length === 3;
  await page.waitForFunction(taken, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  assert.ok(before > 300 && await page.evaluate(() => scrollY) >= before, 'the page does not jump');
  await page.evaluate(() => window.examples());
  const label = page.getByText('Reading with AI: Gemma at home');
  await row.last().scrollIntoViewIfNeeded();
  const inView = (await label.boundingBox()).y;
  assert.ok(inView >= 0 && inView < 100, `the name of the reader is in view (${inView})`);
  await page.click('[data-act=summary]');
  assert.equal(await wide(), 0);
  assert.ok(await label.isVisible());
  await page.evaluate(() => window.demo.screen.close());
  // No button is cut off in any language, also on a small phone.
  await page.setViewportSize({ width: 360, height: 740 });
  for (const language of readdirSync('web/src/screen/lang').map((f) => f.replace('.json', ''))) {
    await page.evaluate((l) => window.openDemo('ai', l), language);
    await page.evaluate(() => window.examples());
    const look = (step) => page.evaluate((s) => [...document.querySelectorAll('.hks button, .hks-seg, .hks-tag')].flatMap((e) => {
      const { left, right } = e.getBoundingClientRect();
      const box = e.closest('.hks-seg')?.getBoundingClientRect() ?? { left: 0, right: innerWidth };
      const bad = right > box.right + 1 || left < box.left - 1 || e.scrollWidth > e.clientWidth + 1;
      return bad && !e.closest('.hks-spines') ? [`${s}: ${e.textContent}`] : [];
    }), `${language} ${step}`);
    assert.deepEqual(await look('camera'), []);
    await page.click('[data-act=summary]');
    assert.deepEqual(await look('summary'), []);
    await page.evaluate(() => window.demo.screen.close());
    for (const view of ['compare', 'settings']) {
      await page.evaluate(([v, l]) => window[v](l), [view, language]);
      assert.deepEqual(await look(view), []);
    }
  }
  assert.deepEqual(errors, []);
  console.log('passed');
} finally {
  await browser.close();
  server.close();
}
