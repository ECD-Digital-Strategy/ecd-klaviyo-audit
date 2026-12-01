// A client's ECD Connectors brand, and its Klaviyo and Shopify connections there, for the client page.
//
// What it is for: staff linking a client to its ECD Connectors brand, seeing the brand's Klaviyo and Shopify
// connections, and making the one-time page where someone at the brand connects Klaviyo. What it is never for:
// handing a token to the browser (tokens stay server-side, in client-credentials.ts) or deleting a stored secret.
//
// POST { action, ... }, staff with audit access only:
//   brands                       every ECD Connectors brand, by name, with its Klaviyo and Shopify connection status
//   match        { website_url } the one brand on this website, for a client not saved yet (New Client), or null
//   status       { client_id }   the client's link (made now when it has none and one brand has its website, unless it
//                                is an outreach prospect) and its brand's Klaviyo and Shopify connections. A working
//                                connection sets clients.klaviyo_connected / shopify_connected, which lists and gates read.
//   find         { client_id }   the same lookup by website as status, answering in words why nothing was linked
//   link         { client_id, brand_id | null }   pick, change or clear the client's brand
//   connect_link { client_id }   a Klaviyo connect link for the client's brand: { url, expires_at }, valid 7 days;
//                                making one withdraws the brand's earlier links
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireStaffUserId } from "../_shared/auth.ts";
import { autoLinkBrand, setClientBrand } from "../_shared/client-credentials.ts";
import {
  brandById,
  brands,
  type Brand,
  type Connector,
  connectionStanding,
  type ConnectionStanding,
  defaultClient,
  klaviyoConnectLink,
  matchBrandByWebsite,
  normalizeHost,
} from "../_shared/connectors-tokens.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const corsHeaders: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers":
    "authorization, x-client-info, apikey, content-type, accept, origin, referer, user-agent",
  "access-control-allow-methods": "POST, OPTIONS",
};

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    headers: { ...corsHeaders, "content-type": "application/json; charset=utf-8", ...(init.headers ?? {}) },
    ...init,
  });
}

function serviceClient() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Sb = ReturnType<typeof serviceClient>;
type ClientRow = { id: string; company_name: string | null; connectors_brand_id: string | null; is_outreach: boolean | null; website_url: string | null };

async function readClient(sb: Sb, clientId: string): Promise<ClientRow | null> {
  const { data, error } = await sb.from("clients")
    .select("id, company_name, connectors_brand_id, is_outreach, website_url")
    .eq("id", clientId)
    .maybeSingle();
  if (error) throw error;
  return data as ClientRow | null;
}

const statusOf = (b: Brand, connector: Connector) => b.connections.find((x) => x.connector === connector)?.status ?? null;
const brandSummary = (b: Brand) => ({
  id: b.id,
  name: b.name,
  website: b.website,
  status: b.status,
  klaviyo: statusOf(b, "klaviyo"),
  shopify: statusOf(b, "shopify"),
});

/** Why a client was not linked by its website, in words. */
async function whyNotLinked(sb: Sb, client: ClientRow, list: Brand[]): Promise<string> {
  if (client.is_outreach) return "Outreach prospects are never linked automatically. Pick the brand if this is a client.";
  const host = normalizeHost(client.website_url);
  if (!host) return "This client has no website to match an ECD Connectors brand by. Add one, or pick the brand.";
  const same = list.filter((b) => b.status !== "archived" && normalizeHost(b.website) === host);
  if (same.length === 0) return `No ECD Connectors brand has the website ${host}. Pick the brand if it is there under another website.`;
  if (same.length > 1) return `${same.length} ECD Connectors brands have the website ${host}. Pick the right one.`;
  const { data: other } = await sb.from("clients").select("company_name").eq("connectors_brand_id", same[0].id).neq("id", client.id).limit(1);
  const holder = (other ?? [])[0] as { company_name?: string | null } | undefined;
  if (holder) return `${same[0].name} in ECD Connectors is already linked to ${holder.company_name || "another client"}.`;
  return "This client could not be linked. Try again.";
}

type Standing = ConnectionStanding | { error: string };

async function standingOf(brandId: string, connector: Connector): Promise<Standing> {
  try {
    return await connectionStanding(brandId, connector);
  } catch (e) {
    return { error: e instanceof Error ? e.message : `Could not read the ${connector} connection.` };
  }
}

