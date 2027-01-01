import { expect, it } from 'vitest';

import pkg from '../../package.json';
import pins from '../../pins.json';
// @ts-expect-error A script with no types.
import { compare, problems } from '../../tools/pins.mjs';

const pin = { ort: { version: '1.2.3', reviewed: '2027-01-01', untilIos: '17.5' } };
const day = (text: string): number => Date.parse(text);

it('compares versions as numbers', () => {
  expect([compare('16.4', '17.5'), compare('17.10', '17.5'), compare('17.5', '17.5.0')]).toEqual([-1, 1, 0]);
});
it('is quiet for a pin that somebody looked at', () => {
  expect(problems(pin, { ort: '1.2.3' }, '16.4', day('2027-12-31'))).toEqual([]);
});
it('warns after 1 year, for an app that needs no pin and for another version', () => {
  expect(problems(pin, { ort: '1.2.4' }, '17.5', day('2028-01-03'))).toHaveLength(3);
});
it('has a pin with no range for each package that is fixed', () => {
  expect(problems(pins, pkg.dependencies, '16.4', day('2027-01-02'))).toEqual([]);
});
