import { ORDER_CHUNK_DAYS, dayCount, dayStretches, missingDays, orderQuery } from './order-range';

describe('missingDays', () => {
  it('names the days oldest first, and counts them beyond three', () => {
    expect(missingDays(['2026-12-01'])).toBe('2026-12-01');
    expect(missingDays(['2026-12-09', '2026-12-01'])).toBe('2026-12-01, 2026-12-09');
    expect(missingDays(['2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01'])).toBe('2026-12-01, 2026-12-02, 2026-12-03 (+2)');
  });
});

describe('orderQuery', () => {
  const today = '2026-12-28';

  it('asks for every day between the two dates', () => {
    expect(orderQuery('2026-12-01', '2026-12-28', today)).toEqual({ kind: 'range', from: '2026-12-01', to: '2026-12-28' });
  });

  it('asks for one day when both dates are the same, or only the second is set', () => {
    expect(orderQuery('2026-11-09', '2026-11-09', today)).toEqual({ kind: 'day', date: '2026-11-09' });
    expect(orderQuery(undefined, '2026-11-09', today)).toEqual({ kind: 'day', date: '2026-11-09' });
  });

  it("leaves the day to the server when no date is set", () => {
    expect(orderQuery(undefined, undefined, today)).toEqual({ kind: 'day', date: undefined });
    expect(orderQuery('', '', today)).toEqual({ kind: 'day', date: undefined });
  });

  it('runs from the first date up to today when there is no second date', () => {
    expect(orderQuery('2026-12-20', undefined, today)).toEqual({ kind: 'range', from: '2026-12-20', to: today });
    expect(orderQuery('2027-01-02', undefined, today)).toEqual({ kind: 'day', date: '2027-01-02' });
  });

  it('accepts a range of any length', () => {
    expect(orderQuery('2015-01-01', '2026-12-28', today).kind).toBe('range');
  });

  it('waits while a year is still being typed', () => {
    expect(orderQuery('0202-12-01', '2026-12-28', today)).toEqual({ kind: 'unfinished' });
    expect(orderQuery(undefined, '0020-12-01', today)).toEqual({ kind: 'unfinished' });
  });

  it('cuts a long range into stretches, newest first, with no day missed or repeated', () => {
    const stretches = dayStretches('2026-01-01', '2026-12-31');
    expect(stretches[0]).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(stretches[stretches.length - 1].from).toBe('2026-01-01');
    expect(stretches.every((s) => dayCount(s) <= ORDER_CHUNK_DAYS)).toBeTrue();
    expect(stretches.reduce((n, s) => n + dayCount(s), 0)).toBe(365);
    stretches.slice(1).forEach((s, i) => expect(Date.parse(stretches[i].from) - Date.parse(s.to)).toBe(86_400_000));
  });

  it('keeps a short range in one stretch', () => {
    expect(dayStretches('2026-12-01', '2026-12-28')).toEqual([{ from: '2026-12-01', to: '2026-12-28' }]);
  });

  it('refuses dates in the wrong order', () => {
    expect(orderQuery('2026-12-28', '2026-12-01', today)).toEqual({ kind: 'reversed' });
  });
});
