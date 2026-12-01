// Tests for connectors-tokens.ts (copied from the Hub's connectors-tokens_test.ts and adapted: a brand is named by its
// ECD Connectors id, settings come in as an object). Matching by website, Klaviyo and Shopify tokens with their
// caches, Klaviyo's two header forms, the connection's standing, the connect link, and every error reason in plain
// words. No network: the API is a fake fetch with synthetic ids, names and tokens only.
import { assert, assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  type Brand,
  brandById,
  connectionStanding,
  ConnectorsTokenError,
  dropToken,
  ECD_CONNECTORS_DEFAULT_URL,
  holdsConnection,
  klaviyoAuthHeader,
  klaviyoConnectLink,
  klaviyoToken,
  matchBrandByWebsite,
  normalizeHost,
  shopifyToken,
  tokensClient,
  tokensConfigured,
} from "./connectors-tokens.ts";

const BRAND = "00000000-0000-4000-8000-00000000b001";
const OTHER = "00000000-0000-4000-8000-00000000b002";
const BRANDS: Brand[] = [
  { id: BRAND, name: "Example Brand", status: "active", website: "https://www.example-brand.test/", clientTrackerId: null,
    connections: [{ connector: "klaviyo", status: "active" }, { connector: "shopify", status: "active" }] },
  { id: OTHER, name: "Other Brand", status: "active", website: "other-brand.test", clientTrackerId: null,
    connections: [{ connector: "klaviyo", status: "needs_attention" }, { connector: "shopify", status: "disconnected" }] },
  // Named like a website on purpose: a name never matches.
  { id: "00000000-0000-4000-8000-00000000b003", name: "named-brand.test", status: "active", website: null, clientTrackerId: null, connections: [] },
  // Two brands on one host: no match.
  { id: "00000000-0000-4000-8000-00000000b004", name: "Twin A", status: "active", website: "https://twin.test", clientTrackerId: null, connections: [] },
  { id: "00000000-0000-4000-8000-00000000b005", name: "Twin B", status: "active", website: "http://www.twin.test/shop", clientTrackerId: null, connections: [] },
  { id: "00000000-0000-4000-8000-00000000b006", name: "Gone Brand", status: "archived", website: "https://gone.test", clientTrackerId: null, connections: [] },
];

type Call = { method: string; url: string; auth: string | null };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

// A fake API: the brand list, then the replies in order for each other path.
function fakeApi(replies: Record<string, Reply[]>, brands: Brand[] = BRANDS) {
  const calls: Call[] = [];
  const slept: number[] = [];
  let clock = Date.UTC(2026, 11, 1, 12);
  const fetchImpl = (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    calls.push({ method: init?.method ?? "GET", url, auth: h.get("authorization") });
    const path = new URL(url).pathname.replace("/api/v1", "");
    const reply: Reply = path === "/brands" ? { status: 200, body: { brands } } : replies[path]?.shift() ?? { status: 500, body: {} };
    return Promise.resolve(new Response(JSON.stringify(reply.body ?? {}), { status: reply.status, headers: reply.headers }));
  };
  const c = tokensClient({ url: "https://connectors.example.test/", key: "sk_synthetic" }, fetchImpl, {
    sleep: (ms) => { slept.push(ms); return Promise.resolve(); },
    now: () => clock,
  });
  return { c, calls, slept, advance: (ms: number) => { clock += ms; } };
}

const iso = (ms: number) => new Date(ms).toISOString();
const klaviyoOk = (at: number, over: Record<string, unknown> = {}): Reply => ({
  status: 200, body: { access_token: "kt_synthetic", token_type: "Bearer", expires_at: iso(at + 60 * 60_000), account_id: "AbC123", scopes: ["metrics:read", "campaigns:read"], ...over },
});
const K = `/brands/${BRAND}/klaviyo/token`;
const S = `/brands/${BRAND}/shopify/token`;

Deno.test("configured with a key; the address defaults to ECD Connectors' own", async () => {
  assert(!(await tokensConfigured(() => Promise.resolve(""))));
  assert(await tokensConfigured((n) => Promise.resolve(n === "ecd_connectors_api_key" ? "k" : "")));
  const e = assertThrows(() => tokensClient({ url: "https://x.test", key: "" }), ConnectorsTokenError);
  assertEquals(e.reason, "not_configured");
  assertEquals(tokensClient({ url: "", key: "k" }).url, ECD_CONNECTORS_DEFAULT_URL);
});

