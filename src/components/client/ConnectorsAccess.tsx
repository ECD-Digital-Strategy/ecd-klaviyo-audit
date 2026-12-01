import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Link2, Loader2, Search, XCircle } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectItemText, SelectTrigger, SelectValue } from '../ui/select';
import {
  clientConnectors,
  type ClientConnectors,
  type ConnectionStanding,
  type ConnectorsBrand,
  ECD_CONNECTORS_URL,
  findConnectorsBrand,
  klaviyoConnectLink,
  linkConnectorsBrand,
  listConnectorsBrands,
  standingLabel,
} from '../../lib/connectors';

/**
 * A client's ECD Connectors brand, with its Klaviyo and Shopify connections there.
 *
 * Existing clients' credentials live in ECD Connectors: Klaviyo is connected on a one-time page someone at the brand
 * signs in on, and the audit reads with short-lived tokens. The client page links the brand (found by website, or
 * picked here) and reports whether it is linked, so the page can show the pasted-key field only to clients that are
 * not (prospects, and companies ECD Connectors doesn't hold).
 */

const NONE = '__none__';

function StandingRow({ label, standing, detail }: { label: string; standing: ConnectionStanding | null | undefined; detail: string | null }) {
  const working = !!standing && !('error' in standing) && standing.state === 'working';
  const attention = !!standing && ('error' in standing || standing.state === 'needs_attention');
  return (
    <div className="flex items-start gap-2">
      {working ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
      ) : attention ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
      ) : (
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-gray-300" />
      )}
      <div className="min-w-0 text-sm">
        <p className="text-gray-900">
          <span className="font-medium">{label}</span>{' '}
          <span className={working ? 'text-emerald-700' : attention ? 'text-amber-700' : 'text-gray-500'}>{standingLabel(standing)}</span>
        </p>
        {detail && <p className="truncate text-xs text-gray-500">{detail}</p>}
        {standing && 'error' in standing && <p className="text-xs text-amber-700">{standing.error}</p>}
      </div>
    </div>
  );
}

