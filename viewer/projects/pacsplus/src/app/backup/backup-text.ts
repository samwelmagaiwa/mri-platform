import type { Translate } from '../core/i18n/translate';
import type { Lang } from '../core/i18n/translate';
import type { BackupConfig, BackupKind, BackupPlan, BackupRun, BackupView } from './backup.api';

const locale = (lang: Lang): string => (lang === 'sw' ? 'sw-TZ' : 'en-GB');

/** Monday is 1. 2024-01-01 was a Monday. */
export function weekdayName(day: number, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, day)));
}

export function scheduleText(plan: BackupPlan, t: Translate, lang: Lang): string {
  if (!plan.enabled) return t('bk.off');
  if (plan.frequency === 'DAILY') return t('bk.daily', { time: plan.time });
  if (plan.frequency === 'WEEKLY') return t('bk.weekly', { day: weekdayName(plan.weekday, lang), time: plan.time });
  return t('bk.monthly', { day: plan.monthDay, time: plan.time });
}

export function dateTime(iso: string | null | undefined, t: Translate, lang: Lang): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return t('bk.never');
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

export function sizeText(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function tookText(run: BackupRun, t: Translate): string {
  if (!run.startedAt || !run.finishedAt) return '';
  const seconds = Math.max(0, Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000));
  return seconds < 90 ? t('bk.tookSeconds', { n: seconds }) : t('bk.tookMinutes', { n: Math.round(seconds / 60) });
}

export const kindName = (kind: BackupKind | 'all', t: Translate): string =>
  t(kind === 'records' ? 'bk.records' : kind === 'images' ? 'bk.images' : 'bk.everything');

/** What an administrator should know about how safe the data is right now, worst first. */
export function warnings(view: BackupView, t: Translate): string[] {
  const out: string[] = [];
  const { config, status } = view;
  if (!view.agentOnline) out.push(t('bk.warnAgent'));
  for (const kind of ['records', 'images'] as const) {
    const last = status.runs.find((r) => r.what === kind);
    if (last?.status === 'FAILED') out.push(t('bk.warnFailed', { what: kindName(kind, t), message: last.message ?? '' }));
    if (!config[kind].enabled) out.push(t('bk.warnOff', { what: kindName(kind, t) }));
  }
  const loss = lossWarning(config, t);
  if (loss) out.push(loss);
  // What the server has and lacks is only known while its backup service reports.
  if (view.agentOnline) {
    if (!status.offsiteFetchedAt) out.push(t('bk.warnNoOffsite'));
    if (!status.encrypted) out.push(t('bk.warnPlain'));
  }
  return out;
}

/** How much work a failed disk can cost when the records are not copied daily. */
export function lossWarning(config: BackupConfig, t: Translate): string | null {
  if (!config.records.enabled || config.records.frequency === 'DAILY') return null;
  return t(config.records.frequency === 'WEEKLY' ? 'bk.warnWeekly' : 'bk.warnMonthly');
}

export function isValid(config: BackupConfig): boolean {
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  const plan = (p: BackupPlan) => /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) && whole(p.weekday, 1, 7) && whole(p.monthDay, 1, 28);
  return plan(config.records) && plan(config.images) && whole(config.keepDays, 30, 3650) && whole(config.keepCount, 3, 500);
}
