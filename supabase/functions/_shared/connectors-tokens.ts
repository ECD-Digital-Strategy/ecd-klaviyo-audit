// Klaviyo and Shopify access for a client's ECD Connectors brand: short-lived tokens, the connection's standing, and
// the one-time page where someone at the brand connects Klaviyo.
//
// What it is for: existing clients' Klaviyo and Shopify credentials live in ECD Connectors, in one place. This module
// asks ECD Connectors' data API for them (client-credentials.ts decides when):
//   GET  /api/v1/brands                                   every brand, with its website and its connections
//   POST /api/v1/brands/<id>/klaviyo/token[?require=..]   { access_token, token_type, expires_at, account_id, scopes }
//   POST /api/v1/brands/<id>/shopify/token[?require=..]   { access_token, shop_domain, scopes, api_version, expires_at|null }
//   POST /api/v1/brands/<id>/klaviyo/connect-links        { url, expires_at }
//   GET  /api/v1/brands/<id>/{klaviyo,shopify}/connection { connection: { state, status, accountName|storeName, ... } }
// What it is never for: storing a token anywhere but this isolate's memory, logging one, or writing to ECD Connectors
// beyond making a connect link. Settings, read like the app's other secrets (env var first, then app_secrets):
//   ecd_connectors_api_url  (ECD_CONNECTORS_API_URL; optional, defaults to https://connectors.ecdigitalstrategy.com)
//   ecd_connectors_api_key  (ECD_CONNECTORS_API_KEY; the same key Fireflies uses, with the klaviyo.token,
//                            klaviyo.connect_link and shopify.token scopes)
// Without a key every call throws (reason not_configured).
//
// TWIN: the Hub (ecd-crm-migration) holds the module this was copied from, supabase/functions/_shared/
// connectors-tokens.ts, and peitho a copy of that. This one differs on purpose: its settings come from getSecret, a
// brand is named by its ECD Connectors id (clients.connectors_brand_id) rather than found by clientTrackerId, and it
// adds the connect link, the connection's standing and matching by website. Carry a fix to the token handling across.
//
// MATCHING (matchBrandByWebsite). A client matches the one brand whose website has the same host as the client's
// website_url (lowercase, no scheme, no www., no path or port). Two brands on one host, or none, is no match. A name
// never matches.
//
// THE KLAVIYO HEADER. token_type is "Bearer" for an OAuth connection and "Klaviyo-API-Key" for a connection that still
// holds an imported private key, so Klaviyo's Authorization header is `${token_type} ${access_token}`
// (klaviyoAuthHeader). Any other token_type is refused rather than guessed.
//
// CACHES, per isolate: the brand list for 5 minutes; a token per brand and connector until 5 minutes before its
// expires_at, and never longer than 30 minutes (a Shopify token with no expiry is kept 30 minutes), so a disconnect in
// ECD Connectors reaches this app within half an hour. A cached token serves a later call only if its scopes cover
// what that call requires. dropToken() forgets one when the service it was sent to rejects it.
//
// ERRORS are ConnectorsTokenError with a reason and a plain-words message a person can act on:
//   not_configured      no ECD Connectors key here
//   no_brand            the linked brand is not in ECD Connectors (any more)
//   not_connected       404: the brand has no such connection
//   scopes_not_granted  409: the connection lacks scopes the call requires (missing lists them)
//   needs_reconnect     409: the connection's grant is broken; a person reconnects it in ECD Connectors
//   busy                409: ECD Connectors is refreshing the token; retried twice after Retry-After (at most 10 s each)
//   forbidden           401/403: this app's key lacks the scope for the call
//   unavailable         network, 429 or 5xx three times, or an answer that makes no sense
import { getSecret } from "./app-secrets.ts";

export type Connector = "klaviyo" | "shopify";
export type Connection = { connector: string; status: string; account?: string | null; [field: string]: unknown };
export type Brand = { id: string; name: string; status: string; website: string | null; clientTrackerId: string | null; connections: Connection[] };
export type KlaviyoToken = { access_token: string; token_type: string; expires_at: string; account_id: string; scopes: string[] };
export type ShopifyToken = { access_token: string; shop_domain: string; scopes: string[]; api_version: string; expires_at: string | null };
export type ConnectLink = { url: string; expires_at: string };
export type ConnectionState = "working" | "needs_attention" | "not_connected";
/** A connection at a glance. Never a token. */
export type ConnectionStanding = {
  state: ConnectionState;
  status: string | null;
  /** Klaviyo's account name, or the Shopify store's name. */
  name: string | null;
  /** Shopify only: the store's myshopify domain. */
  shopDomain: string | null;
  scopes: string[];
};

