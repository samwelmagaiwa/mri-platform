import { Pipe, PipeTransform, inject } from '@angular/core';
import { I18nService } from './i18n.service';
import type { TranslationKey } from './en';
import type { TranslateParams } from './translate';

/**
 * `{{ 'key' | t }}` / `{{ 'key' | t: { n: 3 } }}`. Impure on purpose: it reads the language signal, so a bound
 * view (including OnPush ones) refreshes when the language changes. Output is text only; never bind it to innerHTML.
 */
@Pipe({ name: 't', standalone: true, pure: false })
export class TPipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(key: TranslationKey, params?: TranslateParams): string {
    return this.i18n.t(key, params);
  }
}
