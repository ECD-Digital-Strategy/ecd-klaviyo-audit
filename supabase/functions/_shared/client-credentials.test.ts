// Tests for client-credentials.ts: which Klaviyo and Shopify credentials a client reads with. A linked client with a
// connection in ECD Connectors reads with its token; a broken connection there is an error in words, never the old
// pasted key; a prospect and an unmatched company keep their stored credentials. The database is a small in-memory
// fake and ECD Connectors a fake fetch, with synthetic ids, names, keys and tokens only.
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { autoLinkBrand, connectorsBrandRefusingPaste, klaviyoAuthFor, setClientBrand, shopifyAccessFor } from "./client-credentials.ts";
import { type Brand, tokensClient } from "./connectors-tokens.ts";
import { encryptString } from "./crypto.ts";

Deno.env.set("KMS_ENCRYPTION_KEY", "synthetic-test-encryption-secret");

type Row = Record<string, unknown>;

type Result = { data: unknown; error: null };
type Builder = {
  select(): Builder;
  eq(k: string, v: unknown): Builder;
  neq(k: string, v: unknown): Builder;
  is(k: string, v: unknown): Builder;
  limit(n: number): Builder;
  update(p: Row): Builder;
  upsert(p: Row): Builder;
  maybeSingle(): Promise<Result>;
  then<T>(ok: (v: Result) => T, no?: (e: unknown) => T): Promise<T>;
};

// Just the supabase-js calls client-credentials.ts makes.
function fakeDb(tables: Record<string, Row[]>): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "update" | "upsert" = "select";
    let patch: Row = {};
    let limit = Infinity;
    let returning = false;
    const run = (): Result => {
      const rows = (tables[table] ??= []);
      if (op === "upsert") {
        const at = rows.findIndex((r) => r.client_id === patch.client_id);
        if (at >= 0) rows[at] = { ...rows[at], ...patch };
        else rows.push({ ...patch });
        return { data: null, error: null };
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        for (const r of hit) Object.assign(r, patch);
        return { data: returning ? hit : null, error: null };
      }
      return { data: hit.slice(0, limit), error: null };
    };
    const b: Builder = {
      select() { if (op !== "select") returning = true; return b; },
      eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
      neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return b; },
      is(k: string, v: unknown) { filters.push((r) => (r[k] ?? null) === v); return b; },
      limit(n: number) { limit = n; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      upsert(p: Row) { op = "upsert"; patch = p; return b; },
      maybeSingle() { const r = run(); return Promise.resolve({ data: (r.data as Row[] | null)?.[0] ?? null, error: r.error }); },
      then(ok, no) { return Promise.resolve(run()).then(ok, no); },
    };
    return b;
  };
  return { from } as unknown as SupabaseClient;
}

const BRAND = "00000000-0000-4000-8000-00000000b001";
const BROKEN = "00000000-0000-4000-8000-00000000b002";
const BARE = "00000000-0000-4000-8000-00000000b003";
const BRANDS: Brand[] = [
  { id: BRAND, name: "Example Brand", status: "active", website: "https://example-brand.test", clientTrackerId: null,
    connections: [{ connector: "klaviyo", status: "active" }, { connector: "shopify", status: "active" }] },
  { id: BROKEN, name: "Broken Brand", status: "active", website: "https://broken-brand.test", clientTrackerId: null,
    connections: [{ connector: "klaviyo", status: "error" }, { connector: "shopify", status: "error" }] },
  { id: BARE, name: "Bare Brand", status: "active", website: "https://bare-brand.test", clientTrackerId: null, connections: [] },
];

function fakeConnectors(replies: Record<string, { status: number; body: unknown }>, down = false) {
  const posts: string[] = [];
  const fetchImpl = (url: string, init?: RequestInit) => {
    if (down) return Promise.reject(new Error("synthetic network down"));
    const path = new URL(url).pathname.replace("/api/v1", "");
    if (init?.method === "POST") posts.push(path);
    const reply = path === "/brands" ? { status: 200, body: { brands: BRANDS } } : replies[path] ?? { status: 500, body: {} };
    return Promise.resolve(new Response(JSON.stringify(reply.body), { status: reply.status }));
  };
  const c = tokensClient({ url: "https://connectors.example.test", key: "sk_synthetic" }, fetchImpl, { sleep: () => Promise.resolve() });
  return { c, posts };
}

