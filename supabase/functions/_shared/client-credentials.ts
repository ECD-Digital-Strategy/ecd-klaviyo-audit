// Which Klaviyo and Shopify credentials a client's reads use, decided in one place.
//
// What it is for: every function that reads a client's Klaviyo account or Shopify store asks here instead of reading
// client_secrets itself. What it is never for: writing a Connectors token anywhere, or deleting a stored secret.
//
//   An existing client is linked to its ECD Connectors brand (clients.connectors_brand_id). When that brand holds a
//   Klaviyo (or Shopify) connection, the read uses a short-lived token from ECD Connectors (connectors-tokens.ts). A
//   connection there that needs attention is an error in words ("reconnect Klaviyo in ECD Connectors"), never a quiet
//   fall back to an old pasted key.
//   A prospect (clients.is_outreach) and a company ECD Connectors doesn't hold keep today's stored credentials: the
//   pasted Klaviyo private key, and the Shopify admin token, OAuth token or client-credentials app secret.
//
// LINKING. A client with no link that is not a prospect is linked the first time it is read here, to the one brand
// whose website has the same host as the client's website_url (matchBrandByWebsite), unless another client already
// holds that brand. The link is stored once found. If ECD Connectors can't be asked, an unlinked client just keeps its
// stored credentials.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decryptString, encryptString } from "./crypto.ts";
import { exchangeClientCredentials, normalizeShopDomain } from "./shopify-api.ts";
import {
  brandById,
  brands,
  ConnectorsTokenError,
  defaultClient,
  holdsConnection,
  klaviyoAuthHeader,
  klaviyoToken,
  matchBrandByWebsite,
  shopifyToken,
  type TokensClient,
} from "./connectors-tokens.ts";

type Sb = SupabaseClient;

export type CredentialSource = "connectors" | "stored";

/** Klaviyo's Authorization header value for the client, and where it came from. */
export type KlaviyoAuth = { header: string; source: CredentialSource; brandId: string | null; accountId: string | null };

export type ShopifyAccess =
  | {
      ok: true;
      domain: string;
      token: string;
      source: CredentialSource;
      /** The scopes the token carries: from ECD Connectors, or as last recorded on shopify_connections. */
      scopes: string[];
      brandId: string | null;
    }
  | {
      ok: false;
      /** no_connection: nothing to read with. connectors: ECD Connectors said no, in message. exchange_failed: the
       *  stored client-credentials app was refused. unreadable: the stored secret would not decrypt. */
      reason: "no_connection" | "connectors" | "exchange_failed" | "unreadable";
      message: string;
      status?: number;
    };

type ClientRow = { id: string; connectors_brand_id: string | null; is_outreach: boolean | null; website_url: string | null };
export type CredentialDeps = { connectors?: TokensClient | null };

