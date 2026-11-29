import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * A list page's search, filters and sort, kept in the URL (?q=&status=&sort=).
 * Going into a row and pressing Back returns to the same filtered list, and a
 * filtered list can be bookmarked or pasted to a colleague. Other params on
 * the page (like ?tab=) are left alone. A value equal to its default is left
 * out of the URL so a plain list keeps a plain address.
 */
export function useListParams<T extends Record<string, string>>(defaults: T) {
  const [params, setParams] = useSearchParams();

  const values = useMemo(() => {
    const out = { ...defaults };
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      const v = params.get(key as string);
      if (v !== null) out[key] = v as T[keyof T];
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const set = useCallback(
    (patch: Partial<T>) => {
      setParams(
        prev => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === '' || value === defaults[key]) next.delete(key);
            else next.set(key, value as string);
          }
          return next;
        },
        { replace: true },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );

  const reset = useCallback(() => set(Object.fromEntries(Object.keys(defaults).map(k => [k, ''])) as Partial<T>), [set, defaults]);

  return [values, set, reset] as const;
}

export type SortDir = 'asc' | 'desc';

/** Sort a copy of `items` by the accessor for `key`. Strings compare
 * case-insensitively; nulls always go last whatever the direction. */
export function sortRows<T>(
  items: readonly T[],
  key: string,
  dir: SortDir,
  accessors: Record<string, (item: T) => string | number | null | undefined>,
): T[] {
  const get = accessors[key];
  if (!get) return [...items];
  const sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true }) * sign;
  });
}
