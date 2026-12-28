import { HttpErrorResponse } from '@angular/common/http';
import { I18nService } from './i18n/i18n.service';
import type { TranslationKey } from './i18n/en';

/** The server's own message when it sent one (backend text, not translated), else the translated fallback. */
export function apiError(e: unknown, i18n: I18nService, fallback: TranslationKey): string {
  const err = e as HttpErrorResponse;
  const msg = (err?.error as { error?: string; message?: string } | undefined);
  return msg?.error ?? msg?.message ?? (err?.status === 403 ? i18n.t('msg.forbidden') : i18n.t(fallback));
}
