/**
 * Pure helpers behind structured report templates, phrases (macros) and text insertion in the
 * worklist report panel. No Angular, no I/O: everything here is unit-tested.
 *
 * A report keeps the shape it always had — free `content` plus a separate `impression` — so signed
 * reports, the PDF and the DICOM SR are unaffected. A structured template is only a way of filling
 * those two fields.
 */
import type { ReportPhrase, ReportTemplate, TemplateSection } from '@mri/core/models/study.model';

/** The template modality an exam is served by: plain radiography (CR/DX/DR) uses the "XR" templates. */
export function templateModality(dicomModality: string | null | undefined): string | null {
  const m = (dicomModality ?? '').trim().toUpperCase();
  if (!m) return null;
  return m === 'CR' || m === 'DX' || m === 'DR' ? 'XR' : m;
}

/** Templates (and phrases) for an exam: its own modality plus the modality-neutral ones. */
export function forModality<T extends { modality: string | null }>(items: readonly T[], dicomModality: string | null | undefined): T[] {
  const want = templateModality(dicomModality);
  return items.filter((i) => !i.modality || !want || templateModality(i.modality) === want);
}

export interface ComposedTemplate {
  content: string;
  impression: string;
}

/** Sections → the report's two fields: everything but the impression goes to `content` as "TITLE:\ntext" blocks. */
export function composeSections(sections: readonly TemplateSection[]): ComposedTemplate {
  const blocks: string[] = [];
  let impression = '';
  for (const s of sections) {
    if (s.kind === 'IMPRESSION') {
      impression = s.text.trim();
    } else {
      blocks.push(s.text.trim() ? `${s.title}:\n${s.text.trim()}` : `${s.title}:`);
    }
  }
  return { content: blocks.join('\n\n'), impression };
}

/** What applying a template does to the current report: it never discards what the radiologist already wrote. */
export function applyTemplateTo(current: ComposedTemplate, template: ReportTemplate): ComposedTemplate {
  const add = template.sections?.length ? composeSections(template.sections) : { content: template.body, impression: '' };
  const base = current.content.replace(/\s+$/, '');
  return {
    content: base ? (add.content ? `${base}\n\n${add.content}` : base) : add.content,
    impression: current.impression.trim() ? current.impression : add.impression,
  };
}

export interface TextEdit {
  text: string;
  /** Caret position after the edit. */
  caret: number;
}

const clamp = (n: number, max: number) => Math.min(Math.max(Number.isFinite(n) ? n : max, 0), max);

/**
 * Inserts `insert` over the selection. A multi-line block always starts and ends on its own line, so
 * pasting findings into the middle of a sentence does not glue them to the surrounding words.
 */
export function insertAt(text: string, insert: string, selStart: number, selEnd: number): TextEdit {
  const a = clamp(Math.min(selStart, selEnd), text.length);
  const b = clamp(Math.max(selStart, selEnd), text.length);
  const before = text.slice(0, a);
  const after = text.slice(b);
  const block = insert.includes('\n');
  const lead = block && before && !before.endsWith('\n') ? '\n' : '';
  const trail = block && after && !after.startsWith('\n') ? '\n' : '';
  const inserted = `${lead}${insert}${trail}`;
  return { text: before + inserted + after, caret: before.length + inserted.length };
}

/** Longest shortcut the API accepts (keeps the look-back cheap and bounded). */
const MAX_SHORTCUT = 30;
const SHORTCUT = /(^|\s)\.([a-z0-9_-]{2,30})$/;

/**
 * Expands a macro: when the word just before the caret is ".shortcut" and a phrase has that shortcut,
 * it is replaced by the phrase text. A phrase for the exam's own modality wins over a neutral one.
 * Returns null when there is nothing to expand (so the key press keeps its normal meaning).
 */
export function expandMacro(text: string, caret: number, phrases: readonly ReportPhrase[], dicomModality?: string | null): TextEdit | null {
  const at = clamp(caret, text.length);
  const m = SHORTCUT.exec(text.slice(Math.max(0, at - MAX_SHORTCUT - 2), at));
  if (!m) return null;
  const want = templateModality(dicomModality);
  const candidates = phrases.filter((p) => p.shortcut === m[2]);
  const phrase = candidates.find((p) => want && templateModality(p.modality) === want) ?? candidates.find((p) => !p.modality);
  if (!phrase) return null;
  const tokenStart = at - m[2].length - 1;
  return { text: text.slice(0, tokenStart) + phrase.text + text.slice(at), caret: tokenStart + phrase.text.length };
}

/** Marks left for the radiologist to fill in: template "[[…]]" and the AI draft's "[Radiologist: …]" / "[To be completed …]". */
const PLACEHOLDER = /\[\[[^\]\n]*\]\]|\[(?:Radiologist|To be completed)[^\]\n]*\]/gi;

export function unfilledPlaceholders(...texts: (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const t of texts) for (const m of (t ?? '').matchAll(PLACEHOLDER)) found.add(m[0]);
  return [...found];
}
