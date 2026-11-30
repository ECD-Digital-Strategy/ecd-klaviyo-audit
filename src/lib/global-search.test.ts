/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));

import { parseRecordNumber, rankByPrefix } from './global-search';

describe('parseRecordNumber', () => {
  it('reads the numbers people type', () => {
    expect(parseRecordNumber('ECD-0099', 'ecd')).toBe(99);
    expect(parseRecordNumber('ecd 99', 'ecd')).toBe(99);
    expect(parseRecordNumber('99', 'ecd')).toBe(99);
    expect(parseRecordNumber('DOC-0019', 'doc')).toBe(19);
  });
  it('ignores words and the other prefix', () => {
    expect(parseRecordNumber('retainer', 'ecd')).toBeNull();
    expect(parseRecordNumber('DOC-12', 'ecd')).toBeNull();
    expect(parseRecordNumber('lane 201', 'ecd')).toBeNull();
  });
});

describe('rankByPrefix', () => {
  it('puts names starting with the query first, then word starts, keeping order otherwise', () => {
    const names = ['everlane', 'Outerknown', 'Lane 201', 'The Lane Shop', 'plane'];
    expect(rankByPrefix(names, 'lane', n => n)).toEqual(['Lane 201', 'The Lane Shop', 'everlane', 'Outerknown', 'plane']);
  });
});
