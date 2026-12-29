import { translate, translateEn } from '../core/i18n/translate';
import { ListState, datePhrase, emptyNote, failureReason, formatDay } from './list-messages';

const state = (part: Partial<ListState>): ListState => ({ source: 'his', error: '', dates: {}, filters: [], found: 0, ...part });
const month = { from: '2026-11-28', to: '2026-12-28' };
const note = (part: Partial<ListState>) => emptyNote(state(part), translateEn, 'en');

describe('failureReason', () => {
  it('tells apart a lost connection, a refusal, an ended session and a server error', () => {
    for (const status of [0, 502, 503, 504]) expect(failureReason({ status })).toBe('why.unreachable');
    expect(failureReason({ status: 403 })).toBe('why.forbidden');
    expect(failureReason({ status: 401 })).toBe('why.session');
    expect(failureReason({ status: 500 })).toBe('why.server');
  });

  it('copes with something that is not an HTTP error', () => {
    expect(failureReason(undefined)).toBe('why.retry');
    expect(failureReason(new Error('x'))).toBe('why.retry');
  });
});

describe('list dates', () => {
  it('writes the month as a word, so day and month cannot be swapped', () => {
    expect(formatDay('2026-02-11', 'en')).toBe('11 Feb 2026');
    expect(formatDay('not a date', 'en')).toBe('not a date');
  });

  it('describes one day, a range, an open end and no dates', () => {
    expect(datePhrase({ from: '2026-12-28', to: '2026-12-28' }, translateEn, 'en')).toBe('on 28 Dec 2026');
    expect(datePhrase(month, translateEn, 'en')).toBe('from 28 Nov 2026 to 28 Dec 2026');
    expect(datePhrase({ from: '2026-12-01' }, translateEn, 'en')).toBe('from 1 Dec 2026');
    expect(datePhrase({ to: '2026-12-01' }, translateEn, 'en')).toBe('up to 1 Dec 2026');
    expect(datePhrase({}, translateEn, 'en')).toBe('');
  });
});

describe('emptyNote: server exams', () => {
  it('names the dates that limit the list and says how to widen them', () => {
    expect(note({ dates: month })).toEqual({
      text: 'No exams from 28 Nov 2026 to 28 Dec 2026.',
      hint: 'Choose a wider date range, or untick Study Date to search every date.',
      problem: false,
    });
  });

  it('names the filters in force', () => {
    expect(note({ dates: month, filters: ['Modality: CT', 'Priority: STAT'] }).text)
      .toBe('No exams from 28 Nov 2026 to 28 Dec 2026 match: Modality: CT, Priority: STAT.');
    expect(note({ filters: ['Modality: CT'] }).text).toBe('No exams match: Modality: CT.');
  });

  it('says the server is empty when nothing limits the list', () => {
    expect(note({}).text).toBe('There are no exams on the server yet.');
  });

  it('says when the server found exams but the text filters removed those loaded', () => {
    expect(note({ found: 240, filters: ['Patient Name: zz'] }).text)
      .toBe('The server found 240 exams, but none of those loaded match: Patient Name: zz.');
  });

  it('shows why loading failed instead of claiming there is nothing', () => {
    expect(note({ error: 'The exam list could not be loaded.', dates: month })).toEqual({
      text: 'The exam list could not be loaded.', hint: '', problem: true,
    });
  });
});

describe('emptyNote: exams opened on this computer', () => {
  it('distinguishes none opened, all filtered out and failed to load', () => {
    expect(note({ source: 'local' }).text).toBe('No exam has been opened on this computer yet.');
    expect(note({ source: 'local', found: 3, filters: ['Patient ID: 9'] }).text)
      .toBe('3 exam(s) were opened on this computer, but none match: Patient ID: 9.');
    expect(note({ source: 'local', error: 'Could not be loaded.' }).problem).toBeTrue();
  });
});

describe('emptyNote: HIS orders', () => {
  it('names the day asked for and the longest range allowed', () => {
    expect(note({ source: 'orders', dates: { from: '2026-12-28', to: '2026-12-28' } })).toEqual({
      text: 'No radiology orders on 28 Dec 2026.',
      hint: 'Choose other dates.',
      problem: false,
    });
  });

  it('says when orders exist but the filters hide them, even after a partial failure', () => {
    const hidden = note({ source: 'orders', dates: month, found: 12, filters: ['Modality: CT'], error: 'partial' });
    expect(hidden.text).toBe('12 radiology orders from 28 Nov 2026 to 28 Dec 2026, but none match: Modality: CT.');
    expect(hidden.problem).toBeFalse();
  });

  it('shows the reason orders could not be listed', () => {
    expect(note({ source: 'orders', error: 'The HIS could not be reached.' }).text).toBe('The HIS could not be reached.');
  });

  it('says why no other server\'s studies could be listed, keeping the reason the list is empty', () => {
    const none = note({ dates: month, imageServer: 'noneAdmin' });
    expect(none.text).toContain('No exams');
    expect(none.hint).toContain('Retrieve from another server');
    expect(note({ dates: month, imageServer: 'none' }).hint).toContain('administrator');
    expect(note({ imageServer: 'noCriterion' }).hint).toContain('Study Date');
  });

  it('has Swahili wording', () => {
    const sw = emptyNote(state({ source: 'orders', dates: month }), (k, p) => translate('sw', k, p), 'sw');
    expect(sw.text).toContain('Hakuna maombi ya radiolojia');
    expect(sw.hint).toContain('tarehe');
  });
});
