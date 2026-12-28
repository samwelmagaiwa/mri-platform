import { of, throwError } from 'rxjs';
import { allPages } from './all-pages';

describe('allPages', () => {
  it('asks for every page and keeps the order', async () => {
    const asked: number[] = [];
    const rows = await allPages((page) => { asked.push(page); return of({ content: [page * 2, page * 2 + 1], totalPages: 3 }); });
    expect(asked).toEqual([0, 1, 2]);
    expect(rows).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('asks once when there is nothing', async () => {
    let calls = 0;
    expect(await allPages(() => { calls++; return of({ content: [], totalPages: 0 }); })).toEqual([]);
    expect(calls).toBe(1);
  });

  it('fails as a whole when a page cannot be read, rather than passing off part of the list', async () => {
    await expectAsync(allPages((page) => (page ? throwError(() => new Error('gone')) : of({ content: [1], totalPages: 2 })))).toBeRejected();
  });
});
