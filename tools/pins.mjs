#!/usr/bin/env node
// Warns when a fixed version needs a look. `pins.json` says why each version is fixed.
//
// It fails if nobody looked at a pin for 1 year, or if the iPhone app dropped the last
// iOS version that needs the pin. A weekly job runs it, and not the checks of a PR.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const APP = 'https://itunes.apple.com/lookup?id=1099568401';

/** -1, 0 or 1 for 2 versions such as "16.4" and "17.5". */
export function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** What needs a look now, as text. `app` is the lowest iOS version of the iPhone app. */
export function problems(pins, installed, app, now) {
  const out = [];
  for (const [name, pin] of Object.entries(pins)) {
    if (installed[name] !== pin.version) out.push(`${name} is ${installed[name]}, but pins.json says ${pin.version}`);
    if (now - Date.parse(pin.reviewed) > YEAR_MS) out.push(`Nobody looked at the pin of ${name} since ${pin.reviewed}`);
    if (compare(app, pin.untilIos) >= 0) out.push(`The app needs iOS ${app}, so ${name} needs no pin`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const reply = await fetch(APP);
  const app = (await reply.json()).results?.[0]?.minimumOsVersion;
  if (!app) throw new Error('Apple did not give the lowest iOS version of the app');
  const found = problems(json('../pins.json'), json('../package.json').dependencies, app, Date.now());
  for (const text of found) console.log(`::warning::${text}`);
  console.log(`The app needs iOS ${app} or later.`);
  process.exitCode = found.length ? 1 : 0;
}
