import type { HttpErrorResponse } from '@angular/common/http';
import type { TranslationKey } from '../core/i18n/en';
import type { Lang, Translate } from '../core/i18n/translate';

/** Why a request for a list failed, as something the person at the screen can act on. */
export function failureReason(error: unknown): TranslationKey {
  const status = (error as HttpErrorResponse | null | undefined)?.status;
  if (status === 401) return 'why.session';
  if (status === 403) return 'why.forbidden';
  // 0: no connection at all; 502-504: the desktop proxy or a gateway could not reach the server.
  if (status === 0 || status === 502 || status === 503 || status === 504) return 'why.unreachable';
  if (status !== undefined && status >= 500) return 'why.server';
  return 'why.retry';
}

/** The days a list was asked for. Both missing means every date. */
export interface AskedDates {
  from?: string;
  to?: string;
}

/** A `yyyy-mm-dd` day written out, so that day and month cannot be mistaken for each other. */
export function formatDay(iso: string, lang: Lang): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

/** "on 9 Nov 2026", "from 1 to 9 ...", or nothing when no date limits the list. */
export function datePhrase({ from, to }: AskedDates, t: Translate, lang: Lang): string {
  if (from && to) {
    return from === to
      ? t('when.on', { date: formatDay(from, lang) })
      : t('when.between', { from: formatDay(from, lang), to: formatDay(to, lang) });
  }
  if (from) return t('when.from', { from: formatDay(from, lang) });
  return to ? t('when.until', { to: formatDay(to, lang) }) : '';
}

export interface ListState {
  source: 'his' | 'local' | 'orders';
  /** Why the list could not be loaded, already translated; empty when the request worked. */
  error: string;
  dates: AskedDates;
  /** The filters in force, as "Label: value"; dates are not among them. */
  filters: readonly string[];
  /** 'his': exams the server matched. 'local': exams opened here that loaded. 'orders': orders for the dates. */
  found: number;
  /** 'his': why no other server's studies could be listed. */
  imageServer?: 'none' | 'noneAdmin' | 'noCriterion';
}

export interface EmptyNote {
  text: string;
  hint: string;
  problem: boolean;
}

const note = (text: string, hint = '', problem = false): EmptyNote => ({ text, hint, problem });
const sentence = (s: string): string => s.replace(/\s+([.:,])/g, '$1').replace(/\s{2,}/g, ' ');

/** What to say in place of an empty list, and what to do about it. */
export function emptyNote(s: ListState, t: Translate, lang: Lang): EmptyNote {
  const filters = s.filters.join(', ');
  const when = datePhrase(s.dates, t, lang);
  const dated = !!when;

  if (s.source === 'orders') {
    // Orders that the filters hide outrank a partial-failure warning: the list is empty because of the filters.
    if (s.found > 0 && filters) return note(sentence(t('list.ordersHidden', { count: s.found, when, filters })), t('list.hintFilters'));
    if (s.error) return note(s.error, '', true);
    return note(sentence(t('list.noOrders', { when })), t('list.hintOrderDates'));
  }
  if (s.error) return note(s.error, '', true);

  if (s.source === 'local') {
    if (s.found > 0 && filters) return note(t('list.localHidden', { count: s.found, filters }), t('list.hintFilters'));
    return note(t('wl.emptyLocal'));
  }

  const listed = examNote(s, t, when, filters, dated);
  if (!s.imageServer) return listed;
  const key = { none: 'img.noServer', noneAdmin: 'img.noServerAdmin', noCriterion: 'img.needCriterion' } as const;
  return { ...listed, hint: t(key[s.imageServer]) };
}

function examNote(s: ListState, t: Translate, when: string, filters: string, dated: boolean): EmptyNote {
  // The server matched exams, but filters it cannot apply removed every one of those loaded.
  if (s.found > 0) return note(t('list.noneLoadedMatch', { total: s.found, filters }), t('list.hintSpelling'));
  if (filters) {
    return note(sentence(t('list.noExamsMatch', { when, filters })), t(dated ? 'list.hintDates' : 'list.hintFilters'));
  }
  return dated ? note(sentence(t('list.noExams', { when })), t('list.hintDates')) : note(t('list.noExamsAny'));
}