export type TokenReason = "not_configured" | "no_brand" | "not_connected" | "scopes_not_granted" | "needs_reconnect" | "busy" | "forbidden" | "unavailable";

// ECD Connectors' public address. A setting (ECD_CONNECTORS_API_URL) overrides it, for a test instance.
export const ECD_CONNECTORS_DEFAULT_URL = "https://connectors.ecdigitalstrategy.com";

const BRANDS_MS = 5 * 60_000;
const EARLY_MS = 5 * 60_000; // a token is dropped this long before it expires
const TOKEN_CAP_MS = 30 * 60_000;
const BUSY_RETRIES = 2;
const BUSY_WAIT_CAP_MS = 10_000;
const LABEL: Record<Connector, string> = { klaviyo: "Klaviyo", shopify: "Shopify" };
const SCOPE: Record<Connector, string> = { klaviyo: "klaviyo.token", shopify: "shopify.token" };

export class ConnectorsTokenError extends Error {
  reason: TokenReason;
  connector: Connector | null;
  missing: string[];
  constructor(reason: TokenReason, connector: Connector | null, message: string, missing: string[] = []) {
    super(message);
    this.name = "ConnectorsTokenError";
    this.reason = reason;
    this.connector = connector;
    this.missing = missing;
  }
}

// The words for each reason. brand is the brand's name in ECD Connectors when known.
export function reasonMessage(reason: TokenReason, connector: Connector | null, brand: string | null, missing: string[] = [], detail = ""): string {
  const what = connector ? LABEL[connector] : "ECD Connectors";
  const whose = brand ? `${brand}'s ${what}` : `this client's ${what}`;
  switch (reason) {
    case "not_configured":
      return "ECD Connectors has no API key here yet: set ecd_connectors_api_key (or ECD_CONNECTORS_API_KEY). Existing clients' Klaviyo and Shopify access comes from ECD Connectors.";
    case "no_brand":
      return "This client's ECD Connectors brand is not in ECD Connectors any more. Pick its brand again on the client page.";
    case "not_connected":
      return `${what} is not connected for ${brand ?? "this client"} in ECD Connectors. Connect ${what} there.`;
    case "scopes_not_granted":
      return `${whose} connection in ECD Connectors doesn't grant ${missing.length ? missing.join(", ") : "the access this needs"}. Reconnect ${what} in ECD Connectors and approve ${missing.length === 1 ? "it" : "them"}.`;
    case "needs_reconnect":
      return `${whose} connection in ECD Connectors needs reconnecting. Reconnect ${what} in ECD Connectors.`;
    case "busy":
      return `ECD Connectors is busy refreshing ${whose} token. Try again in a minute.`;
    case "forbidden":
      return `ECD Connectors refused this app's key${connector ? `: it needs the ${SCOPE[connector]} scope` : ""}${detail ? ` (${detail})` : ""}.`;
    case "unavailable":
      return `ECD Connectors didn't answer${detail ? ` (${detail})` : ""}. Try again in a few minutes.`;
  }
}

// ---------------------------------------------------------------- matching