async function readClient(sb: Sb, clientId: string): Promise<ClientRow> {
  const { data, error } = await sb.from("clients")
    .select("id, connectors_brand_id, is_outreach, website_url")
    .eq("id", clientId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the client: ${error.message}`);
  if (!data) throw new Error("Client not found");
  return data as ClientRow;
}

const connectorsOf = async (deps: CredentialDeps) => deps.connectors ?? await defaultClient();

/**
 * The client's ECD Connectors brand to link, found by its website, and stored: null for a prospect, a client already
 * linked, no single match, a brand another client holds, or a write that lost a race. Throws only what ECD Connectors
 * throws (ConnectorsTokenError); linkedBrandId() swallows that.
 */
export async function autoLinkBrand(sb: Sb, client: ClientRow, deps: CredentialDeps = {}): Promise<string | null> {
  if (client.connectors_brand_id) return client.connectors_brand_id;
  if (client.is_outreach) return null;
  const match = matchBrandByWebsite(client.website_url, await brands(await connectorsOf(deps)));
  if (!match) return null;
  const { data: taken, error: takenErr } = await sb.from("clients")
    .select("id")
    .eq("connectors_brand_id", match.id)
    .neq("id", client.id)
    .limit(1);
  if (takenErr || (taken ?? []).length > 0) return null;
  const { data: saved, error } = await sb.from("clients")
    .update({ connectors_brand_id: match.id })
    .eq("id", client.id)
    .is("connectors_brand_id", null)
    .select("connectors_brand_id");
  if (error || !(saved ?? []).length) return null;
  return match.id;
}

/** The client's brand: its link, or the one auto-linked now. null when it has none or ECD Connectors can't be asked. */
async function linkedBrandId(sb: Sb, client: ClientRow, deps: CredentialDeps): Promise<string | null> {
  if (client.connectors_brand_id) return client.connectors_brand_id;
  try {
    return await autoLinkBrand(sb, client, deps);
  } catch {
    return null; // not configured, or ECD Connectors is down: an unlinked client keeps its stored credentials
  }
}

/**
 * Whether a pasted Klaviyo key or Shopify token must be refused for this client: it is (or, by its website, now becomes)
 * linked to an ECD Connectors brand, so its credentials belong there. Returns the brand id to refuse with, or null for a
 * prospect or a company ECD Connectors doesn't hold. If ECD Connectors can't be asked, an unlinked client is not refused.
 * A stored key the client already has still reads until it is connected in ECD Connectors (klaviyoAuthFor).
 */
export async function connectorsBrandRefusingPaste(sb: Sb, clientId: string, deps: CredentialDeps = {}): Promise<string | null> {
  return await linkedBrandId(sb, await readClient(sb, clientId), deps);
}

/** What a refused paste says: where the client's credentials live and how to connect them. */
export const pasteRefusedMessage = (source: "Klaviyo" | "Shopify") =>
  `This client is in ECD Connectors, so its ${source} credentials live there. Connect ${source} for it in ECD Connectors (on the client page, Copy Connect Link, or https://connectors.ecdigitalstrategy.com) instead of pasting a key.`;

/**
 * The Authorization header value for the client's Klaviyo reads. inlineKey is a key just pasted for a client that
 * reads with a stored key: it is stored (encrypted) and used. Throws in words when there is nothing to read with, or
 * when the client's ECD Connectors Klaviyo connection needs attention.
 */
export async function klaviyoAuthFor(sb: Sb, clientId: string, opts: { inlineKey?: string | null } & CredentialDeps = {}): Promise<KlaviyoAuth> {
  const client = await readClient(sb, clientId);
  const brandId = await linkedBrandId(sb, client, opts);
  if (brandId) {
    const c = await connectorsOf(opts);
    const brand = await brandById(brandId, c);
    if (!brand) throw new ConnectorsTokenError("no_brand", "klaviyo", "This client's ECD Connectors brand is not in ECD Connectors any more. Pick its brand again on the client page.");
    if (holdsConnection(brand, "klaviyo")) {
      try {
        const t = await klaviyoToken(brandId, [], c);
        return { header: klaviyoAuthHeader(t), source: "connectors", brandId, accountId: t.account_id || null };
      } catch (e) {
        // Disconnected since the brand list was read: no connection there, so the stored key (if any) is the one.
        if (!(e instanceof ConnectorsTokenError && e.reason === "not_connected")) throw e;
      }
    }
  }

  // A linked client's credentials belong in ECD Connectors: a key pasted for it is not stored (klaviyo_connect_client
  // refuses one too). Its old stored key, if any, still reads until Klaviyo is connected there.
  const inline = brandId ? "" : (opts.inlineKey ?? "").trim();
  if (inline) {
    const enc = await encryptString(inline);
    const { error } = await sb.from("client_secrets").upsert({
      client_id: clientId,
      klaviyo_private_key_ciphertext: enc.ciphertext,
      klaviyo_private_key_iv: enc.iv,
      klaviyo_private_key_alg: enc.alg,
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    if (error) throw new Error(`Could not save the Klaviyo key: ${error.message}`);
    return { header: `Klaviyo-API-Key ${inline}`, source: "stored", brandId, accountId: null };
  }

  const { data, error } = await sb.from("client_secrets")
    .select("klaviyo_private_key_ciphertext, klaviyo_private_key_iv")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.klaviyo_private_key_ciphertext || !data?.klaviyo_private_key_iv) {
    throw new Error(brandId
      ? "Klaviyo is not connected for this client in ECD Connectors. Connect Klaviyo from the client page."
      : "No Klaviyo key stored for this client");
  }
  const key = await decryptString(data.klaviyo_private_key_ciphertext, data.klaviyo_private_key_iv);
  return { header: `Klaviyo-API-Key ${key}`, source: "stored", brandId, accountId: null };
}

/**
 * Link a client to an ECD Connectors brand (brandId), or clear its link (null). Refuses, in words, a brand another
 * client holds. The caller has checked the brand exists.
 */
export async function setClientBrand(sb: Sb, clientId: string, brandId: string | null): Promise<{ ok: true } | { ok: false; message: string }> {
  if (brandId) {
    const { data: taken, error: takenErr } = await sb.from("clients")
      .select("id, company_name")
      .eq("connectors_brand_id", brandId)
      .neq("id", clientId)
      .limit(1);
    if (takenErr) throw new Error(`Could not check the brand: ${takenErr.message}`);
    const other = (taken ?? [])[0] as { company_name?: string | null } | undefined;
    if (other) return { ok: false, message: `That ECD Connectors brand is already linked to ${other.company_name || "another client"}.` };
  }
  const { error } = await sb.from("clients").update({ connectors_brand_id: brandId }).eq("id", clientId);
  if (error) {
    if (error.code === "23505") return { ok: false, message: "That ECD Connectors brand is already linked to another client." };
    throw new Error(`Could not save the brand: ${error.message}`);
  }
  return { ok: true };
}

/** A store read through ECD Connectors: the brand, its store and a token. */
export type ConnectorsStore = { ok: true; brandId: string; brandName: string; domain: string; token: string } | { ok: false; message: string };

/**
 * The Shopify store ECD Connectors holds for a brand: the given brandId, else the one brand on this website's host.
 * Not found, not connected and ECD Connectors' refusals come back as a message, never a throw.
 */
export async function connectorsStoreFor(brandId: string | null, website: string | null | undefined, deps: CredentialDeps = {}): Promise<ConnectorsStore> {
  try {
    const c = await connectorsOf(deps);
    const brand = brandId ? await brandById(brandId, c) : matchBrandByWebsite(website, await brands(c));
    if (!brand) {
      return {
        ok: false,
        message: brandId
          ? "This client's ECD Connectors brand is not in ECD Connectors any more. Pick its brand again on the client page."
          : "No single ECD Connectors brand has this website, so there is no ECD Connectors store to use.",
      };
    }
    if (!holdsConnection(brand, "shopify")) {
      return { ok: false, message: `Shopify is not connected for ${brand.name} in ECD Connectors. Connect the store there first, then retry.` };
    }
    const t = await shopifyToken(brand.id, [], c);
    const domain = normalizeShopDomain(t.shop_domain);
    if (!domain) return { ok: false, message: `ECD Connectors gave a store domain this app can't read (${t.shop_domain}).` };
    return { ok: true, brandId: brand.id, brandName: brand.name, domain, token: t.access_token };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "ECD Connectors refused the Shopify token." };
  }
}

/** The store and Admin API token for the client's Shopify reads, or why there is none. Never throws for a missing or
 *  broken connection; only for a failed read of this app's own tables. */
export async function shopifyAccessFor(sb: Sb, clientId: string, deps: CredentialDeps = {}): Promise<ShopifyAccess> {
  const client = await readClient(sb, clientId);
  const brandId = await linkedBrandId(sb, client, deps);
  if (brandId) {
    try {
      const c = await connectorsOf(deps);
      const brand = await brandById(brandId, c);
      if (!brand) {
        return { ok: false, reason: "connectors", message: "This client's ECD Connectors brand is not in ECD Connectors any more. Pick its brand again on the client page." };
      }
      if (holdsConnection(brand, "shopify")) {
        const t = await shopifyToken(brandId, [], c);
        const domain = normalizeShopDomain(t.shop_domain);
        if (!domain) return { ok: false, reason: "connectors", message: `ECD Connectors gave a store domain this app can't read (${t.shop_domain}).` };
        return { ok: true, domain, token: t.access_token, source: "connectors", scopes: t.scopes, brandId };
      }
    } catch (e) {
      if (!(e instanceof ConnectorsTokenError && e.reason === "not_connected")) {
        return { ok: false, reason: "connectors", message: e instanceof Error ? e.message : "ECD Connectors refused the Shopify token." };
      }
    }
  }

  const [{ data: conn, error: connErr }, { data: sec, error: secErr }] = await Promise.all([
    sb.from("shopify_connections").select("shop_domain, auth_method, app_client_id, scopes").eq("client_id", clientId).maybeSingle(),
    sb.from("client_secrets").select("shopify_admin_token_ciphertext, shopify_admin_token_iv").eq("client_id", clientId).maybeSingle(),
  ]);
  if (connErr) throw connErr;
  if (secErr) throw secErr;
  const domain = normalizeShopDomain(conn?.shop_domain ?? "");
  if (!domain || !sec?.shopify_admin_token_ciphertext || !sec?.shopify_admin_token_iv) {
    return { ok: false, reason: "no_connection", message: "This client has no Shopify connection saved yet." };
  }
  let stored: string;
  try {
    stored = await decryptString(sec.shopify_admin_token_ciphertext, sec.shopify_admin_token_iv);
  } catch {
    return { ok: false, reason: "unreadable", message: "The saved Shopify connection could not be read. Connect the store again." };
  }
  const recorded = (conn?.scopes as { granted?: unknown } | null)?.granted;
  const scopes = Array.isArray(recorded) ? recorded.filter((s): s is string => typeof s === "string") : [];
  // Only client_credentials stores a secret that has to be exchanged; admin_token and oauth store a usable token.
  if (conn?.auth_method === "client_credentials") {
    const grant = await exchangeClientCredentials(domain, String(conn.app_client_id ?? ""), stored);
    if (!grant.ok) {
      return { ok: false, reason: "exchange_failed", message: `Shopify token exchange failed (${grant.status}): ${grant.error}`, status: grant.status };
    }
    return { ok: true, domain, token: grant.token, source: "stored", scopes, brandId };
  }
  return { ok: true, domain, token: stored, source: "stored", scopes, brandId };
}
