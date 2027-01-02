import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('each property is awaited, because a test that does not wait for it cannot fail', () => {
  const files = readdirSync('web/test').filter((f) => f !== 'properties.test.ts').map((f) => readFileSync(`web/test/${f}`, 'utf8'));
  const count = (pattern: RegExp): number => files.reduce((n, text) => n + (text.match(pattern) ?? []).length, 0);
  expect(count(/fc\.assert\(/g)).toBeGreaterThan(0);
  expect(count(/fc\.assert\(/g)).toBe(count(/await fc\.assert\(/g));
});