Deno.test("a host is lowercase with no scheme, www, path or port", () => {
  assertEquals(normalizeHost("HTTPS://WWW.Example-Brand.test/products/x?y=1"), "example-brand.test");
  assertEquals(normalizeHost("example-brand.test:8443"), "example-brand.test");
  assertEquals(normalizeHost("  www.example-brand.test.  "), "example-brand.test");
  assertEquals(normalizeHost(null), "");
});

Deno.test("a client matches the one brand on its website's host, never by name, never two, never archived", () => {
  assertEquals(matchBrandByWebsite("example-brand.test", BRANDS)?.id, BRAND);
  assertEquals(matchBrandByWebsite("https://shop.example-brand.test", BRANDS), null); // another host
  assertEquals(matchBrandByWebsite("named-brand.test", BRANDS), null);
  assertEquals(matchBrandByWebsite("twin.test", BRANDS), null);
  assertEquals(matchBrandByWebsite("gone.test", BRANDS), null);
  assertEquals(matchBrandByWebsite("", BRANDS), null);
  assertEquals(matchBrandByWebsite("localhost", BRANDS), null);
});

Deno.test("a brand is found by its id, and the list is read once in 5 minutes", async () => {
  const api = fakeApi({});
  assertEquals((await brandById(BRAND, api.c))?.name, "Example Brand");
  assertEquals(await brandById("00000000-0000-4000-8000-0000000000ff", api.c), null);
  assertEquals(await brandById("", api.c), null);
  api.advance(4 * 60_000);
  await brandById(BRAND, api.c);
  assertEquals(api.calls.length, 1);
  api.advance(2 * 60_000);
  await brandById(BRAND, api.c);
  assertEquals(api.calls.length, 2);
  assertEquals(api.calls[0], { method: "GET", url: "https://connectors.example.test/api/v1/brands", auth: "Bearer sk_synthetic" });
});

Deno.test("a connection held is any status but disconnected", () => {
  const [one, two] = BRANDS;
  assert(holdsConnection(one, "klaviyo"));
  assert(holdsConnection(two, "klaviyo"));
  assert(!holdsConnection(two, "shopify"));
  assert(!holdsConnection(null, "klaviyo"));
});

Deno.test("Klaviyo's header: Bearer for OAuth, Klaviyo-API-Key for an imported key, nothing else", () => {
  assertEquals(klaviyoAuthHeader({ token_type: "Bearer", access_token: "a" }), "Bearer a");
  assertEquals(klaviyoAuthHeader({ token_type: "Klaviyo-API-Key", access_token: "pk_b" }), "Klaviyo-API-Key pk_b");
  const e = assertThrows(() => klaviyoAuthHeader({ token_type: "Basic", access_token: "secret_c" }), ConnectorsTokenError);
  assert(!e.message.includes("secret_c"));
});

Deno.test("a Klaviyo token is POSTed for, cached at most 30 minutes, and asked for again after", async () => {
  const api = fakeApi({ [K]: [klaviyoOk(Date.UTC(2026, 11, 1, 12)), klaviyoOk(Date.UTC(2026, 11, 1, 13), { access_token: "kt_second" })] });
  const t = await klaviyoToken(BRAND, [], api.c);
  assertEquals(t.access_token, "kt_synthetic");
  assertEquals(t.account_id, "AbC123");
  const post = api.calls.find((x) => x.method === "POST")!;
  assertEquals(post.url, `https://connectors.example.test/api/v1/brands/${BRAND}/klaviyo/token`);
  assertEquals(post.auth, "Bearer sk_synthetic");
  api.advance(29 * 60_000);
  assertEquals((await klaviyoToken(BRAND, [], api.c)).access_token, "kt_synthetic");
  api.advance(2 * 60_000);
  assertEquals((await klaviyoToken(BRAND, [], api.c)).access_token, "kt_second");
  assertEquals(api.calls.filter((x) => x.method === "POST").length, 2);
});

Deno.test("a token about to expire is cached only until 5 minutes before", async () => {
  const api = fakeApi({ [K]: [klaviyoOk(0, { expires_at: iso(Date.UTC(2026, 11, 1, 12, 8)) }), klaviyoOk(0, { access_token: "kt_next", expires_at: iso(Date.UTC(2026, 11, 1, 14)) })] });
  await klaviyoToken(BRAND, [], api.c);
  api.advance(2 * 60_000);
  await klaviyoToken(BRAND, [], api.c);
  assertEquals(api.calls.filter((x) => x.method === "POST").length, 1);
  api.advance(2 * 60_000); // 12:04, past 12:03
  assertEquals((await klaviyoToken(BRAND, [], api.c)).access_token, "kt_next");
});

