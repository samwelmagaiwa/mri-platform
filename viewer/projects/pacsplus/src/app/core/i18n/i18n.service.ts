import { Injectable, signal } from '@angular/core';
import { DEFAULT_LANG, Lang, Translate, TranslateParams, isLang, translate } from './translate';
import type { TranslationKey } from './en';

/** The language last chosen on this computer; lets the sign-in screen open in it before anyone is signed in. */
const STORAGE_KEY = 'pp.lang';

/** An error whose text is chosen at display time, so it follows the interface language. Its `message` stays English for logs. */
export class I18nError extends Error {
  constructor(readonly key: TranslationKey, readonly params?: TranslateParams) {
    super(translate('en', key, params));
    this.name = 'I18nError';
  }
}

/** Runtime translation: one build, the language is a signal, so every open window can switch without a reload. */
@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly lang = signal<Lang>(this.stored());

  /** Reads the language signal, so bindings that call it re-render when the language changes. */
  readonly t: Translate = (key, params) => translate(this.lang(), key, params);

  constructor() {
    // Another window switched language.
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY && isLang(e.newValue)) this.lang.set(e.newValue);
    });
    this.apply(this.lang());
  }

  setLang(lang: Lang): void {
    if (!isLang(lang) || lang === this.lang()) return;
    this.lang.set(lang);
    this.apply(lang);
    try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* storage unavailable */ }
  }

  /** User-facing text of a caught error: translated when it is an I18nError, else the fallback. */
  errorText(e: unknown, fallback: TranslationKey, params?: TranslateParams): string {
    return e instanceof I18nError ? this.t(e.key, e.params) : this.t(fallback, params);
  }

  private apply(lang: Lang): void {
    document.documentElement.lang = lang;
  }

  private stored(): Lang {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return isLang(v) ? v : DEFAULT_LANG;
    } catch {
      return DEFAULT_LANG;
    }
  }
}
