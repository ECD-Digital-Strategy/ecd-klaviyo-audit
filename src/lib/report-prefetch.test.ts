/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('./supabase', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));

import { prefetchPublicReport, takePrefetchedPublicReport } from './report-prefetch';

function at(url: string) {
  const u = new URL(url, 'https://audit.example.com');
  vi.stubGlobal('window', { location: { pathname: u.pathname, search: u.search } });
}

afterEach(() => {
  invoke.mockReset();
  vi.unstubAllGlobals();
});

describe('report prefetch', () => {
  it('asks for a report link\'s data at boot and hands that request to the page once', () => {
    const request = Promise.resolve({ data: { audit: {} }, error: null });
    invoke.mockReturnValue(request);
    at('/report/abc123');
    prefetchPublicReport();
    expect(invoke).toHaveBeenCalledWith('audit_public', { body: { token: 'abc123', preview: false } });
    expect(takePrefetchedPublicReport('abc123', false)).toBe(request);
    // Taken: a retry asks again.
    expect(takePrefetchedPublicReport('abc123', false)).toBeNull();
  });

  it('keeps the preview flag and does not hand over a request for a different report', () => {
    invoke.mockReturnValue(Promise.resolve({ data: null, error: null }));
    at('/report/abc123?preview=1');
    prefetchPublicReport();
    expect(invoke).toHaveBeenCalledWith('audit_public', { body: { token: 'abc123', preview: true } });
    expect(takePrefetchedPublicReport('other', true)).toBeNull();
    expect(takePrefetchedPublicReport('abc123', false)).toBeNull();
    expect(takePrefetchedPublicReport('abc123', true)).not.toBeNull();
  });

  it('does nothing on any other page', () => {
    for (const path of ['/', '/audits/abc', '/proposal/abc', '/report/']) {
      at(path);
      prefetchPublicReport();
    }
    expect(invoke).not.toHaveBeenCalled();
  });
});