Deno.test("require is sent, and a cached token without those scopes is not reused", async () => {
  const api = fakeApi({ [K]: [klaviyoOk(Date.UTC(2026, 11, 1, 12)), klaviyoOk(Date.UTC(2026, 11, 1, 12), { scopes: ["metrics:read", "campaigns:write"] })] });
  await klaviyoToken(BRAND, [], api.c);
  await klaviyoToken(BRAND, ["metrics:read"], api.c);
  assertEquals(api.calls.filter((x) => x.method === "POST").length, 1);
  await klaviyoToken(BRAND, ["campaigns:write"], api.c);
  const posts = api.calls.filter((x) => x.method === "POST");
  assertEquals(posts.length, 2);
  assertEquals(new URL(posts[1].url).searchParams.get("require"), "campaigns:write");
});

Deno.test("dropToken makes the next call ask again", async () => {
  const api = fakeApi({ [K]: [klaviyoOk(Date.UTC(2026, 11, 1, 12)), klaviyoOk(Date.UTC(2026, 11, 1, 12), { access_token: "kt_fresh" })] });
  await klaviyoToken(BRAND, [], api.c);
  dropToken(BRAND, "klaviyo", api.c);
  assertEquals((await klaviyoToken(BRAND, [], api.c)).access_token, "kt_fresh");
});

Deno.test("no brand, and no connection in the list, fail without asking for a token", async () => {
  const api = fakeApi({});
  const none = await assertRejects(() => klaviyoToken("00000000-0000-4000-8000-0000000000ff", [], api.c), ConnectorsTokenError);
  assertEquals(none.reason, "no_brand");
  const shop = await assertRejects(() => shopifyToken(OTHER, [], api.c), ConnectorsTokenError);
  assertEquals(shop.reason, "not_connected");
  assertEquals(shop.message, "Shopify is not connected for Other Brand in ECD Connectors. Connect Shopify there.");
  assertEquals(api.calls.filter((x) => x.method === "POST").length, 0);
});

Deno.test("404, 409 and 403 become their reasons, in plain words", async () => {
  const api = fakeApi({
    [K]: [
      { status: 404, body: { reason: "not_connected" } },
      { status: 409, body: { reason: "scopes_not_granted", missing: ["campaigns:write"] } },
      { status: 409, body: { reason: "needs_reconnect" } },
      { status: 403, body: { error: "key lacks scope klaviyo.token" } },
    ],
  });
  const a = await assertRejects(() => klaviyoToken(BRAND, [], api.c), ConnectorsTokenError);
  assertEquals(a.reason, "not_connected");
  const b = await assertRejects(() => klaviyoToken(BRAND, ["campaigns:write"], api.c), ConnectorsTokenError);
  assertEquals([b.reason, b.missing], ["scopes_not_granted", ["campaigns:write"]]);
  assertEquals(b.message, "Example Brand's Klaviyo connection in ECD Connectors doesn't grant campaigns:write. Reconnect Klaviyo in ECD Connectors and approve it.");
  const c = await assertRejects(() => klaviyoToken(BRAND, [], api.c), ConnectorsTokenError);
  assertEquals(c.message, "Example Brand's Klaviyo connection in ECD Connectors needs reconnecting. Reconnect Klaviyo in ECD Connectors.");
  const d = await assertRejects(() => klaviyoToken(BRAND, [], api.c), ConnectorsTokenError);
  assertEquals(d.reason, "forbidden");
  assert(d.message.includes("klaviyo.token"));
});

Deno.test("busy is retried twice after Retry-After, capped at 10 s, then reported", async () => {
  const busy = (after: string): Reply => ({ status: 409, body: { reason: "busy" }, headers: { "retry-after": after } });
  const ok = fakeApi({ [K]: [busy("3"), busy("60"), klaviyoOk(Date.UTC(2026, 11, 1, 12))] });
  assertEquals((await klaviyoToken(BRAND, [], ok.c)).access_token, "kt_synthetic");
  assertEquals(ok.slept, [3000, 10_000]);
  const no = fakeApi({ [K]: [busy("1"), busy("1"), busy("1")] });
  const e = await assertRejects(() => klaviyoToken(BRAND, [], no.c), ConnectorsTokenError);
  assertEquals(e.reason, "busy");
  assertEquals(no.calls.filter((x) => x.method === "POST").length, 3);
});

