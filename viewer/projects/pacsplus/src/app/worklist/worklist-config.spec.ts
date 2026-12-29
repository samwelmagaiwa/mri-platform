import {
  CLICK_ACTIONS, CONFIG_BUTTONS, CONFIG_FILTERS, DEFAULT_WORKLIST_CONFIG, ENTER_ACTIONS, dateRange, rollDates, sameConfig, sanitizeWorklistConfig,
} from './worklist-config';

describe('sanitizeWorklistConfig', () => {
  it('gives the defaults for nothing, and for things that are not an object', () => {
    for (const raw of [undefined, null, 'x', 5, [], true]) expect(sanitizeWorklistConfig(raw)).toEqual(DEFAULT_WORKLIST_CONFIG);
  });

  it('keeps what is valid', () => {
    const cfg = sanitizeWorklistConfig({
      hiddenButtons: ['merge', 'help'], hiddenFilters: ['accession'], showDateFilter: false, patientIdSearchesAllDates: true,
      unreadGoesToReport: true, enterKey: 'search', doubleClick: 'new-old',
    });
    expect(cfg).toEqual({
      hiddenButtons: ['merge', 'help'], hiddenFilters: ['accession'], showDateFilter: false, patientIdSearchesAllDates: true,
      unreadGoesToReport: true, enterKey: 'search', doubleClick: 'new-old',
    });
  });

  it('drops unknown ids, repeats and wrong types from the lists, and puts the rest in their usual order', () => {
    const cfg = sanitizeWorklistConfig({ hiddenButtons: ['help', 'refresh', 'open', 'open', 7, null, '<b>x</b>', 'logoff'], hiddenFilters: 'patientId' });
    expect(cfg.hiddenButtons).toEqual(['open', 'help']);
    expect(cfg.hiddenFilters).toEqual([]);
  });

  it('can never hide the buttons that must stay', () => {
    const all = sanitizeWorklistConfig({ hiddenButtons: ['refresh', 'config', 'prefs', 'logoff', ...CONFIG_BUTTONS] });
    for (const must of ['refresh', 'config', 'prefs', 'logoff']) expect(all.hiddenButtons as string[]).not.toContain(must);
  });

  it('falls back to the default for a choice that is not one of the allowed', () => {
    const cfg = sanitizeWorklistConfig({ enterKey: 'delete-everything', doubleClick: 'search', showDateFilter: 'no', unreadGoesToReport: 1 });
    expect(cfg.enterKey).toBe('open');
    expect(cfg.doubleClick).toBe('open'); // 'search' is a choice for Enter only
    expect(cfg.showDateFilter).toBeTrue();
    expect(cfg.unreadGoesToReport).toBeFalse();
  });

  it('offers every choice it accepts', () => {
    for (const a of ENTER_ACTIONS) expect(sanitizeWorklistConfig({ enterKey: a }).enterKey).toBe(a);
    for (const a of CLICK_ACTIONS) expect(sanitizeWorklistConfig({ doubleClick: a }).doubleClick).toBe(a);
    expect(CONFIG_FILTERS.length).toBe(8);
  });

  it('does not alias the default lists', () => {
    const a = sanitizeWorklistConfig(undefined);
    a.hiddenButtons.push('open');
    expect(sanitizeWorklistConfig(undefined).hiddenButtons).toEqual([]);
    expect(DEFAULT_WORKLIST_CONFIG.hiddenButtons).toEqual([]);
  });
});

describe('dateRange', () => {
  const f = { dateOn: true, fromOn: true, toOn: true, from: '2026-11-01', to: '2026-12-01', patientId: '' };
  const cfg = { showDateFilter: true, patientIdSearchesAllDates: false };

  it('uses the chosen range', () => {
    expect(dateRange(cfg, f)).toEqual({ fromDate: '2026-11-01', toDate: '2026-12-01' });
  });

  it('leaves out an end that is switched off, or the whole range when the date is off', () => {
    expect(dateRange(cfg, { ...f, toOn: false })).toEqual({ fromDate: '2026-11-01', toDate: undefined });
    expect(dateRange(cfg, { ...f, dateOn: false })).toEqual({});
  });

  it('applies no limit when the range is hidden, so no unseen filter holds exams back', () => {
    expect(dateRange({ ...cfg, showDateFilter: false }, f)).toEqual({});
  });

  it('searches every date for a patient ID only when asked to', () => {
    expect(dateRange(cfg, { ...f, patientId: 'A1' })).toEqual({ fromDate: '2026-11-01', toDate: '2026-12-01' });
    expect(dateRange({ ...cfg, patientIdSearchesAllDates: true }, { ...f, patientId: 'A1' })).toEqual({});
    expect(dateRange({ ...cfg, patientIdSearchesAllDates: true }, { ...f, patientId: '   ' })).toEqual({ fromDate: '2026-11-01', toDate: '2026-12-01' });
  });
});

describe('sameConfig', () => {
  it('compares by content', () => {
    expect(sameConfig(sanitizeWorklistConfig({}), DEFAULT_WORKLIST_CONFIG)).toBeTrue();
    expect(sameConfig(sanitizeWorklistConfig({ hiddenButtons: ['open'] }), DEFAULT_WORKLIST_CONFIG)).toBeFalse();
  });
});

describe('rollDates', () => {
  const today = { from: '2026-12-29', to: '2026-12-29' };

  it('moves "today" forward when the day changes', () => {
    expect(rollDates(today, '2026-12-29', '2026-12-30')).toEqual({ from: '2026-12-30', to: '2026-12-30' });
  });

  it('keeps a chosen start and lets a range that ends today keep ending today', () => {
    expect(rollDates({ from: '2026-12-01', to: '2026-12-29' }, '2026-12-29', '2026-12-30'))
      .toEqual({ from: '2026-12-01', to: '2026-12-30' });
  });

  it('leaves dates the user chose, and does nothing within the same day', () => {
    expect(rollDates({ from: '2026-12-01', to: '2026-12-15' }, '2026-12-29', '2026-12-30')).toBeNull();
    expect(rollDates(today, '2026-12-29', '2026-12-29')).toBeNull();
  });
});
