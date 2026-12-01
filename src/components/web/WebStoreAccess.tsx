import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Info, Loader2, RefreshCw, Store } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { ECD_CONNECTORS_URL } from '../../lib/connectors';
import HoverTooltip from '../ui/HoverTooltip';
import BrandedCheckbox from '../ui/BrandedCheckbox';

/**
 * Store access for a web audit.
 *
 * Checks the connection the moment the step opens, because the answer decides
 * what the audit can contain and finding out after the fact is too late. When
 * there is no connection it offers the two real routes rather than a dead end,
 * and lets the audit go ahead without one on an explicit decision.
 */

/** The redirect Shopify sends the merchant back to. Registered on the app itself,
 *  so it has to be exactly this and it is the same for every client. */
/** What Shopify calls the App URL. Where staff use the tool, not the callback. */
function appUrl(): string {
  return `${window.location.origin}/`;
}

function callbackUrl(): string {
  const base = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '');
  return `${base}/functions/v1/shopify_oauth_callback`;
}

const DEV_DASHBOARD_APPS = 'https://dev.shopify.com/dashboard/129438360/apps';

/**
 * The scopes to install with, copied from the promo calendar app's list
 * (promo-calendar lib/integrations/shopify-oauth.ts) and kept in its order.
 *
 * Deliberately identical: a store connected here and a store connected there
 * should end up with the same access, or the audit's own behaviour would depend
 * on which route somebody happened to take. It is also cheaper to ask for a
 * scope now than to add one later, because adding one means going back to every
 * store and reinstalling.
 *
 * Except read_all_orders: Shopify grants it per app, only after a request in
 * the Partner Dashboard, and the Dev Dashboard refuses to save a scope list that
 * contains it ("Contains invalid scopes: read_all_orders", Oct 5). Every client
 * gets its own app, so it is left out here; the audit reads the 60 days Shopify
 * allows and says so in the report.
 */
const SHOPIFY_SCOPES = [
  'read_analytics',
  'read_customers',
  'read_channels',
  'read_price_rules',
  'read_discounts',
  'read_inventory',
  'read_marketing_integrated_campaigns',
  'read_marketing_events',
  'read_orders',
  'read_product_listings',
  'read_products',
  'read_publications',
  'read_reports',
];
const SCOPE_PARAM = SHOPIFY_SCOPES.join(',');

