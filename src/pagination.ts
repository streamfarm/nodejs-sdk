import type { Page } from './types.js';

/**
 * Every item of a paged list, page by page. The lists are newest first, so
 * a stream made while they are read moves the rest one place down: an item
 * met twice is given once.
 */
export async function* paginate<T extends { uuid: string }>(fetchPage: (page: number) => Promise<Page<T>>): AsyncGenerator<T, void, undefined> {
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const { items, pagination } = await fetchPage(page);
    for (const item of items) {
      if (seen.has(item.uuid)) continue;
      seen.add(item.uuid);
      yield item;
    }
    if (items.length === 0 || page >= pagination.pages) return;
  }
}
