// Does the test in a real browser with a drawn shelf, and proves that the page is offline.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

import { chromium } from 'playwright';

const ROOT = 'dist/demo';
// The page is not at the root of its host, as on GitHub Pages.
const BASE = '/ha-home-keeper-scanner/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const asked = [];
const server = createServer((request, response) => {
  asked.push(request.url);
  const file = join(ROOT, request.url.slice(BASE.length) || 'index.html');
  if (!request.url.startsWith(BASE) || !existsSync(file)) return response.writeHead(404).end();
  return response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((done) => server.listen(0, done));
const origin = `http://localhost:${server.address().port}`;

/** The camera shows 3 drawn spines. */
function fakeCamera() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1080 });
  const ctx = canvas.getContext('2d');
  const draw = () => {
    ctx.fillStyle = '#2f2118';
    ctx.fillRect(0, 0, 1080, 1080);
    [['SALT ROAD', '#8f4526'], ['KITE SEASON', '#44612a'], ['HARBOR LIGHTS', '#6a2f5f']].forEach(([title, color], i) => {
      const x = 290 + i * 170 + Math.sin(performance.now() / 400) * 3;
      ctx.fillStyle = color;
      ctx.fillRect(x, 90, 160, 910);
      ctx.save();
      ctx.translate(x + 80, 560);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = '#f5f1e6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 74px sans-serif';
      ctx.fillText(title, 0, 0);
      ctx.restore();
    });
    setTimeout(draw, 60);
  };
  draw();
  const stream = canvas.captureStream(15);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => stream.clone() } });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'], deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await context.addInitScript(fakeCamera);
  const page = await context.newPage();
  const shot = async (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, `demo-${name}.png`) });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (message) => /content security policy/i.test(message.text()) && errors.push(message.text()));
  await page.goto(`${origin}${BASE}`);
  await page.locator('#start:enabled').waitFor({ timeout: 60000 });
  let loaded = asked.length;
  await shot('start');

  await page.fill('#phone', 'Test phone');
  await page.click('#start');
  const row = page.locator('.hks-row');
  await row.first().waitFor({ timeout: 60000 });
  assert.match(await row.first().innerText(), /kite season/i);
  await shot('scan');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  // The phone stops the page during the test: the readings stay, and the report says it.
  await page.reload();
  await page.locator('#start:enabled').waitFor({ timeout: 60000 });
  await page.click('#see');
  assert.match(await page.inputValue('textarea'), /started again 0 time[\s\S]*again, 1 time\(s\) during the test[\s\S]*Picture: spine, automatic, "KITE SEASON"[\s\S]*Read: "KITE SEASON" \d+x[\s\S]*getUserMedia ok/i);
  await page.click('#again');
  loaded = asked.length;
  await page.click('#start');
  await row.first().waitFor({ timeout: 60000 });
  const answerStep = async (result) => {
    await page.waitForTimeout(550);
    await page.click(`[data-result=${result}]`);
  };
  // A double tap answers 1 step.
  await page.waitForTimeout(550);
  await page.dblclick('[data-result=good]');
  await page.getByText('Step 2 of 8').waitFor();
  for (let i = 0; i < 5; i++) await answerStep('good');
  await page.getByText('Reading with AI: Pretend AI').waitFor();
  // A tap just after an automatic picture of the same spine makes no second one.
  await page.waitForTimeout(2100);
  await page.click('[data-act=take]');
  await page.locator('.hks-row', { hasText: 'Reading' }).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('.hks-row', { hasText: /reading|waiting/i }).count(), 1);
  await shot('ai');
  await answerStep('bad');
  await answerStep('good');
  await page.fill('[data-note=queue]', 'It was <b>slow</b>');
  await page.click('#copy');
  await page.getByText('The report is copied.').waitFor();
  await shot('results');
  const report = await page.evaluate(() => navigator.clipboard.readText());
  console.log(report);
  assert.match(report, /Phone: Test phone/);
  assert.match(report, /7\. A slow AI: NOT GOOD\n {3}Note: It was <b>slow<\/b>/);
  assert.match(report, /readings, middle \d+ ms/);
  assert.match(report, /Picture: spine, automatic, "KITE SEASON"/i);
  assert.deepEqual(errors, [], 'the page breaks no rule of its policy');

  // The whole test asked the server for nothing, and the browser refuses each way out.
  assert.equal(asked.length, loaded, 'no network call after the load');
  const ways = await page.evaluate(async (url) => {
    const blocked = (start) => new Promise((done) => start(() => done('blocked'), () => done('sent')));
    const code = `fetch('${url}worker').then(() => postMessage('sent'), () => postMessage('blocked'))`;
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type: 'module' });
    return [
      await fetch(`${url}fetch`).then(() => 'sent', () => 'blocked'),
      await blocked((no, yes) => Object.assign(new Image(), { onerror: no, onload: yes, src: `${url}image` })),
      await import(`${url}script.js`).then(() => 'sent', () => 'blocked'),
      await new Promise((done) => (worker.onmessage = (event) => done(event.data))),
      typeof RTCPeerConnection === 'undefined' ? 'blocked' : 'open',
      navigator.sendBeacon(`${url}beacon`, 'x') && 'asked',
    ];
  }, `${origin}${BASE}`);
  await page.waitForTimeout(500);
  assert.deepEqual(ways.slice(0, 5), Array(5).fill('blocked'));
  assert.equal(asked.length, loaded, 'the server got nothing');

  // A reader that does not start: the report says why.
  const broken = await context.newPage();
  await broken.addInitScript(() => {
    window.Worker = class {
      constructor() {
        throw new TypeError('no worker here');
      }
    };
  });
  broken.on('dialog', (dialog) => dialog.accept());
  await broken.goto(`${origin}${BASE}`);
  await broken.click('#start:enabled');
  await broken.getByRole('button', { name: 'Start it again' }).or(broken.locator('[data-act=start-reader]')).first().waitFor();
  await broken.click('[data-act=leave]');
  const why = await broken.inputValue('textarea');
  assert.match(why, /Problem: text reader, start, step 1: TypeError: no worker here/);
  assert.match(why, /1\. 1 spine on a full shelf: NOT DONE/, 'the test starts again');
  await broken.close();

  // A reader that gives no answer, as after a phone stopped it for its memory.
  const silent = await context.newPage();
  await silent.addInitScript(() => {
    const ask = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...more) {
      if (message.kind !== 'read') ask.call(this, message, ...more);
    };
  });
  await silent.goto(`${origin}${BASE}`);
  await silent.click('#start:enabled');
  await silent.waitForFunction(() => /gave no answer/.test(localStorage.getItem('scanner-test')), null, { timeout: 60000 });
  await silent.click('[data-act=leave]');
  const quiet = await silent.inputValue('textarea');
  assert.match(quiet, /started again 1 time[\s\S]*Problem: text reader, read, step 1: it gave no answer/);
  assert.doesNotMatch(quiet, /scan is closed/);
  console.log('passed');
} finally {
  await browser.close();
  server.close();
}
