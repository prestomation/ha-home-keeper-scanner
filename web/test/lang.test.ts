import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANGUAGE_TAGS, languageTag, loadTexts } from '../src/screen/text';

type Table = Record<string, string>;
const DIR = 'web/src/screen/lang/';
const read = (file: string): Table => JSON.parse(readFileSync(DIR + file, 'utf8')) as Table;
const en = read('en.json');
const PLURAL = /\.(zero|one|two|few|many|other)$/;
const tokens = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
const bases = (table: Table): string[] => [...new Set(Object.keys(table).map((k) => k.replace(PLURAL, '.#')))].sort();

describe.each(readdirSync(DIR).filter((f) => f !== 'en.json'))('%s', (file) => {
  const table = read(file);
  const rules = new Intl.PluralRules(file.replace('.json', ''));
  it('has each text, with the same values in it', () => {
    expect(bases(table)).toEqual(bases(en));
    for (const [key, text] of Object.entries(table)) {
      expect(text.trim(), key).toBe(text);
      expect(text, key).not.toBe('');
      expect(tokens(text), key).toEqual(tokens(en[key] ?? en[key.replace(PLURAL, '.other')]));
    }
  });
  it('has each plural form that a number below 1000 needs', () => {
    const forms = new Set(Array.from({ length: 1000 }, (_, n) => rules.select(n)));
    for (const key of Object.keys(en).filter((k) => k.endsWith('.other'))) {
      for (const form of [...forms, 'other']) expect(table, file).toHaveProperty([key.replace(/other$/, form)]);
    }
  });
  it('is a translation', () => {
    const same = Object.keys(table).filter((k) => table[k] === en[k]);
    expect(same.length).toBeLessThan(Object.keys(en).length / 5);
  });
});
it('each file is a language that loads', async () => {
  const files = readdirSync(DIR).map((f) => f.replace('.json', ''));
  for (const tag of files) {
    expect(languageTag(tag)).toBe(tag);
    expect((await loadTexts(tag))('action.done'), tag).toBe(read(`${tag}.json`)['action.done']);
  }
  expect([...LANGUAGE_TAGS].sort()).toEqual(files.sort());
});
it('has no text that nothing uses', () => {
  const code = readdirSync('web/src/screen').filter((f) => f.endsWith('.ts')).map((f) => readFileSync(`web/src/screen/${f}`, 'utf8')).join('\n');
  // These parts of a key come from data: a state, a field, a note, a companion.
  const made = /^(row\.(ready|failed|waiting|reading|saving|not_sure)|(field|note|camera|settings\.scan_with)\.\w+)$/;
  const unused = Object.keys(en).filter((k) => !made.test(k) && !code.includes(`'${k.replace(PLURAL, '')}'`));
  expect(unused.filter((k) => !code.includes(`'${k.replace('action.', '')}', '`))).toEqual([]);
});