/** A website's host for matching: lowercase, no scheme, no www., no path, query or port. "" when there is none. */
export function normalizeHost(website: string | null | undefined): string {
  return String(website ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

/** The one brand on this website's host, or null when none or several are. Archived brands never match. */
export function matchBrandByWebsite(website: string | null | undefined, list: Brand[]): Brand | null {
  const host = normalizeHost(website);
  if (!host || !host.includes(".")) return null;
  const found = list.filter((b) => b.status !== "archived" && normalizeHost(b.website) === host);
  return found.length === 1 ? found[0] : null;
}

/** The brand holds a connection of this kind (working or not); a disconnected one does not count. */
export function holdsConnection(brand: Brand | null, connector: Connector): boolean {
  return !!brand?.connections.some((x) => x.connector === connector && x.status !== "disconnected");
}

// ---------------------------------------------------------------- the client
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Cached = { token: KlaviyoToken | ShopifyToken; scopes: string[]; until: number };
export type TokensClient = {
  url: string;
  key: string;
  fetch: Fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  brands: { at: number; list: Brand[] } | null;
  tokens: Map<string, Cached>;
};

/** A setting, or "" when it is not set anywhere. */
async function setting(name: string): Promise<string> {
  try {
    return (await getSecret(name)).trim();
  } catch {
    return "";
  }
}

/** Whether an ECD Connectors key is set here. */
export async function tokensConfigured(read: (name: string) => Promise<string> = setting): Promise<boolean> {
  return !!(await read("ecd_connectors_api_key"));
}

// A client with its own caches, or not_configured when the key is missing.
export function tokensClient(config: { url?: string | null; key?: string | null }, fetchImpl: Fetch = (u, i) => fetch(u, i),
                             opts: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): TokensClient {
  const url = ((config.url ?? "").trim() || ECD_CONNECTORS_DEFAULT_URL).replace(/\/+$/, "");
  const key = (config.key ?? "").trim();
  if (!key) throw new ConnectorsTokenError("not_configured", null, reasonMessage("not_configured", null, null));
  return {
    url, key, fetch: fetchImpl,
    sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    now: opts.now ?? Date.now,
    brands: null, tokens: new Map(),
  };
}

// One client per isolate, made on first use from the settings, so its caches live as long as the isolate.
let shared: TokensClient | null = null;
export async function defaultClient(): Promise<TokensClient> {
  if (!shared) shared = tokensClient({ url: await setting("ecd_connectors_api_url"), key: await setting("ecd_connectors_api_key") });
  return shared;
}
const clientOf = (c?: TokensClient | null) => (c ? Promise.resolve(c) : defaultClient());

type Answer = { status: number; body: Record<string, unknown>; retryAfter: string | null };

// One request, three tries on a network error, 429 or 5xx. The key goes in the header only; nothing here logs.
async function send(c: TokensClient, method: "GET" | "POST", path: string, connector: Connector | null): Promise<Answer> {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await c.fetch(`${c.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${c.key}`, Accept: "application/json" } })
      .catch((e) => { last = `network: ${e instanceof Error ? e.message : String(e)}`; return null; });
    if (res) {
      const body = await res.json().catch(() => ({})) as Record<string, unknown>;
      if (!(res.status === 429 || res.status >= 500)) return { status: res.status, body: body ?? {}, retryAfter: res.headers.get("retry-after") };
      last = `HTTP ${res.status}`;
    }
    if (attempt < 2) await c.sleep(1500);
  }
  throw new ConnectorsTokenError("unavailable", connector, reasonMessage("unavailable", connector, null, [], last));
}

// ---------------------------------------------------------------- brands

// Every brand in ECD Connectors, read at most once in 5 minutes.
export async function brands(c?: TokensClient | null): Promise<Brand[]> {
  const cl = await clientOf(c);
  if (cl.brands && cl.now() - cl.brands.at < BRANDS_MS) return cl.brands.list;
  const r = await send(cl, "GET", "/brands", null);
  if (r.status === 401 || r.status === 403) throw new ConnectorsTokenError("forbidden", null, reasonMessage("forbidden", null, null, [], `HTTP ${r.status} on the brand list`));
  if (r.status !== 200 || !Array.isArray(r.body.brands)) {
    throw new ConnectorsTokenError("unavailable", null, reasonMessage("unavailable", null, null, [], r.status === 200 ? "the brand list had no brands" : `HTTP ${r.status} on the brand list`));
  }
  const list = (r.body.brands as Brand[]).map((b) => ({ ...b, connections: Array.isArray(b.connections) ? b.connections : [] }));
  cl.brands = { at: cl.now(), list };
  return list;
}

// The brand with this ECD Connectors id, or null.
export async function brandById(brandId: string | null | undefined, c?: TokensClient | null): Promise<Brand | null> {
  if (!brandId) return null;
  return (await brands(c)).find((b) => b.id === brandId) ?? null;
}

// The brand, or no_brand.
async function mustBrand(cl: TokensClient, brandId: string, connector: Connector | null): Promise<Brand> {
  const brand = await brandById(brandId, cl);
  if (!brand) throw new ConnectorsTokenError("no_brand", connector, reasonMessage("no_brand", connector, null));
  return brand;
}

// ---------------------------------------------------------------- tokens