export default function ConnectorsAccess({
  clientId,
  onLinkedChange,
  onFlags,
}: {
  clientId: string;
  /** Whether the client is linked to a brand, so the page can hide the pasted-key field. */
  onLinkedChange: (linked: boolean) => void;
  /** Flags the server set because a connection is working. */
  onFlags?: (flags: { klaviyo_connected?: boolean; shopify_connected?: boolean }) => void;
}) {
  const [state, setState] = useState<ClientConnectors | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'find' | 'link' | 'connect' | null>(null);
  const [picking, setPicking] = useState(false);
  const [brands, setBrands] = useState<ConnectorsBrand[] | null>(null);
  const [connectLink, setConnectLink] = useState<{ url: string; expires_at: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Held in refs so a parent passing fresh callbacks each render does not re-run the check.
  const linkedRef = useRef(onLinkedChange);
  const flagsRef = useRef(onFlags);
  linkedRef.current = onLinkedChange;
  flagsRef.current = onFlags;

  const apply = useCallback((next: ClientConnectors) => {
    setState(next);
    linkedRef.current(!!next.linked);
    if (next.flags && Object.keys(next.flags).length) flagsRef.current?.(next.flags);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    clientConnectors(clientId)
      .then(next => { if (!cancelled) apply(next); })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'ECD Connectors could not be reached.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [clientId, apply]);

  const run = async (kind: 'find' | 'link' | 'connect', fn: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ECD Connectors could not be reached.');
    } finally {
      setBusy(null);
    }
  };

  const openPicker = () => run('link', async () => {
    setPicking(true);
    if (!brands) setBrands(await listConnectorsBrands());
  });

  const pick = (value: string) => run('link', async () => {
    apply(await linkConnectorsBrand(clientId, value === NONE ? null : value));
    setConnectLink(null);
    setPicking(false);
  });

  const connectKlaviyo = () => run('connect', async () => {
    const link = await klaviyoConnectLink(clientId);
    setConnectLink(link);
    window.open(link.url, '_blank', 'noopener,noreferrer');
  });

  const copyLink = async () => {
    if (!connectLink) return;
    try {
      await navigator.clipboard.writeText(connectLink.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* denied; the link is shown and selectable */ }
  };

  const linked = state?.linked ?? null;
  const klaviyo = state?.klaviyo ?? null;
  const shopify = state?.shopify ?? null;
  const klaviyoConnected = !!klaviyo && !('error' in klaviyo) && klaviyo.state !== 'not_connected';
  const shopifyDetail = shopify && !('error' in shopify) ? [shopify.name, shopify.shopDomain].filter(Boolean).join(' · ') || null : null;

  return (
    <div className="bg-white rounded-xl p-5 card-shadow space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-900">ECD Connectors</h3>
        <a
          href={ECD_CONNECTORS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-primary hover:underline"
        >
          Open <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
          Checking ECD Connectors…
        </div>
      ) : (
        <>
          {linked ? (
            <p className="text-sm text-gray-700">
              Brand: <span className="font-medium text-gray-900">{linked.brand_name ?? 'unknown brand'}</span>
              {state?.auto_linked && <span className="text-xs text-gray-500"> (found by website)</span>}
            </p>
          ) : (
            <p className="text-xs text-gray-500">
              Not linked to a brand. Klaviyo and Shopify use what is saved here (a pasted key or a store app).
            </p>
          )}

          {state?.note && <p className="text-xs text-amber-700">{state.note}</p>}

          {picking && brands ? (
            <Select value={linked?.brand_id ?? NONE} onValueChange={pick} disabled={busy === 'link'}>
              <SelectTrigger className="h-9 text-sm" aria-label="ECD Connectors brand">
                <SelectValue placeholder="Pick a brand" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>
                  <SelectItemText>No brand (use what is saved here)</SelectItemText>
                </SelectItem>
                {brands.map(b => (
                  <SelectItem key={b.id} value={b.id}>
                    <SelectItemText>{b.name}{b.status === 'archived' ? ' (archived)' : ''}</SelectItemText>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {!linked && (
                <button
                  type="button"
                  onClick={() => run('find', async () => apply(await findConnectorsBrand(clientId)))}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline disabled:opacity-50"
                >
                  {busy === 'find' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Find in ECD Connectors
                </button>
              )}
              <button
                type="button"
                onClick={openPicker}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline disabled:opacity-50"
              >
                {busy === 'link' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                {linked ? 'Change brand' : 'Pick brand'}
              </button>
            </div>
          )}

          {linked && (
            <div className="space-y-3 border-t border-gray-50 pt-3">
              <StandingRow label="Klaviyo" standing={klaviyo} detail={klaviyo && !('error' in klaviyo) ? klaviyo.name : null} />
              <div className="flex flex-wrap items-center gap-3 pl-6">
                <button
                  type="button"
                  onClick={connectKlaviyo}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg gradient-bg px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {busy === 'connect' ? <Loader2 className="h-3 w-3 animate-spin" /> : <ExternalLink className="h-3 w-3" />}
                  {klaviyoConnected ? 'Reconnect Klaviyo' : 'Connect Klaviyo'}
                </button>
                {connectLink && (
                  <button
                    type="button"
                    onClick={copyLink}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copied ? 'Copied' : 'Copy link for the client'}
                  </button>
                )}
              </div>
              {connectLink && (
                <p className="pl-6 text-[11px] leading-relaxed text-gray-500">
                  The link works once, until {new Date(connectLink.expires_at).toLocaleDateString()}. Whoever opens it signs in
                  to Klaviyo and the connection is saved in ECD Connectors. Making a new link withdraws this one.
                </p>
              )}

              <StandingRow label="Shopify" standing={shopify} detail={shopifyDetail} />
              {shopify && !('error' in shopify) && shopify.state !== 'working' && (
                <p className="pl-6 text-xs text-gray-500">
                  This client's store is connected in ECD Connectors, not here.{' '}
                  <a href={ECD_CONNECTORS_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-primary hover:underline">
                    {shopify.state === 'needs_attention' ? 'Reconnect it there' : 'Connect it there'}
                  </a>
                  .
                </p>
              )}
            </div>
          )}
        </>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
