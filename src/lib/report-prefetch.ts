import { supabase } from './supabase';

/**
 * A client opening their report link waits on two things: the report's code
 * (two rounds of files) and its data (the audit_public function). They used to
 * run one after the other, because the data request lived in the report's own
 * code. Measured 2026-11-30 in a visible tab: code done at ~2.0s, data asked
 * for at 2.0s, back at 4.7s. Starting the data request as the app boots, before
 * any report code has loaded, runs the two side by side.
 *
 * The page then takes this request instead of making its own. Taken once: a
 * second load of the same report (a retry, or React's development double-run)
 * asks again normally.
 */

/** The one way the report's data is asked for, early or not. */
export function invokeAuditPublic(token: string, preview: boolean) {
  return supabase.functions.invoke('audit_public', { body: { token, preview } });
}

type Invoke = ReturnType<typeof invokeAuditPublic>;

let pending: { token: string; preview: boolean; request: Invoke } | null = null;

function isPreview(): boolean {
  return new URLSearchParams(window.location.search).has('preview');
}

export function prefetchPublicReport(): void {
  if (typeof window === 'undefined') return;
  const match = window.location.pathname.match(/^\/report\/([^/?#]+)\/?$/);
  if (!match) return;
  const token = decodeURIComponent(match[1]);
  const preview = isPreview();
  const request = invokeAuditPublic(token, preview);
  // An unhandled rejection here would be noise: the page handles the result.
  request.catch(() => {});
  pending = { token, preview, request };
}

/** The request started at boot for this report, if there is one. */
export function takePrefetchedPublicReport(token: string, preview: boolean): Invoke | null {
  if (!pending || pending.token !== token || pending.preview !== preview) return null;
  const { request } = pending;
  pending = null;
  return request;
}
