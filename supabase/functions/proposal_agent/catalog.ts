// The service catalog the proposal assistant picks lines from.
//
// 2026-12-01: the assistant stopped writing lines free-hand (only 11 of 125 proposal lines had a catalog link, so
// Chronos guessed which template each line belonged to). Every line names a catalog item or is custom with a reason.
// 2026-12-02 (Zak's line item matching, slice 3 of 5): the catalog is now the Chronos master catalog in the ECD Hub
// (chronos-catalog, action "catalog"), not this app's own 16 services. A line carries the item's stable key, the
// template version it was priced on and, for paid ads, the ad-spend band; Chronos matches on those and stops
// guessing. If the Hub cannot be read the assistant falls back to the local catalog (template_slug links), so a Hub
// outage never stops a proposal.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const HUB_CATALOG_URL = "https://avvitrgppzroveurlxrl.supabase.co/functions/v1/chronos-catalog";

export type CatalogService = {
  /** Hub item key (e.g. "full_impl"), or a local template slug when source is "local". */
  slug: string;
  name: string;
  description: string | null;
  source: "hub" | "local";
  price_kind: "one_time" | "monthly" | null;
  one_time_price: number | null;
  one_time_label: string | null;
  monthly_price: number | null;
  monthly_label: string | null;
  /** A list price that is a starting point ("from $12,000"). */
  price_from: boolean;
  /** Per-unit price, e.g. $175 per hour for web hours. */
  price_per_unit: number | null;
  unit: string | null;
  /** website | retention | paid_ads: this app's xero_service_key names, so invoicing codes the line. */
  xero_service_key: string | null;
  /** Hub only: the template version the line is priced on (capacity.template_versions.id). */
  template_version_id: string | null;
  /** Hub only: ad-spend bands a paid item is priced by ("band:5K-10K"), from its template's task options. */
  bands: string[];
};