const KLAVIYO_OK = { status: 200, body: { access_token: "kt_synthetic", token_type: "Bearer", expires_at: "2099-01-01T00:00:00Z", account_id: "AbC123", scopes: [] } };
const SHOPIFY_OK = { status: 200, body: { access_token: "shpat_synthetic", shop_domain: "example-brand.myshopify.com", scopes: ["read_orders", "read_all_orders"], api_version: "2026-04", expires_at: null } };

async function storedKlaviyo(clientId: string, key: string): Promise<Row> {
  const enc = await encryptString(key);
  return { client_id: clientId, klaviyo_private_key_ciphertext: enc.ciphertext, klaviyo_private_key_iv: enc.iv };
}

const client = (id: string, over: Row = {}): Row => ({ id, company_name: id, connectors_brand_id: null, is_outreach: false, website_url: null, ...over });

Deno.test("an unlinked client on a brand's website is linked once, and reads Klaviyo with ECD Connectors' token", async () => {
  const tables = { clients: [client("c1", { website_url: "www.example-brand.test/about" })], client_secrets: [await storedKlaviyo("c1", "pk_old")] };
  const api = fakeConnectors({ [`/brands/${BRAND}/klaviyo/token`]: KLAVIYO_OK });
  const auth = await klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c });
  assertEquals(auth, { header: "Bearer kt_synthetic", source: "connectors", brandId: BRAND, accountId: "AbC123" });
  assertEquals(tables.clients[0].connectors_brand_id, BRAND);
});

Deno.test("an outreach prospect is never linked and keeps its pasted key", async () => {
  const tables = { clients: [client("c1", { is_outreach: true, website_url: "example-brand.test" })], client_secrets: [await storedKlaviyo("c1", "pk_prospect")] };
  const api = fakeConnectors({});
  const auth = await klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c });
  assertEquals([auth.header, auth.source], ["Klaviyo-API-Key pk_prospect", "stored"]);
  assertEquals(tables.clients[0].connectors_brand_id, null);
});

Deno.test("a linked client whose connection needs attention gets words, not its old pasted key", async () => {
  const tables = { clients: [client("c1", { connectors_brand_id: BROKEN })], client_secrets: [await storedKlaviyo("c1", "pk_old")] };
  const api = fakeConnectors({ [`/brands/${BROKEN}/klaviyo/token`]: { status: 409, body: { reason: "needs_reconnect" } } });
  const e = await assertRejects(() => klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c }));
  assertEquals((e as Error).message, "Broken Brand's Klaviyo connection in ECD Connectors needs reconnecting. Reconnect Klaviyo in ECD Connectors.");
});

Deno.test("a linked brand with no Klaviyo connection reads with the stored key, and a pasted one is not stored", async () => {
  const tables = { clients: [client("c1", { connectors_brand_id: BARE })], client_secrets: [await storedKlaviyo("c1", "pk_old")] };
  const api = fakeConnectors({});
  const auth = await klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c, inlineKey: "pk_new" });
  assertEquals([auth.header, auth.source, auth.brandId], ["Klaviyo-API-Key pk_old", "stored", BARE]);
  assertEquals(api.posts, []);
  const bare = { clients: [client("c2", { connectors_brand_id: BARE })], client_secrets: [] };
  const e = await assertRejects(() => klaviyoAuthFor(fakeDb(bare), "c2", { connectors: api.c, inlineKey: "pk_new" }));
  assertEquals((e as Error).message, "Klaviyo is not connected for this client in ECD Connectors. Connect Klaviyo from the client page.");
  assertEquals(bare.client_secrets.length, 0);
});

Deno.test("an unmatched company stores and uses a key pasted for it, as before", async () => {
  const tables: Record<string, Row[]> = { clients: [client("c1", { website_url: "unknown-company.test" })], client_secrets: [] };
  const api = fakeConnectors({});
  const auth = await klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c, inlineKey: "pk_pasted" });
  assertEquals([auth.header, auth.source], ["Klaviyo-API-Key pk_pasted", "stored"]);
  assertEquals(tables.client_secrets.length, 1);
  assert(tables.client_secrets[0].klaviyo_private_key_ciphertext);
});

