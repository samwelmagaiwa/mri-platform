import { Observable, firstValueFrom } from 'rxjs';

/** Every row of a paged list: the server hands out one page per request, so this asks until there is none left. */
export async function allPages<T>(fetch: (page: number) => Observable<{ content: T[]; totalPages: number }>): Promise<T[]> {
  const rows: T[] = [];
  let page = 0;
  let pages: number;
  do {
    const res = await firstValueFrom(fetch(page));
    rows.push(...res.content);
    pages = res.totalPages;
  } while (++page < pages);
  return rows;
}
