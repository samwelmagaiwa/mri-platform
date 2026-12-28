import { orderQuery } from './order-range';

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

  it('allows 31 days and refuses 32', () => {
    expect(orderQuery('2026-11-28', '2026-12-28', today).kind).toBe('range');
    expect(orderQuery('2026-11-27', '2026-12-28', today)).toEqual({ kind: 'tooLong' });
  });

  it('refuses dates in the wrong order', () => {
    expect(orderQuery('2026-12-28', '2026-12-01', today)).toEqual({ kind: 'reversed' });
  });
});