/** A value that exists to be pasted into Shopify, with the copy button on it. */
function CopyBox({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-gray-400">{label}</p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded border border-gray-200 bg-white px-2 py-1.5 text-[11px] leading-relaxed text-gray-700">
          {value}
        </code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setDone(true);
              setTimeout(() => setDone(false), 2000);
            } catch { /* denied; the text is selectable */ }
          }}
          aria-label={`Copy ${label}`}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
        >
          {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {done ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** Why an install stopped, in words, from the reason the callback recorded. */
const INSTALL_FAILURE_TEXT: Record<string, string> = {
  expired: 'it was not approved within 30 minutes',
  shop_mismatch: 'Shopify came back with a different store than the one entered',
  bad_signature: "the Client secret does not match this app's",
  exchange_failed: 'Shopify would not hand over the access token',
  verify_failed: 'the new token could not read the store',
  shop_taken: 'this store is already connected to another client',
  opened_app_instead_of_callback:
    "Shopify opened the app instead of coming back here. Check the Allowed redirection URL in the app's Configuration",
  not_started_here: 'Shopify opened the app, but no install for that store was started here',
  already_used: 'that approval link was already used',
  unknown_state: 'that approval link is not one we started',
  bad_request: 'Shopify came back without the details needed',
  server_error: 'something went wrong on our side',
};

function failureText(reason?: string | null): string {
  if (!reason) return '';
  return INSTALL_FAILURE_TEXT[reason] ?? reason.replace(/_/g, ' ');
}

/** Where Shopify should bring someone back to: this wizard, on this client. */
function resumePath(clientId: string): string {
  return `/audits/new?resume_web=${encodeURIComponent(clientId)}`;
}

type PendingInstall = { shop_domain: string; started_at: string; finished: boolean; failed_reason: string | null };

type CheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'connected'; shopName: string; shopDomain: string; warnings: string[] }
  /** Held in ECD Connectors for the brand on this website, but not linked to this client yet. */
  | { status: 'promo_found'; shopName: string }
  | { status: 'none'; message: string };

export type WebStoreAccessProps = {
  /** Empty until the client record exists; connecting creates it first. */
  clientId: string;
  companyName: string;
  websiteUrl: string;
  shopDomain: string;
  onShopDomainChange: (value: string) => void;
  /** True when the domain was read from the live storefront rather than guessed. */
  domainVerified?: boolean;
  /** Creates or finds the client record, returning its id. */
  ensureClient: () => Promise<string>;
  /** Whether a usable connection exists, so the wizard can gate on it. */
  onConnectedChange: (connected: boolean) => void;
  /** True while the store connection is still being checked, so the wizard can
   *  hold Continue rather than let someone step past a verdict that has not
   *  arrived. Pass a stable setter: this fires on every change of the check. */
  onCheckingChange?: (checking: boolean) => void;
  /** Set when the user decides to run without store data. */
  proceedWithoutStore: boolean;
  onProceedWithoutStoreChange: (value: boolean) => void;
};

export default function WebStoreAccess({
  clientId,
  companyName,
  websiteUrl,
  shopDomain,
  onShopDomainChange,
  domainVerified = false,
  ensureClient,
  onConnectedChange,
  onCheckingChange,
  proceedWithoutStore,
  onProceedWithoutStoreChange,
}: WebStoreAccessProps) {
  const [check, setCheck] = useState<CheckState>({ status: 'idle' });
  const [mode, setMode] = useState<'none' | 'here'>('none');
  const [appClientId, setAppClientId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const [installOutcome, setInstallOutcome] = useState<{ ok: boolean; reason?: string } | null>(null);
  // An install started earlier for this client that has not finished, so
  // coming back to the step shows where it got to instead of an empty form.
  const [pendingInstall, setPendingInstall] = useState<PendingInstall | null>(null);
  const [resuming, setResuming] = useState(false);

  const loadPendingInstall = useCallback(async (id: string) => {
    if (!id) {
      setPendingInstall(null);
      return;
    }
    try {
      const { data } = await supabase.functions.invoke<{ ok?: boolean; install?: PendingInstall | null }>(
        'shopify_oauth_start',
        { body: { action: 'status', client_id: id } },
      );
      setPendingInstall(data?.ok && data.install && !data.install.finished ? data.install : null);
    } catch {
      setPendingInstall(null);
    }
  }, []);

  /** Does ECD Connectors hold a store for the one brand on this website? Returns the shop name if so.
   *  Needs no client record, so it is safe to run on a bare check. */
  const probePromo = useCallback(async (): Promise<string | null> => {
    const domain = shopDomain.trim();
    if (!websiteUrl.trim()) return null;
    try {
      const { data } = await supabase.functions.invoke<{
        ok?: boolean;
        shop?: { name?: string | null; domain?: string | null } | null;
      }>('shopify_test_connection', {
        body: { shopDomain: domain, useInstalledApp: true, websiteUrl },
      });
      return data?.ok ? (data.shop?.name || data.shop?.domain || domain) : null;
    } catch {
      return null;
    }
  }, [shopDomain, websiteUrl]);

  const runCheck = useCallback(async (id: string) => {
    if (!id) {
      // No client record yet, so nothing can be saved against one. ECD
      // Connectors is still worth asking: the company may already be connected
      // there, and answering "no store" without checking would send someone off
      // to set up an app they do not need.
      onConnectedChange(false);
      setCheck({ status: 'checking' });
      const promo = await probePromo();
      setCheck(promo
        ? { status: 'promo_found', shopName: promo }
        : { status: 'none', message: 'No store connected for this client yet.' });
      return;
    }
    setCheck({ status: 'checking' });
    try {
      const { data, error } = await supabase.functions.invoke<{
        ok?: boolean;
        shop?: { name?: string | null; domain?: string | null } | null;
        warnings?: string[];
        error?: { message?: string } | null;
      }>('shopify_test_connection', { body: { auditClientId: id } });

      if (error || !data?.ok) {
        onConnectedChange(false);
        // Before calling it a dead end: does ECD Connectors already hold this
        // store? If so it only needs linking, not setting up.
        const promo = await probePromo();
        if (promo) {
          setCheck({ status: 'promo_found', shopName: promo });
          return;
        }
        setCheck({ status: 'none', message: data?.error?.message || 'No store connected for this client yet.' });
        return;
      }
      setCheck({
        status: 'connected',
        shopName: data.shop?.name || data.shop?.domain || 'the store',
        shopDomain: data.shop?.domain || '',
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      });
      onConnectedChange(true);
    } catch {
      setCheck({ status: 'none', message: 'Could not reach Shopify to check the connection.' });
      onConnectedChange(false);
    }
  }, [onConnectedChange, probePromo]);

  // Tell the wizard while a check is in flight, so Continue can wait for the
  // verdict instead of letting someone move on before it lands.
  useEffect(() => {
    onCheckingChange?.(check.status === 'checking');
  }, [check.status, onCheckingChange]);

  // Check on open, and again whenever the client changes. The ref stops a second
  // run for the same client when the parent re-renders.
  const checkedFor = useRef<string | null>(null);
  useEffect(() => {
    if (checkedFor.current === clientId) return;
    checkedFor.current = clientId;
    void runCheck(clientId);
    void loadPendingInstall(clientId);
  }, [clientId, runCheck, loadPendingInstall]);

  // A working connection makes any earlier unfinished install irrelevant.
  useEffect(() => {
    if (check.status === 'connected') setPendingInstall(null);
  }, [check.status]);

  // Shopify sends the merchant back here after the consent screen.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('shopify_install');
    if (!outcome) return;
    setInstallOutcome({ ok: outcome === 'ok', reason: params.get('reason') ?? undefined });
    // Clear it so a refresh does not replay the banner.
    params.delete('shopify_install');
    params.delete('reason');
    params.delete('shop');
    params.delete('shop_name');
    const qs = params.toString();
    // Keep the router's state on the entry: it is what keeps the wizard a popup.
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''));
    if (outcome === 'ok') {
      checkedFor.current = null; // force a re-check with the new connection
    }
  }, []);

  const [linking, setLinking] = useState(false);

  const linkPromoConnection = async () => {
    setLinking(true);
    setStartError('');
    try {
      const id = clientId || (await ensureClient());
      const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: { message?: string } | null }>(
        'shopify_connect_client',
        { body: { client_id: id, shop_domain: shopDomain.trim(), use_installed_app: true, website_url: websiteUrl } },
      );
      if (error || !data?.ok) {
        setStartError(data?.error?.message || 'Could not link the ECD Connectors store.');
        return;
      }
      checkedFor.current = null;
      await runCheck(id);
    } catch (e) {
      setStartError(e instanceof Error ? e.message : 'Could not link the connection.');
    } finally {
      setLinking(false);
    }
  };

  /**
   * Save and connect: save the app and check the store first, and only go to
   * Shopify when the store owner really has to approve.
   *
   * A store in ECD's own Shopify organization connects straight from the
   * Client ID and secret, no install page at all. Anything else needs the
   * owner's approval, so the credentials are saved with the started install
   * (Finish connecting can pick it up later without retyping) and Shopify
   * brings the owner back to this same step afterwards.
   */
  const startInstall = async () => {
    setStartError('');
    if (!appClientId.trim() || !appSecret.trim()) {
      setStartError('Enter the app Client ID and Client secret from the Dev Dashboard.');
      return;
    }
    if (!shopDomain.trim()) {
      setStartError('Enter the store\'s .myshopify.com domain.');
      return;
    }
    setStarting(true);
    try {
      // The token has to belong to a client record, so make sure one exists
      // before handing control to Shopify. Coming back to nothing to attach the
      // token to would waste the merchant's approval.
      const id = clientId || (await ensureClient());

      // 1. Save and check: works whenever the store is in ECD's organization.
      const direct = await supabase.functions
        .invoke<{ ok?: boolean }>('shopify_connect_client', {
          body: {
            client_id: id,
            shop_domain: shopDomain.trim(),
            shopify_client_id: appClientId.trim(),
            shopify_client_secret: appSecret.trim(),
            website_url: websiteUrl,
          },
        })
        .catch(() => null);
      if (direct?.data?.ok) {
        setStarting(false);
        checkedFor.current = null;
        await runCheck(id);
        return;
      }

      // 2. Otherwise the owner approves in Shopify.
      const { data, error } = await supabase.functions.invoke<{
        ok?: boolean;
        authorize_url?: string;
        error?: { message?: string } | null;
      }>('shopify_oauth_start', {
        body: {
          client_id: id,
          shop_domain: shopDomain.trim(),
          app_client_id: appClientId.trim(),
          app_client_secret: appSecret.trim(),
          return_path: resumePath(id),
        },
      });
      if (error || !data?.ok || !data.authorize_url) {
        setStartError(data?.error?.message || 'Could not start the install.');
        setStarting(false);
        return;
      }
      // Full navigation, not a popup: Shopify's consent screen refuses to be
      // framed and popup blockers are unhelpful about it.
      window.location.href = data.authorize_url;
    } catch (e) {
      setStartError(e instanceof Error ? e.message : 'Could not start the install.');
      setStarting(false);
    }
  };


  /** Pick up the unfinished install from its saved credentials. */
  const resumeInstall = async () => {
    if (!clientId) return;
    setResuming(true);
    setStartError('');
    try {
      const { data } = await supabase.functions.invoke<{ ok?: boolean; authorize_url?: string; error?: { message?: string } | null }>(
        'shopify_oauth_start',
        { body: { action: 'resume', client_id: clientId, return_path: resumePath(clientId) } },
      );
      if (!data?.ok || !data.authorize_url) {
        setStartError(data?.error?.message || 'Could not pick the install back up.');
        setResuming(false);
        return;
      }
      window.location.href = data.authorize_url;
    } catch (e) {
      setStartError(e instanceof Error ? e.message : 'Could not pick the install back up.');
      setResuming(false);
    }
  };

  const appName = `${companyName || 'Client Name'} - ECD Web Audit`;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Shopify store access</h3>
          <p className="mt-0.5 text-xs text-gray-500">
            Powers the performance section: revenue, orders, AOV, repeat rate and best sellers.
          </p>
        </div>
        {check.status !== 'checking' && (
          <button
            type="button"
            onClick={() => {
              void runCheck(clientId);
              void loadPendingInstall(clientId);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Re-check
          </button>
        )}
      </div>

      {installOutcome && (
        <div
          className={
            installOutcome.ok
              ? 'rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800'
              : 'rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700'
          }
        >
          {installOutcome.ok
            ? 'Store connected. The install came back successfully.'
            : `The install did not finish${installOutcome.reason ? `: ${failureText(installOutcome.reason)}` : ''}. The app details are saved, so you can finish connecting without entering them again.`}
        </div>
      )}

      {check.status === 'checking' && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-600">
          <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
          Checking the store connection…
        </div>
      )}

      {check.status === 'connected' && (
        <div className="space-y-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div className="min-w-0 text-sm text-emerald-800">
              <span className="font-medium">Connected to {check.shopName}.</span>{' '}
              The performance section will be included.
            </div>
          </div>
          {check.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <p className="font-semibold">Connected, but some data is out of reach:</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {check.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
              <p className="mt-2">
                Add the missing scopes to the app and reinstall it on the store to fill these in. The audit runs either way.
              </p>
            </div>
          )}
        </div>
      )}

      {check.status === 'promo_found' && (
        <div className="space-y-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-brand-primary/20 bg-brand-primary/[0.04] px-4 py-3">
            <Store className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" />
            <div className="min-w-0 text-sm text-gray-700">
              <span className="font-medium text-gray-900">{check.shopName} is already connected in ECD Connectors.</span>{' '}
              Link this client to its ECD Connectors brand and the audit reads the store from there.
            </div>
          </div>
          {startError && <p className="text-sm text-red-600">{startError}</p>}
          <button
            type="button"
            onClick={linkPromoConnection}
            disabled={linking}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg gradient-bg px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {linking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {linking ? 'Linking…' : 'Use this connection'}
          </button>
        </div>
      )}

      {check.status === 'none' && (
        <div className="space-y-3">
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-100 bg-amber-50 px-4 py-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 text-sm text-amber-800">
              <span className="font-medium">No store connected.</span> Without it the audit still reviews the
              storefront, but the performance section is left out entirely.
            </div>
          </div>

          {/* An install started earlier for this client: pick it up rather than
              starting over. */}
          {pendingInstall && (
            <div className="space-y-2 rounded-xl border border-brand-primary/20 bg-brand-primary/[0.04] p-4">
              <div className="flex items-start gap-2.5">
                <Store className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" />
                <div className="min-w-0 text-sm text-gray-700">
                  <p className="font-medium text-gray-900">
                    Install on {pendingInstall.shop_domain} started{' '}
                    {new Date(pendingInstall.started_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    , not finished yet.
                  </p>
                  <p className="mt-0.5 text-xs text-gray-600">
                    {pendingInstall.failed_reason
                      ? `It stopped because ${failureText(pendingInstall.failed_reason)}.`
                      : 'Shopify never came back with the approval.'}{' '}
                    If the app is installed on the store now, Finish connecting completes it with the saved details.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 pl-6">
                <button
                  type="button"
                  onClick={resumeInstall}
                  disabled={resuming}
                  className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg gradient-bg px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {resuming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {resuming ? 'Opening Shopify…' : 'Finish connecting'}
                </button>
                <span className="text-xs text-gray-500">Opens Shopify to confirm, then straight back here.</span>
              </div>
            </div>
          )}

          {/* Two real routes, in the order you would normally take them. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Option 1</p>
              <p className="mt-1 text-sm font-semibold text-gray-900">Connect in ECD Connectors</p>
              <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
                Best for an existing client. Connect the store there once and every ECD tool can read it, including this
                one. Come back and hit Re-check.
              </p>
              <a
                href={ECD_CONNECTORS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline"
              >
                Open ECD Connectors
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Option 2</p>
              <p className="mt-1 text-sm font-semibold text-gray-900">Connect here</p>
              <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
                Best for a prospect not in ECD Connectors. Installs its own app on their store, just for the audit.
              </p>
              <button
                type="button"
                onClick={() => setMode(mode === 'here' ? 'none' : 'here')}
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline"
              >
                {mode === 'here' ? 'Hide the steps' : 'Set it up here'}
              </button>
            </div>
          </div>

          {mode === 'here' && !proceedWithoutStore && (
            <div className="space-y-4 rounded-xl border border-brand-primary/20 bg-brand-primary/[0.03] p-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Create the app, then install it</p>
                <p className="mt-1 text-xs text-gray-600">
                  Shopify retired pasteable tokens, and the credentials shortcut only works on stores inside our own
                  Shopify organization. For a prospect the app has to be installed on their store, which is what this does.
                </p>
              </div>

              {/* The same six steps as the promo calendar's setup guide, so whichever
                  tool somebody sets a store up in, the process is the one they
                  already know. */}
              <ol className="space-y-3.5 text-sm text-gray-700">
                <li>
                  <p className="font-medium text-gray-900">1. Open the Dev Dashboard and create the app</p>
                  <a
                    href={DEV_DASHBOARD_APPS}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:underline"
                  >
                    Open ECD's apps <ExternalLink className="h-3 w-3" />
                  </a>
                  <p className="mt-1 text-xs text-gray-600">Click <span className="text-gray-900">Develop App</span>.</p>
                </li>

                <li>
                  <p className="font-medium text-gray-900">2. Name it after the client</p>
                  <div className="mt-1.5">
                    <CopyBox value={appName} label="Suggested name" />
                  </div>
                  <p className="mt-1 text-xs text-gray-400">Only a suggestion, any name works.</p>
                </li>

                <li>
                  <p className="font-medium text-gray-900">3. Set the app URL and redirect URL</p>
                  <p className="mt-1 text-xs text-gray-600">Under <span className="text-gray-900">Configuration</span>:</p>
                  <div className="mt-1.5 space-y-2">
                    <CopyBox value={appUrl()} label="App URL" />
                    <CopyBox value={callbackUrl()} label="Allowed redirection URL" />
                  </div>
                </li>

                <li>
                  <p className="font-medium text-gray-900">4. Add every scope</p>
                  <p className="mt-1 text-xs text-gray-600">
                    Paste the whole list into the app's access scopes. All of them are required.
                  </p>
                  <div className="mt-1.5">
                    <CopyBox value={SCOPE_PARAM} label="Access scopes" />
                  </div>
                </li>

                <li>
                  <p className="font-medium text-gray-900">5. Release the version</p>
                  <p className="mt-1 text-xs text-gray-600">
                    Save, then <span className="text-gray-900">Release</span> so the configuration is the active
                    version. An unreleased change is not what the store installs.
                  </p>
                </li>

                <li>
                  <p className="font-medium text-gray-900">6. Copy the Client ID and Secret back here</p>
                  <p className="mt-1 text-xs text-gray-600">
                    <span className="text-gray-900">Settings, then Credentials</span> in the app. Paste both below and
                    press <span className="text-gray-900">Save and connect</span>.
                  </p>
                </li>
              </ol>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700">Store domain</label>
                  <input
                    type="text"
                    value={shopDomain}
                    onChange={e => onShopDomainChange(e.target.value)}
                    placeholder="their-store.myshopify.com"
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary/20"
                  />
                  <p className={domainVerified ? "mt-1 text-[11px] text-emerald-600" : "mt-1 text-[11px] text-amber-600"}>
                    {domainVerified
                      ? "Read from the live storefront, so this is the real one."
                      : "Guessed from the website. Check it against the store before installing."}
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700">Client ID</label>
                  <input
                    type="text"
                    value={appClientId}
                    onChange={e => setAppClientId(e.target.value)}
                    placeholder="e.g. 97291692e4cd7addba0f…"
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 font-mono text-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary/20"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-gray-700">Client secret</label>
                  <input
                    type="password"
                    value={appSecret}
                    onChange={e => setAppSecret(e.target.value)}
                    placeholder="shpss_…"
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 font-mono text-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary/20"
                  />
                  <p className="mt-1 text-[11px] text-gray-400">
                    Stored encrypted, and only used to complete the install and read the store.
                  </p>
                </div>
              </div>

              {startError && <p className="text-sm text-red-600">{startError}</p>}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={startInstall}
                  disabled={starting}
                  className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg gradient-bg px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Store className="h-4 w-4" />}
                  {starting ? 'Checking the store…' : 'Save and connect'}
                </button>
                <p className="text-xs text-gray-500">
                  Saves the app and checks the store. If the owner has to approve, it opens Shopify and comes back to
                  this step.
                </p>
              </div>
            </div>
          )}

          {/* The way past, on purpose rather than by accident. */}
          <div className="flex items-center gap-2.5 rounded-lg border border-gray-200 px-4 py-3">
            <label className="flex cursor-pointer items-center gap-2.5">
              <BrandedCheckbox
                checked={proceedWithoutStore}
                onChange={checked => {
                  onProceedWithoutStoreChange(checked);
                  // Collapse the steps too, so the toggle label matches what is
                  // actually on screen when the box is unticked again.
                  if (checked) setMode('none');
                }}
                aria-label="Run the audit without store data"
              />
              <span className="text-sm text-gray-700">Run the audit without store data.</span>
            </label>
            {/* The consequence sits behind an icon rather than a second sentence:
                it matters at the moment of ticking and nowhere else. */}
            <HoverTooltip
              label="What this leaves out"
              description="The storefront review, findings and roadmap all run as normal. The performance section is dropped entirely: no revenue, orders, AOV, repeat rate, best sellers or basket analysis, and no pricing evidence from the store's own numbers."
            >
              <Info className="h-3.5 w-3.5 shrink-0 text-gray-400 transition-colors hover:text-brand-primary" />
            </HoverTooltip>
          </div>
        </div>
      )}

      {websiteUrl.trim() === '' && (
        <p className="text-xs text-gray-400">Enter the website above and the store domain will be guessed for you.</p>
      )}
    </div>
  );
}