Deno.test("with ECD Connectors down, an unlinked client keeps its stored key", async () => {
  const tables = { clients: [client("c1", { website_url: "example-brand.test" })], client_secrets: [await storedKlaviyo("c1", "pk_old")] };
  const api = fakeConnectors({}, true);
  const auth = await klaviyoAuthFor(fakeDb(tables), "c1", { connectors: api.c });
  assertEquals(auth.source, "stored");
  assertEquals(tables.clients[0].connectors_brand_id, null);
});

Deno.test("a brand another client holds is not linked automatically, and not by hand", async () => {
  const tables = { clients: [client("c1", { connectors_brand_id: BRAND }), client("c2", { website_url: "example-brand.test" })] };
  const api = fakeConnectors({});
  const db = fakeDb(tables);
  assertEquals(await autoLinkBrand(db, tables.clients[1] as never, { connectors: api.c }), null);
  const picked = await setClientBrand(db, "c2", BRAND);
  assertEquals(picked, { ok: false, message: "That ECD Connectors brand is already linked to c1." });
  assertEquals(await setClientBrand(db, "c1", null), { ok: true });
  assertEquals(tables.clients[0].connectors_brand_id, null);
});

Deno.test("Shopify: a linked client reads its ECD Connectors store; a broken one says why; a prospect its stored token", async () => {
  const enc = await encryptString("shpat_stored");
  const tables = {
    clients: [client("c1", { connectors_brand_id: BRAND }), client("c2", { connectors_brand_id: BROKEN }), client("c3", { is_outreach: true })],
    shopify_connections: [{ client_id: "c3", shop_domain: "prospect.myshopify.com", auth_method: "oauth", scopes: { granted: ["read_orders"] } }],
    client_secrets: [{ client_id: "c3", shopify_admin_token_ciphertext: enc.ciphertext, shopify_admin_token_iv: enc.iv }],
  };
  const api = fakeConnectors({
    [`/brands/${BRAND}/shopify/token`]: SHOPIFY_OK,
    [`/brands/${BROKEN}/shopify/token`]: { status: 409, body: { reason: "needs_reconnect" } },
  });
  const db = fakeDb(tables);
  assertEquals(await shopifyAccessFor(db, "c1", { connectors: api.c }), {
    ok: true, domain: "example-brand.myshopify.com", token: "shpat_synthetic", source: "connectors", scopes: ["read_orders", "read_all_orders"], brandId: BRAND,
  });
  const broken = await shopifyAccessFor(db, "c2", { connectors: api.c });
  assertEquals(broken.ok, false);
  assertEquals(!broken.ok && broken.reason, "connectors");
  assertEquals(await shopifyAccessFor(db, "c3", { connectors: api.c }), {
    ok: true, domain: "prospect.myshopify.com", token: "shpat_stored", source: "stored", scopes: ["read_orders"], brandId: null,
  });
});

Deno.test("Shopify: nothing stored and no brand is no_connection", async () => {
  const tables = { clients: [client("c1")], shopify_connections: [], client_secrets: [] };
  const access = await shopifyAccessFor(fakeDb(tables), "c1", { connectors: fakeConnectors({}).c });
  assertEquals(access.ok ? null : access.reason, "no_connection");
});

Deno.test("a paste is refused for a client in ECD Connectors (linked, or linked now by its website), never for a prospect or an unmatched company", async () => {
  const tables = {
    clients: [
      client("linked", { connectors_brand_id: BARE }),
      client("onsite", { website_url: "https://www.example-brand.test/" }),
      client("prospect", { is_outreach: true, website_url: "broken-brand.test" }),
      client("unknown", { website_url: "unknown-company.test" }),
    ],
  };
  const api = fakeConnectors({});
  const db = fakeDb(tables);
  assertEquals(await connectorsBrandRefusingPaste(db, "linked", { connectors: api.c }), BARE);
  assertEquals(await connectorsBrandRefusingPaste(db, "onsite", { connectors: api.c }), BRAND);
  assertEquals(tables.clients[1].connectors_brand_id, BRAND);
  assertEquals(await connectorsBrandRefusingPaste(db, "prospect", { connectors: api.c }), null);
  assertEquals(await connectorsBrandRefusingPaste(db, "unknown", { connectors: api.c }), null);
  const down = fakeConnectors({}, true);
  const fresh = { clients: [client("onsite", { website_url: "example-brand.test" })] };
  assertEquals(await connectorsBrandRefusingPaste(fakeDb(fresh), "onsite", { connectors: down.c }), null);
});
