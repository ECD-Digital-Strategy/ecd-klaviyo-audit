// The service catalog the proposal assistant picks lines from (Emil, 2026-12-01). Until now it never saw the catalog
// (revenue_opportunity_templates): it wrote every line free-hand, so only 11 of 125 proposal lines carried a catalog
// link and Chronos had to guess which template each line belongs to (Zak's "Line item matching" plan). Now every line
// the assistant writes either names a catalog slug (renamed for the client if it wants) or is marked custom with a
// reason. When the Hub catalog on capacity.offers exists, this list is what gets swapped.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type CatalogService = {
  slug: string;
  name: string;
  description: string | null;
  one_time_price: number | null;
  one_time_label: string | null;
  monthly_price: number | null;
  monthly_label: string | null;
  xero_service_key: string | null;
};

const money = (n: number | null) => (n == null ? null : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

export async function readServiceCatalog(sb: SupabaseClient): Promise<CatalogService[]> {
  const { data, error } = await sb
    .from("revenue_opportunity_templates")
    .select("slug, name, description, one_time_price, one_time_label, monthly_price, monthly_label, xero_service_key")
    .eq("is_active", true)
    .order("display_order", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as CatalogService[]).filter((s) => s.slug && s.name);
}

/** The block for the system prompt. Pure, tested. */
export function catalogPrompt(services: CatalogService[]): string {
  if (!services.length) return "";
  const rows = services.map((s) => {
    const prices = [
      s.one_time_price != null ? `${money(s.one_time_price)} one-time${s.one_time_label ? ` (${s.one_time_label})` : ""}` : null,
      s.monthly_price != null ? `${money(s.monthly_price)}/month${s.monthly_label ? ` (${s.monthly_label})` : ""}` : null,
    ].filter(Boolean).join(", ");
    const desc = (s.description ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    return `- ${s.slug}: ${s.name}${prices ? ` [list price ${prices}]` : ""}${desc ? `. ${desc}` : ""}`;
  });
  return [
    "SERVICE CATALOG (what ECD sells; slug: name [list price]. Description):",
    ...rows,
    "",
    "LINE ITEMS AND THE CATALOG:",
    "- Every line item you write sets catalog_slug. When a catalog service covers the line, set its slug, even if you rename the line for the client or the price differs from the list price. The slug is how the team plans the hours behind the line, so pick the closest real match.",
    "- Only when no catalog service fits (a genuinely new or one-off piece of work), set catalog_slug to null and give custom_reason: one short line on why. Never force a line onto an unrelated service to avoid writing custom_reason.",
    "- One line sells one service. Do not merge two catalog services into one line.",
    "- The list price is a reference, not a rule: use the price the user or the source gives. Never invent a price because the catalog has one; ask if the price is unknown.",
  ].join("\n");
}
