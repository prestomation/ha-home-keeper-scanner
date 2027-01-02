// The texts of the scan screens. `lang/en.json` has the English text of each key.

import en from './lang/en.json';
import type { Say } from './types';

type Table = Record<string, string>;
const load = (file: Promise<{ default: unknown }>): Promise<Table> => file.then((m) => m.default as Table);

/** Each language is a file of its own, which loads only when it is used. */
const LANGUAGES: Record<string, () => Promise<Table>> = {
  ca: () => load(import('./lang/ca.json')),
  cs: () => load(import('./lang/cs.json')),
  da: () => load(import('./lang/da.json')),
  de: () => load(import('./lang/de.json')),
  es: () => load(import('./lang/es.json')),
  fi: () => load(import('./lang/fi.json')),
  fr: () => load(import('./lang/fr.json')),
  it: () => load(import('./lang/it.json')),
  nb: () => load(import('./lang/nb.json')),
  nl: () => load(import('./lang/nl.json')),
  pl: () => load(import('./lang/pl.json')),
  'pt-BR': () => load(import('./lang/pt-BR.json')),
  ru: () => load(import('./lang/ru.json')),
  sv: () => load(import('./lang/sv.json')),
  uk: () => load(import('./lang/uk.json')),
  'zh-Hans': () => load(import('./lang/zh-Hans.json')),
};

/** The languages that have a file. */
export const LANGUAGE_TAGS: readonly string[] = ['en', ...Object.keys(LANGUAGES)];

/** The tag that we have for a language of Home Assistant: "pt-PT" gives "pt-BR". */
export function languageTag(language: string): string {
  const wanted = language.toLowerCase().replace('_', '-');
  const base = (tag: string): string => tag.toLowerCase().split('-')[0];
  return LANGUAGE_TAGS.find((t) => t.toLowerCase() === wanted) ?? LANGUAGE_TAGS.find((t) => base(t) === base(wanted)) ?? 'en';
}

/** A function for the texts. A key that the table does not have is in English. */
export function texts(table: Table = {}, tag = 'en'): Say {
  const english: Table = en;
  const find = (key: string, n: unknown): string => {
    if (typeof n === 'number') {
      const form = `${key}.${new Intl.PluralRules(tag).select(n)}`;
      const plural = table[form] ?? table[`${key}.other`] ?? english[n === 1 ? `${key}.one` : `${key}.other`];
      if (plural !== undefined) return plural;
    }
    return table[key] ?? english[key] ?? key;
  };
  return (key, values = {}) =>
    find(key, values.n).replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
}

/** The texts in the language of the user. Without a network they are in English. */
export async function loadTexts(language: string): Promise<Say> {
  const tag = languageTag(language);
  try {
    return texts(await LANGUAGES[tag]?.(), tag);
  } catch {
    return texts();
  }
}
