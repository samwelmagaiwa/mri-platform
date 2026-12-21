import { EN, TranslationKey } from './en';
import { SW } from './sw';
import { translate, translateEn } from './translate';
import { TOOLS } from '../../viewer/tools';

const keys = Object.keys(EN) as TranslationKey[];
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translate', () => {
  it('returns the text of the chosen language', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
    expect(translate('sw', 'common.cancel')).toBe('Ghairi');
  });

  it('falls back to English for a key the language lacks, then to the key itself', () => {
    const missing = keys.find((k) => !(k in SW));
    expect(missing).toBeDefined();
    expect(translate('sw', missing as TranslationKey)).toBe(EN[missing as TranslationKey]);
    expect(translate('sw', 'no.such.key' as TranslationKey)).toBe('no.such.key');
    expect(translate('en', 'no.such.key' as TranslationKey)).toBe('no.such.key');
  });

  it('fills {placeholders} from the parameters', () => {
    expect(translate('en', 'vw.image', { n: 3, count: 12 })).toBe('Image 3 / 12');
    expect(translate('sw', 'app.idleBody', { seconds: 20 })).toBe('Hakuna shughuli iliyogunduliwa. Utatolewa baada ya sekunde 20.');
    expect(translate('en', 'wl.sortKey', { n: 0 })).toBe('Sort key 0');
  });

  it('leaves a placeholder without a parameter as it is', () => {
    expect(translate('en', 'vw.image', { n: 1 })).toBe('Image 1 / {count}');
    expect(translate('en', 'vw.image')).toBe('Image {n} / {count}');
  });

  it('inserts parameters as plain text and never re-expands them', () => {
    expect(translate('en', 'xd.mpThisExam', { id: '$&', name: '{id}' })).toBe('This exam: $& {id}');
    const html = '<img src=x onerror="alert(1)">';
    expect(translate('en', 'xd.mpThisExam', { id: html, name: '' })).toBe(`This exam: ${html} `);
  });

  it('ignores keys that only exist on Object.prototype', () => {
    for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(translate('sw', k as TranslationKey)).toBe(k);
    }
    expect(translate('en', 'vw.image', { toString: 'x', n: 1 })).toBe('Image 1 / {count}');
  });

  it('translateEn is the English translator for code without the service', () => {
    expect(translateEn('mpr.selectSeries')).toBe('Select an image series first.');
  });
});

describe('dictionaries', () => {
  it('Swahili has no key that English lacks', () => {
    const extra = Object.keys(SW).filter((k) => !(k in EN));
    expect(extra).toEqual([]);
  });

  it('Swahili keeps the placeholders of the English text', () => {
    const bad = (Object.keys(SW) as TranslationKey[]).filter((k) => placeholders(SW[k] as string).join() !== placeholders(EN[k]).join());
    expect(bad).toEqual([]);
  });

  it('no text is empty', () => {
    expect(keys.filter((k) => !EN[k].trim())).toEqual([]);
    expect((Object.keys(SW) as TranslationKey[]).filter((k) => !(SW[k] as string).trim())).toEqual([]);
  });

  it('Swahili covers almost every key (the rest are terms that stay English)', () => {
    const missing = keys.filter((k) => !(k in SW));
    expect(missing.length / keys.length).toBeLessThan(0.2);
  });

  it('every toolbox tool has a label', () => {
    const lacking = TOOLS.map((t) => `tool.${t.id}`).filter((k) => !(k in EN));
    expect(lacking).toEqual([]);
  });
});