const waitOf = (retryAfter: string | null): number => {
  const s = Number(retryAfter);
  const ms = Number.isFinite(s) && s > 0 ? s * 1000 : retryAfter && Number.isFinite(Date.parse(retryAfter)) ? Date.parse(retryAfter) - Date.now() : 2000;
  return Math.max(500, Math.min(BUSY_WAIT_CAP_MS, ms));
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

async function token(c: TokensClient, connector: Connector, brandId: string, require: string[]): Promise<KlaviyoToken | ShopifyToken> {
  const brand = await mustBrand(c, brandId, connector);
  // The list shows no connection of this kind at all: ECD Connectors would answer 404, so it is not asked.
  if (!holdsConnection(brand, connector)) {
    throw new ConnectorsTokenError("not_connected", connector, reasonMessage("not_connected", connector, brand.name));
  }
  const cacheKey = `${connector}:${brandId}`;
  const hit = c.tokens.get(cacheKey);
  if (hit && hit.until > c.now() && require.every((s) => hit.scopes.includes(s))) return hit.token;

  const qs = require.length ? `?${new URLSearchParams({ require: require.join(",") })}` : "";
  const path = `/brands/${encodeURIComponent(brand.id)}/${connector}/token${qs}`;
  for (let attempt = 0; ; attempt++) {
    const r = await send(c, "POST", path, connector);
    const reason = typeof r.body.reason === "string" ? r.body.reason : "";
    if (r.status === 200) {
      const t = r.body as Record<string, unknown>;
      const ok = typeof t.access_token === "string" && t.access_token !== "" &&
        (connector === "klaviyo" ? typeof t.token_type === "string" : typeof t.shop_domain === "string" && t.shop_domain !== "");
      if (!ok) throw new ConnectorsTokenError("unavailable", connector, reasonMessage("unavailable", connector, brand.name, [], "it answered without a token"));
      const scopes = strings(t.scopes);
      const out = (connector === "klaviyo"
        ? { access_token: t.access_token, token_type: t.token_type, expires_at: String(t.expires_at ?? ""), account_id: String(t.account_id ?? ""), scopes }
        : { access_token: t.access_token, shop_domain: t.shop_domain, scopes, api_version: String(t.api_version ?? ""),
            expires_at: typeof t.expires_at === "string" ? t.expires_at : null }) as KlaviyoToken | ShopifyToken;
      const exp = out.expires_at ? Date.parse(out.expires_at) : NaN;
      const until = Math.min(c.now() + TOKEN_CAP_MS, Number.isFinite(exp) ? exp - EARLY_MS : Infinity);
      if (until > c.now()) c.tokens.set(cacheKey, { token: out, scopes, until });
      else c.tokens.delete(cacheKey);
      return out;
    }
    if (r.status === 404) {
      c.tokens.delete(cacheKey);
      // A 404 that is not "not_connected" means the brand itself is gone: read the list afresh next time.
      if (reason !== "not_connected") c.brands = null;
      throw new ConnectorsTokenError("not_connected", connector, reasonMessage("not_connected", connector, brand.name));
    }
    if (r.status === 409) {
      if (reason === "busy" && attempt < BUSY_RETRIES) { await c.sleep(waitOf(r.retryAfter)); continue; }
      c.tokens.delete(cacheKey);
      if (reason === "scopes_not_granted") {
        const missing = strings(r.body.missing).length ? strings(r.body.missing) : require;
        throw new ConnectorsTokenError("scopes_not_granted", connector, reasonMessage("scopes_not_granted", connector, brand.name, missing), missing);
      }
      if (reason === "needs_reconnect" || reason === "busy") throw new ConnectorsTokenError(reason, connector, reasonMessage(reason, connector, brand.name));
      throw new ConnectorsTokenError("unavailable", connector, reasonMessage("unavailable", connector, brand.name, [], `HTTP 409${reason ? ` ${reason}` : ""}`));
    }
    if (r.status === 401 || r.status === 403) {
      throw new ConnectorsTokenError("forbidden", connector, reasonMessage("forbidden", connector, brand.name, [], `HTTP ${r.status}`));
    }
    throw new ConnectorsTokenError("unavailable", connector, reasonMessage("unavailable", connector, brand.name, [], `HTTP ${r.status}`));
  }
}

// A Klaviyo token for the brand. require: Klaviyo scopes the call needs (none for a read with the default grant).
export async function klaviyoToken(brandId: string, require: string[] = [], c?: TokensClient | null): Promise<KlaviyoToken> {
  return await token(await clientOf(c), "klaviyo", brandId, require) as KlaviyoToken;
}

// A Shopify Admin token for the brand, with its shop's myshopify domain.
export async function shopifyToken(brandId: string, require: string[] = [], c?: TokensClient | null): Promise<ShopifyToken> {
  return await token(await clientOf(c), "shopify", brandId, require) as ShopifyToken;
}

// Klaviyo's Authorization header value for a token: "Bearer <t>" or "Klaviyo-API-Key <k>".
export function klaviyoAuthHeader(t: Pick<KlaviyoToken, "token_type" | "access_token">): string {
  if (t.token_type !== "Bearer" && t.token_type !== "Klaviyo-API-Key") {
    throw new ConnectorsTokenError("unavailable", "klaviyo", reasonMessage("unavailable", "klaviyo", null, [], `unknown token type ${JSON.stringify(t.token_type)}`));
  }
  return `${t.token_type} ${t.access_token}`;
}

// Forget a cached token, after the service it was sent to rejected it (a 401): the next call asks again.
export function dropToken(brandId: string, connector: Connector, c: TokensClient | null = shared): void {
  c?.tokens.delete(`${connector}:${brandId}`);
}

// ---------------------------------------------------------------- standing and connect links

// The brand's connection at a glance. Any live key reads it. not_connected when the brand has none.
export async function connectionStanding(brandId: string, connector: Connector, c?: TokensClient | null): Promise<ConnectionStanding> {
  const cl = await clientOf(c);
  const brand = await mustBrand(cl, brandId, connector);
  const r = await send(cl, "GET", `/brands/${encodeURIComponent(brand.id)}/${connector}/connection`, connector);
  if (r.status === 404) {
    cl.brands = null;
    throw new ConnectorsTokenError("no_brand", connector, reasonMessage("no_brand", connector, brand.name));
  }
  if (r.status === 401 || r.status === 403) throw new ConnectorsTokenError("forbidden", null, reasonMessage("forbidden", null, brand.name, [], `HTTP ${r.status}`));
  const x = (r.body.connection ?? null) as Record<string, unknown> | null;
  const state = x?.state;
  if (r.status !== 200 || (state !== "working" && state !== "needs_attention" && state !== "not_connected")) {
    throw new ConnectorsTokenError("unavailable", connector, reasonMessage("unavailable", connector, brand.name, [], `HTTP ${r.status} on the ${LABEL[connector]} connection`));
  }
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  return {
    state,
    status: text(x?.status),
    name: connector === "klaviyo" ? text(x?.accountName) : text(x?.storeName),
    shopDomain: connector === "shopify" ? text(x?.shopDomain) : null,
    scopes: strings(x?.scopes),
  };
}

// A one-time page (7 days) where someone at the brand signs in to Klaviyo; the connection is saved in ECD Connectors.
// Making one withdraws the brand's earlier links. Needs the key's klaviyo.connect_link scope.
export async function klaviyoConnectLink(brandId: string, c?: TokensClient | null): Promise<ConnectLink> {
  const cl = await clientOf(c);
  const brand = await mustBrand(cl, brandId, "klaviyo");
  const r = await send(cl, "POST", `/brands/${encodeURIComponent(brand.id)}/klaviyo/connect-links`, "klaviyo");
  if (r.status === 200 && typeof r.body.url === "string" && r.body.url) {
    return { url: r.body.url, expires_at: String(r.body.expires_at ?? "") };
  }
  if (r.status === 403 || r.status === 401) {
    throw new ConnectorsTokenError("forbidden", "klaviyo", `ECD Connectors refused this app's key: it needs the klaviyo.connect_link scope (HTTP ${r.status}).`);
  }
  if (r.status === 404) {
    cl.brands = null;
    throw new ConnectorsTokenError("no_brand", "klaviyo", reasonMessage("no_brand", "klaviyo", brand.name));
  }
  if (r.status === 409) {
    throw new ConnectorsTokenError("unavailable", "klaviyo", `${brand.name} is archived in ECD Connectors, so it cannot be connected.`);
  }
  throw new ConnectorsTokenError("unavailable", "klaviyo", reasonMessage("unavailable", "klaviyo", brand.name, [], `HTTP ${r.status}`));
}
