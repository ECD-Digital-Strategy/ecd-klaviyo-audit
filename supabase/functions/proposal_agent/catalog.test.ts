import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { catalogPrompt, fromHubItem, type CatalogService } from "./catalog.ts";
import { type CatalogIndex, validateDraft, validateEditSet } from "./validate.ts";

const hub = (over: Partial<CatalogService>): CatalogService => ({
  slug: "full_impl", name: "Full Klaviyo implementation", description: null, source: "hub", price_kind: "one_time",
  one_time_price: 6000, one_time_label: null, monthly_price: null, monthly_label: null, price_from: false,
  price_per_unit: null, unit: "flows", xero_service_key: "retention", template_version_id: "v-full", bands: [], ...over,
});
const CATALOG: CatalogIndex = new Map([
  ["full_impl", hub({})],
  ["paid_social", hub({ slug: "paid_social", name: "Paid social", price_kind: "monthly", one_time_price: null, xero_service_key: "paid_ads", template_version_id: "v-paid", bands: ["band:Up to 5K", "band:5K-10K"] })],
  ["web-hours", { ...hub({ slug: "web-hours", name: "Hourly web work" }), source: "local", template_version_id: null }],
]);
const LINE = { name: "Klaviyo build", description: "d", content: "c", one_time_price: 5000, monthly_price: null };
const draft = (line: Record<string, unknown>) => ({ title: "T", summary: "s", content_blocks: [{ title: "A", content: "x" }], line_items: [line] });
const CTX = { blockKeys: new Set(["b1"]), itemIds: new Set(["i1"]), contractSlugs: new Set(["msa"]), catalog: CATALOG };

Deno.test("catalog: a Hub pick is stamped with what Chronos matches on and the invoicing department", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "full_impl", custom_reason: "x" }), { catalog: CATALOG });
  assert(r.ok);
  if (r.ok) {
    const li = r.value.line_items[0];
    assertEquals([li.catalog_slug, li.custom_reason, li.catalog_item_key, li.template_version_id, li.xero_service_key], ["full_impl", null, "full_impl", "v-full", "retention"]);
  }
});

Deno.test("catalog: a paid line's band must be one of the item's bands; unknown spend stays null", () => {
  const ok = validateDraft(draft({ ...LINE, monthly_price: 2000, one_time_price: null, catalog_slug: "paid_social", ad_spend_band: "band:5K-10K" }), { catalog: CATALOG });
  assert(ok.ok);
  if (ok.ok) assertEquals(ok.value.line_items[0].ad_spend_band, "band:5K-10K");
  const bad = validateDraft(draft({ ...LINE, catalog_slug: "paid_social", ad_spend_band: "band:50K" }), { catalog: CATALOG });
  assert(!bad.ok);
  if (!bad.ok) assertStringIncludes(bad.error, "not one of paid_social's bands");
  assert(validateDraft(draft({ ...LINE, catalog_slug: "paid_social", ad_spend_band: null }), { catalog: CATALOG }).ok);
});

Deno.test("catalog: a band on an item without bands is dropped, not an error", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "full_impl", ad_spend_band: "band:5K-10K" }), { catalog: CATALOG });
  assert(r.ok);
  if (r.ok) assertEquals(r.value.line_items[0].ad_spend_band, null);
});

Deno.test("catalog: a local (fallback) pick links the slug only", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "web-hours" }), { catalog: CATALOG });
  assert(r.ok);
  if (r.ok) assertEquals([r.value.line_items[0].catalog_slug, r.value.line_items[0].catalog_item_key], ["web-hours", undefined]);
});

Deno.test("catalog: an unknown key is refused; a custom line needs a reason", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "made-up" }), { catalog: CATALOG });
  assert(!r.ok);
  if (!r.ok) assertStringIncludes(r.error, "not in the SERVICE CATALOG");
  assert(!validateDraft(draft({ ...LINE, catalog_slug: null }), { catalog: CATALOG }).ok);
  assert(validateDraft(draft({ ...LINE, catalog_slug: null, custom_reason: "one-off holiday video" }), { catalog: CATALOG }).ok);
});

Deno.test("catalog: no catalog loaded means no catalog check (a read failure never blocks a draft)", () => {
  assert(validateDraft(draft({ ...LINE })).ok);
});