Deno.test("5xx is tried three times, then unavailable; no key or token text in any message", async () => {
  const api = fakeApi({ [K]: [{ status: 502 }, { status: 503 }, { status: 500 }] });
  const e = await assertRejects(() => klaviyoToken(BRAND, [], api.c), ConnectorsTokenError);
  assertEquals(e.reason, "unavailable");
  assertEquals(e.message, "ECD Connectors didn't answer (HTTP 500). Try again in a few minutes.");
  assertEquals(api.slept, [1500, 1500]);
  assert(!e.message.includes("sk_synthetic"));
});

Deno.test("a Shopify token with no expiry is cached 30 minutes and carries its shop", async () => {
  const shop: Reply = { status: 200, body: { access_token: "shpat_synthetic", shop_domain: "example-brand.myshopify.com", scopes: ["read_products"], api_version: "2026-04", expires_at: null } };
  const api = fakeApi({ [S]: [shop, { ...shop, body: { ...(shop.body as object), access_token: "shpat_two" } }] });
  const t = await shopifyToken(BRAND, [], api.c);
  assertEquals([t.shop_domain, t.expires_at, t.api_version], ["example-brand.myshopify.com", null, "2026-04"]);
  api.advance(29 * 60_000);
  assertEquals((await shopifyToken(BRAND, [], api.c)).access_token, "shpat_synthetic");
  api.advance(2 * 60_000);
  assertEquals((await shopifyToken(BRAND, [], api.c)).access_token, "shpat_two");
});

Deno.test("an answer without a token is unavailable, not a blank token", async () => {
  const api = fakeApi({ [K]: [{ status: 200, body: { token_type: "Bearer" } }] });
  const e = await assertRejects(() => klaviyoToken(BRAND, [], api.c), ConnectorsTokenError);
  assertEquals(e.reason, "unavailable");
});

Deno.test("a connection's standing is its state, name and scopes; never a token", async () => {
  const api = fakeApi({
    [`/brands/${BRAND}/klaviyo/connection`]: [{ status: 200, body: { connection: { state: "needs_attention", status: "error", accountName: "Example Klaviyo", scopes: ["metrics:read"] } } }],
    [`/brands/${BRAND}/shopify/connection`]: [
      { status: 200, body: { connection: { state: "working", status: "active", storeName: "Example Store", shopDomain: "example-brand.myshopify.com", scopes: [] } } },
      { status: 200, body: { connection: { state: "sideways" } } },
    ],
  });
  assertEquals(await connectionStanding(BRAND, "klaviyo", api.c), { state: "needs_attention", status: "error", name: "Example Klaviyo", shopDomain: null, scopes: ["metrics:read"] });
  assertEquals((await connectionStanding(BRAND, "shopify", api.c)).shopDomain, "example-brand.myshopify.com");
  const e = await assertRejects(() => connectionStanding(BRAND, "shopify", api.c), ConnectorsTokenError);
  assertEquals(e.reason, "unavailable");
});

Deno.test("a connect link is POSTed for; 403 names the scope, 409 says archived", async () => {
  const path = `/brands/${BRAND}/klaviyo/connect-links`;
  const api = fakeApi({
    [path]: [
      { status: 200, body: { url: "https://connectors.example.test/connect/tok_synthetic", expires_at: "2026-12-08T12:00:00.000Z" } },
      { status: 403, body: { error: "no" } },
      { status: 409, body: { error: "archived" } },
    ],
  });
  assertEquals(await klaviyoConnectLink(BRAND, api.c), { url: "https://connectors.example.test/connect/tok_synthetic", expires_at: "2026-12-08T12:00:00.000Z" });
  assertEquals(api.calls.at(-1)?.method, "POST");
  const forbidden = await assertRejects(() => klaviyoConnectLink(BRAND, api.c), ConnectorsTokenError);
  assert(forbidden.message.includes("klaviyo.connect_link"));
  const archived = await assertRejects(() => klaviyoConnectLink(BRAND, api.c), ConnectorsTokenError);
  assertEquals(archived.message, "Example Brand is archived in ECD Connectors, so it cannot be connected.");
});
