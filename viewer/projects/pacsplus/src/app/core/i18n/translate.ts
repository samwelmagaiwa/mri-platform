import { EN, TranslationKey } from './en';
import { SW } from './sw';

/** Interface languages. English is the default and the fallback for any key a language lacks. */
export type Lang = 'en' | 'sw';
export const LANGS: readonly { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'sw', label: 'Kiswahili' },
];
export const DEFAULT_LANG: Lang = 'en';

export type TranslateParams = Readonly<Record<string, string | number>>;
export type Translate = (key: TranslationKey, params?: TranslateParams) => string;

const DICTIONARIES: Readonly<Record<Lang, Readonly<Partial<Record<TranslationKey, string>>>>> = { en: EN, sw: SW };

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'sw';
}

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Looks `key` up in `lang`, then in English, then falls back to the key itself so a gap is visible rather than blank.
 * `{name}` placeholders are replaced from `params` as plain text: the result is only ever rendered as text
 * (`{{ }}` bindings, `textContent`), never as HTML, so a parameter can not inject markup.
 */
export function translate(lang: Lang, key: TranslationKey, params?: TranslateParams): string {
  const dict = DICTIONARIES[lang] ?? EN;
  const text = own(dict, key) ? dict[key] : own(EN, key) ? EN[key] : undefined;
  const raw = typeof text === 'string' ? text : key;
  if (!params) return raw;
  // A single pass over the template: values are never re-scanned, so "{a}" inside a value stays literal.
  return raw.replace(/\{(\w+)\}/g, (whole, name: string) => (own(params, name) ? String(params[name]) : whole));
}

/** English translator for code that runs without the service (pure helpers, unit tests). */
export const translateEn: Translate = (key, params) => translate('en', key, params);
