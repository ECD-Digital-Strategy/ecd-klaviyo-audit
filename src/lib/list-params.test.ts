/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { sortRows } from './list-params';

type Row = { name: string; value: number | null };
const rows: Row[] = [
  { name: 'beta', value: 20 },
  { name: 'Alpha', value: null },
  { name: 'gamma', value: 5 },
  { name: 'item 10', value: 1 },
  { name: 'item 2', value: 2 },
];
const acc = { name: (r: Row) => r.name, value: (r: Row) => r.value };

describe('sortRows', () => {
  it('sorts text case-insensitively and numbers in natural order', () => {
    expect(sortRows(rows, 'name', 'asc', acc).map(r => r.name)).toEqual(['Alpha', 'beta', 'gamma', 'item 2', 'item 10']);
  });
  it('sorts numbers either way with nulls last', () => {
    expect(sortRows(rows, 'value', 'desc', acc).map(r => r.value)).toEqual([20, 5, 2, 1, null]);
    expect(sortRows(rows, 'value', 'asc', acc).map(r => r.value)).toEqual([1, 2, 5, 20, null]);
  });
  it('leaves the order alone for an unknown key and never mutates the input', () => {
    const copy = [...rows];
    expect(sortRows(rows, 'nope', 'asc', acc)).toEqual(rows);
    sortRows(rows, 'name', 'desc', acc);
    expect(rows).toEqual(copy);
  });
});