type HubItem = {
  key?: string;
  name?: string;
  price_kind?: string;
  revenue_dept?: string;
  list_price?: number | null;
  price_from?: boolean | null;
  price_per_unit?: number | null;
  unit?: string | null;
  units_label?: string | null;
  parts?: Array<{ key?: string; name?: string; price_kind?: string; list_price?: number | null }> | null;
  template?: { version_id?: string | null; tasks?: Array<{ option_key?: string | null }> | null } | null;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One Hub catalog item as a CatalogService. Pure, tested. A setup item with a monthly part is one line. */
export function fromHubItem(i: HubItem): CatalogService | null {
  const key = String(i.key ?? "").trim();
  const name = String(i.name ?? "").trim();
  if (!key || !name) return null;
  const monthlyPart = (i.parts ?? []).find((p) => p?.price_kind === "monthly");
  const isMonthly = i.price_kind === "monthly";
  const bands = [...new Set((i.template?.tasks ?? []).map((t) => String(t?.option_key ?? "")).filter((o) => o.startsWith("band:")))];
  const dept = String(i.revenue_dept ?? "");
  return {
    slug: key,
    name,
    description: monthlyPart ? `Setup plus monthly ${monthlyPart.name ?? "upkeep"} on the same line` : null,
    source: "hub",
    price_kind: isMonthly ? "monthly" : "one_time",
    one_time_price: isMonthly ? null : num(i.list_price),
    one_time_label: null,
    monthly_price: isMonthly ? num(i.list_price) : num(monthlyPart?.list_price),
    monthly_label: null,
    price_from: i.price_from === true,
    price_per_unit: num(i.price_per_unit),
    unit: i.unit && i.unit !== "none" ? String(i.unit) : null,
    xero_service_key: ["website", "retention", "paid_ads"].includes(dept) ? dept : null,
    template_version_id: i.template?.version_id ? String(i.template.version_id) : null,
    bands,
  };
}

async function readHubCatalog(): Promise<CatalogService[]> {
  const key = Deno.env.get("CHRONOS_CATALOG_KEY") ?? "";
  if (!key) throw new Error("CHRONOS_CATALOG_KEY is not set");
  const res = await fetch(HUB_CATALOG_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-catalog-key": key },
    body: JSON.stringify({ action: "catalog" }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; items?: HubItem[]; error?: string } | null;
  if (!res.ok || !body?.ok || !Array.isArray(body.items)) throw new Error(`chronos-catalog ${res.status}: ${body?.error ?? "no items"}`);
  const items = body.items.map(fromHubItem).filter((x): x is CatalogService => Boolean(x));
  if (!items.length) throw new Error("chronos-catalog returned no usable items");
  return items;
}

async function readLocalCatalog(sb: SupabaseClient): Promise<CatalogService[]> {
  const { data, error } = await sb
    .from("revenue_opportunity_templates")
    .select("slug, name, description, one_time_price, one_time_label, monthly_price, monthly_label, xero_service_key")
    .eq("is_active", true)
    .order("display_order", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((s) => s.slug && s.name)
    .map((s) => ({
      slug: String(s.slug),
      name: String(s.name),
      description: (s.description as string | null) ?? null,
      source: "local" as const,
      price_kind: null,
      one_time_price: num(s.one_time_price),
      one_time_label: (s.one_time_label as string | null) ?? null,
      monthly_price: num(s.monthly_price),
      monthly_label: (s.monthly_label as string | null) ?? null,
      price_from: false,
      price_per_unit: null,
      unit: null,
      xero_service_key: (s.xero_service_key as string | null) ?? null,
      template_version_id: null,
      bands: [],
    }));
}

/** The Hub catalog, or the local one when the Hub cannot be read (logged, never thrown). */
export async function readServiceCatalog(sb: SupabaseClient): Promise<CatalogService[]> {
  try {
    return await readHubCatalog();
  } catch (e) {
    console.error("proposal_agent: Hub catalog unavailable, using the local catalog:", e instanceof Error ? e.message : e);
    return await readLocalCatalog(sb);
  }
}

const money = (n: number | null) => (n == null ? null : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

/** The block for the system prompt. Pure, tested. */
export function catalogPrompt(services: CatalogService[]): string {
  if (!services.length) return "";
  const rows = services.map((s) => {
    const prices = [
      s.price_per_unit != null ? `${money(s.price_per_unit)} per ${s.unit ?? "unit"}` : null,
      s.one_time_price != null ? `${s.price_from ? "from " : ""}${money(s.one_time_price)} one-time${s.one_time_label ? ` (${s.one_time_label})` : ""}` : null,
      s.monthly_price != null ? `${s.price_from && s.one_time_price == null ? "from " : ""}${money(s.monthly_price)}/month${s.monthly_label ? ` (${s.monthly_label})` : ""}` : null,
    ].filter(Boolean).join(", ");
    const desc = (s.description ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    const bands = s.bands.length ? ` Ad-spend bands: ${s.bands.join(", ")}.` : "";
    const unit = s.unit ? ` Sold in ${s.unit}.` : "";
    return `- ${s.slug}: ${s.name}${prices ? ` [list price ${prices}]` : ""}${desc ? `. ${desc}` : ""}${unit}${bands}`;
  });
  const hasBands = services.some((s) => s.bands.length);
  return [
    "SERVICE CATALOG (what ECD sells; key: name [list price]):",
    ...rows,
    "",
    "LINE ITEMS AND THE CATALOG:",
    "- Every line item you write sets catalog_slug to the catalog key it sells (for example \"full_impl\"). When a catalog item covers the line, set its key, even if you rename the line for the client or the price differs from the list price. The key is how the team plans the hours behind the line, so pick the closest real match.",
    "- Only when no catalog item fits (genuinely new or one-off work), set catalog_slug to null and give custom_reason: one short line on why. Never force a line onto an unrelated item to avoid writing custom_reason.",
    "- One line sells one item. Do not merge two catalog items into one line. An item with a setup price and a monthly price is still one line, with both prices on it.",
    hasBands
      ? "- A paid ads item priced by ad-spend band: set ad_spend_band to the band matching the client's monthly ad spend, copied exactly from that item's list. If the spend is unknown, leave it null rather than guess."
      : "",
    "- An item sold in units (hours, flows, pages, launches...): set units to how many the line sells, from the user or the source (20 web hours: units 20). If it is not stated, work it out from the price only when the per-unit price makes it exact; otherwise leave units null. Items without a unit: units null.",
    "- The list price is a reference, not a rule: use the price the user or the source gives. Never invent a price because the catalog has one; ask if the price is unknown.",
  ].filter(Boolean).join("\n");
}
