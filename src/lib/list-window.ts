export const LIST_PAGE = 50;

export function nextWindow(current: number, total: number, page: number = LIST_PAGE): number {
  return Math.min(total, current + page);
}

export function windowOf<T>(rows: T[], visible: number, page: number = LIST_PAGE): T[] {
  if (rows.length <= visible) return rows;
  return rows.slice(0, Math.max(page, visible));
}

export function hasMore(total: number, visible: number): boolean {
  return total > visible;
}