Deno.test("catalog: edits check added lines and a changed link, not untouched fields", () => {
  assert(!validateEditSet({ summary: "s", operations: [{ op: "add_line_item", item: { ...LINE } }] }, CTX).ok);
  assert(validateEditSet({ summary: "s", operations: [{ op: "add_line_item", item: { ...LINE, catalog_slug: "full_impl" } }] }, CTX).ok);
  assert(validateEditSet({ summary: "s", operations: [{ op: "update_line_item", item_id: "i1", patch: { name: "New name" } }] }, CTX).ok);
  assert(!validateEditSet({ summary: "s", operations: [{ op: "update_line_item", item_id: "i1", patch: { catalog_slug: "nope" } }] }, CTX).ok);
  const relink = { op: "update_line_item", item_id: "i1", patch: { catalog_slug: "paid_social", ad_spend_band: "band:Up to 5K" } };
  const r = validateEditSet({ summary: "s", operations: [relink] }, CTX);
  assert(r.ok);
  assertEquals([relink.patch.catalog_slug, (relink.patch as Record<string, unknown>).template_version_id], ["paid_social", "v-paid"]);
});

Deno.test("fromHubItem: a setup item with a monthly part is one line with both prices; bands come from the template", () => {
  const pp = fromHubItem({
    key: "postpilot", name: "PostPilot setup", price_kind: "one_time", revenue_dept: "retention", list_price: 2500, unit: "none",
    parts: [{ key: "postpilot_monthly", name: "PostPilot upkeep", price_kind: "monthly", list_price: 500 }],
    template: { version_id: "v-pp", tasks: [{ option_key: null }] },
  });
  assertEquals([pp?.one_time_price, pp?.monthly_price, pp?.xero_service_key, pp?.template_version_id, pp?.unit], [2500, 500, "retention", "v-pp", null]);
  const ps = fromHubItem({
    key: "paid_social", name: "Paid social", price_kind: "monthly", revenue_dept: "paid_ads", list_price: null,
    template: { version_id: "v-ps", tasks: [{ option_key: "band:5K-10K" }, { option_key: "band:5K-10K" }, { option_key: "band:Up to 5K" }, { option_key: null }] },
  });
  assertEquals(ps?.bands, ["band:5K-10K", "band:Up to 5K"]);
  assertEquals(fromHubItem({ key: "", name: "x" }), null);
});

Deno.test("catalogPrompt: lists keys, prices, per-unit prices and bands, with the rules", () => {
  const text = catalogPrompt([
    hub({ slug: "web_hours", name: "Hourly web work", one_time_price: null, price_per_unit: 175, unit: "hours" }),
    hub({ slug: "tier_4", name: "Klaviyo Tier 4", price_kind: "monthly", one_time_price: null, monthly_price: 12000, price_from: true }),
    CATALOG.get("paid_social")!,
  ]);
  assertStringIncludes(text, "- web_hours: Hourly web work [list price $175 per hours]");
  assertStringIncludes(text, "- tier_4: Klaviyo Tier 4 [list price from $12,000/month]");
  assertStringIncludes(text, "Ad-spend bands: band:Up to 5K, band:5K-10K.");
  assertStringIncludes(text, "set ad_spend_band");
  assertEquals(catalogPrompt([]), "");
});

Deno.test("units: kept for an item sold in units, dropped for one without, refused when not a positive number", () => {
  const hours: CatalogIndex = new Map([
    ["web_hours", hub({ slug: "web_hours", name: "Hourly web work", unit: "hours", one_time_price: null, price_per_unit: 175, template_version_id: "v-web", xero_service_key: "website" })],
    ["tier_2", hub({ slug: "tier_2", name: "Klaviyo Tier 2", unit: null, price_kind: "monthly" })],
  ]);
  const ok = validateDraft(draft({ ...LINE, one_time_price: 3500, catalog_slug: "web_hours", units: 20 }), { catalog: hours });
  assert(ok.ok);
  if (ok.ok) assertEquals(ok.value.line_items[0].units, 20);
  const dropped = validateDraft(draft({ ...LINE, monthly_price: 5500, one_time_price: null, catalog_slug: "tier_2", units: 3 }), { catalog: hours });
  assert(dropped.ok);
  if (dropped.ok) assertEquals(dropped.value.line_items[0].units, null);
  const bad = validateDraft(draft({ ...LINE, catalog_slug: "web_hours", units: -2 }), { catalog: hours });
  assert(!bad.ok);
  if (!bad.ok) assertStringIncludes(bad.error, "units must be a positive number");
  const custom = validateDraft(draft({ ...LINE, catalog_slug: null, custom_reason: "one-off", units: 5 }), { catalog: hours });
  assert(custom.ok);
  if (custom.ok) assertEquals(custom.value.line_items[0].units, null);
});