/** The client's link and its brand's two connections; the flags follow a working connection. */
async function clientStatus(sb: Sb, client: ClientRow, explain: boolean) {
  let brandId = client.connectors_brand_id;
  let autoLinked = false;
  let note: string | null = null;
  if (!brandId) {
    try {
      brandId = await autoLinkBrand(sb, client);
      autoLinked = !!brandId;
      if (!brandId && explain) note = await whyNotLinked(sb, client, await brands());
    } catch (e) {
      // Not configured or unreachable: an unlinked client simply stays on its stored credentials.
      note = e instanceof Error ? e.message : "ECD Connectors could not be asked.";
    }
  }
  if (!brandId) return { ok: true, linked: null, auto_linked: false, note };

  let brand: Brand | null;
  try {
    brand = await brandById(brandId);
  } catch (e) {
    return { ok: true, linked: { brand_id: brandId, brand_name: null }, auto_linked: autoLinked, note: e instanceof Error ? e.message : null, klaviyo: null, shopify: null };
  }
  if (!brand) {
    return {
      ok: true,
      linked: { brand_id: brandId, brand_name: null },
      auto_linked: autoLinked,
      note: "This client's ECD Connectors brand is not in ECD Connectors any more. Pick its brand again.",
      klaviyo: null,
      shopify: null,
    };
  }
  const [klaviyo, shopify] = await Promise.all([standingOf(brand.id, "klaviyo"), standingOf(brand.id, "shopify")]);
  const patch: Record<string, boolean> = {};
  if ("state" in klaviyo && klaviyo.state === "working") patch.klaviyo_connected = true;
  if ("state" in shopify && shopify.state === "working") patch.shopify_connected = true;
  if (Object.keys(patch).length) await sb.from("clients").update(patch).eq("id", client.id);
  return {
    ok: true,
    linked: { brand_id: brand.id, brand_name: brand.name, website: brand.website },
    auto_linked: autoLinked,
    note,
    klaviyo,
    shopify,
    flags: patch,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: { code: "method_not_allowed" } }, { status: 405 });

  const correlationId = crypto.randomUUID();
  try {
    await requireStaffUserId(req, "audits");
  } catch (e) {
    return json({ ok: false, error: { code: "unauthorized", message: e instanceof Error ? e.message : "Unauthorized" }, correlationId }, { status: 401 });
  }

  try {
    const input = (await req.json()) as { action?: string; client_id?: string; brand_id?: string | null; website_url?: string };
    const action = (input.action ?? "").trim();
    const clientId = (input.client_id ?? "").trim();
    const sb = serviceClient();

    if (action === "brands") {
      await defaultClient();
      const list = [...(await brands())].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      return json({ ok: true, correlationId, brands: list.map(brandSummary) });
    }

    if (action === "match") {
      const brand = matchBrandByWebsite(input.website_url ?? "", await brands());
      return json({ ok: true, correlationId, brand: brand ? brandSummary(brand) : null });
    }

    if (!clientId) return json({ ok: false, error: { code: "bad_request", message: "Missing client_id" }, correlationId }, { status: 400 });
    const client = await readClient(sb, clientId);
    if (!client) return json({ ok: false, error: { code: "not_found", message: "Client not found" }, correlationId }, { status: 404 });

    if (action === "status" || action === "find") {
      return json({ ...(await clientStatus(sb, client, action === "find")), correlationId });
    }

    if (action === "link") {
      const brandId = typeof input.brand_id === "string" && input.brand_id.trim() ? input.brand_id.trim() : null;
      if (brandId && !(await brandById(brandId))) {
        return json({ ok: false, error: { code: "no_brand", message: "That brand is not in ECD Connectors." }, correlationId }, { status: 200 });
      }
      const saved = await setClientBrand(sb, client.id, brandId);
      if (!saved.ok) return json({ ok: false, error: { code: "brand_taken", message: saved.message }, correlationId }, { status: 200 });
      if (!brandId) return json({ ok: true, correlationId, linked: null, auto_linked: false, note: null });
      return json({ ...(await clientStatus(sb, { ...client, connectors_brand_id: brandId }, false)), correlationId });
    }

    if (action === "connect_link") {
      if (!client.connectors_brand_id) {
        return json({ ok: false, error: { code: "not_linked", message: "Link this client to its ECD Connectors brand first." }, correlationId }, { status: 200 });
      }
      const link = await klaviyoConnectLink(client.connectors_brand_id);
      return json({ ok: true, correlationId, url: link.url, expires_at: link.expires_at });
    }

    return json({ ok: false, error: { code: "bad_request", message: `Unknown action ${JSON.stringify(action)}` }, correlationId }, { status: 400 });
  } catch (e) {
    const reason = e && typeof e === "object" && "reason" in e ? String((e as { reason: unknown }).reason) : "request_failed";
    return json({ ok: false, error: { code: reason, message: e instanceof Error ? e.message : "Unknown error" }, correlationId }, { status: 200 });
  }
});
