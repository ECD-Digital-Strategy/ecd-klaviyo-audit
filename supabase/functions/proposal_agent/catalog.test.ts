import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { catalogPrompt } from "./catalog.ts";
import { validateDraft, validateEditSet } from "./validate.ts";

const SLUGS = new Set(["full-implementation", "web-hours"]);
const LINE = { name: "Klaviyo build", description: "d", content: "c", one_time_price: 5000, monthly_price: null };
const draft = (line: Record<string, unknown>) => ({ title: "T", summary: "s", content_blocks: [{ title: "A", content: "x" }], line_items: [line] });
const CTX = { blockKeys: new Set(["b1"]), itemIds: new Set(["i1"]), contractSlugs: new Set(["msa"]), catalogSlugs: SLUGS };

Deno.test("catalog: a line with a real catalog slug passes and drops any custom reason", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "full-implementation", custom_reason: "x" }), { catalogSlugs: SLUGS });
  assert(r.ok);
  if (r.ok) assertEquals([r.value.line_items[0].catalog_slug, r.value.line_items[0].custom_reason], ["full-implementation", null]);
});

Deno.test("catalog: an unknown slug is refused with a usable message", () => {
  const r = validateDraft(draft({ ...LINE, catalog_slug: "made-up" }), { catalogSlugs: SLUGS });
  assert(!r.ok);
  if (!r.ok) assertStringIncludes(r.error, "not in the SERVICE CATALOG");
});

Deno.test("catalog: a custom line needs a reason; with one it passes", () => {
  assert(!validateDraft(draft({ ...LINE, catalog_slug: null }), { catalogSlugs: SLUGS }).ok);
  assert(!validateDraft(draft({ ...LINE }), { catalogSlugs: SLUGS }).ok);
  assert(validateDraft(draft({ ...LINE, catalog_slug: null, custom_reason: "one-off holiday video" }), { catalogSlugs: SLUGS }).ok);
});

Deno.test("catalog: no catalog loaded means no catalog check (a read failure never blocks a draft)", () => {
  assert(validateDraft(draft({ ...LINE })).ok);
});

Deno.test("catalog: edits check added lines and a changed link, not untouched fields", () => {
  assert(!validateEditSet({ summary: "s", operations: [{ op: "add_line_item", item: { ...LINE } }] }, CTX).ok);
  assert(validateEditSet({ summary: "s", operations: [{ op: "add_line_item", item: { ...LINE, catalog_slug: "web-hours" } }] }, CTX).ok);
  assert(validateEditSet({ summary: "s", operations: [{ op: "update_line_item", item_id: "i1", patch: { name: "New name" } }] }, CTX).ok);
  assert(!validateEditSet({ summary: "s", operations: [{ op: "update_line_item", item_id: "i1", patch: { catalog_slug: "nope" } }] }, CTX).ok);
  assert(!validateEditSet({ summary: "s", operations: [{ op: "update_line_item", item_id: "i1", patch: { catalog_slug: null } }] }, CTX).ok);
});

Deno.test("catalogPrompt: lists services with list prices and the rules", () => {
  const text = catalogPrompt([
    { slug: "web-hours", name: "Hourly web work", description: "Developer hours", one_time_price: 150, one_time_label: "per hour", monthly_price: null, monthly_label: null, xero_service_key: "website" },
  ]);
  assertStringIncludes(text, "- web-hours: Hourly web work [list price $150 one-time (per hour)]. Developer hours");
  assertStringIncludes(text, "custom_reason");
  assertEquals(catalogPrompt([]), "");
});
