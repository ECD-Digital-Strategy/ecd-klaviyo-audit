// Public audit report fetch by share token. Deployed with --no-verify-jwt:
// anonymous clients call this with only the anon apikey. All data access uses
// the service role after validating the token server-side (the audits table
// and its report-related child tables no longer have anon RLS policies for
// this path -- the previous "public can read published audits by share
// token" policies only checked that a token existed, not that it matched the
// caller's, which made every published report enumerable via a plain anon
// query). This function returns the same raw row shapes the frontend used to
// fetch directly so the existing client-side enrichment logic (revenue
// opportunity computation, account snapshot extraction, etc.) keeps working
// unchanged.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  newestPerKind,
  redactExecutiveSummary,
  redactKlaviyoSection,
  redactLayout,
  redactWebSection,
  teaserLockedTotal,
  teaserSections,
} from "../_shared/outreach-teaser.ts";
import { assertServiceRoleClient, requireStaffUserId } from "../_shared/auth.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { stripHiddenWebRows } from "./strip-hidden.ts";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers":
    "authorization, x-client-info, apikey, content-type, accept, origin, referer, user-agent",
  "access-control-allow-methods": "POST, OPTIONS",
};

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json; charset=utf-8",
      ...(init.headers ?? {}),
    },
    ...init,
  });
}

const FLOW_SNAPSHOT_SELECT =
  "id, audit_id, client_id, flow_id, name, status, trigger_type, archived, created_at_klaviyo, updated_at_klaviyo, fetched_at, action_count:raw->attributes->action_count, flow_actions:raw->relationships->flow_actions->data";
// Mirror of the same-named constants in src/lib/db.ts: project only the JSON paths the
// report UI actually reads out of `raw` (segment definitions, campaign audience refs)
// instead of the full blob. The frontend (fetchPublicAuditReportBundle) reassembles these
// narrow fields back into a `raw`-shaped object, so keep the field names (_definition,
// _audiences, etc.) in sync with db.ts.
//
// `_ecd_group_names`/`_ecd_metric_names` are account-wide lookup maps that get duplicated
// identically onto every single row's `raw` by the Klaviyo fetch -- selecting them per-row
// multiplied a ~40KB/~9KB map by hundreds of rows (tens of MB), which was the actual cause
// of WORKER_RESOURCE_LIMIT, dwarfing everything else in the payload. They're fetched once
// below via a single limit(1) row each and returned as top-level `groupNames`/`metricNames`
// instead.
const SEGMENT_SNAPSHOT_SELECT =
  "id, audit_id, client_id, segment_id, name, created_at_klaviyo, updated_at_klaviyo, fetched_at, is_hidden, display_name, display_notes, display_order, _definition:raw->attributes->definition, _definition_legacy:raw->definition";
const FORM_SNAPSHOT_SELECT =
  "id, audit_id, client_id, form_id, name, status, ab_test, created_at_klaviyo, updated_at_klaviyo, fetched_at, is_hidden, display_name, display_notes, display_order";
const CAMPAIGN_SNAPSHOT_SELECT =
  "id, audit_id, client_id, campaign_id, name, status, send_channel, created_at_klaviyo, updated_at_klaviyo, fetched_at, is_hidden, display_name, display_notes, display_order, _audiences:raw->attributes->audiences";
// Only what the web report reads off a page snapshot (WebPageSection,
// WebFindingCard): which shot it is and its image. The capture diagnostics in
// raw/metrics, the storage path and error text stay server side.
const WEB_PAGE_SNAPSHOT_SELECT =
  "id, audit_id, client_id, page_type, viewport, variant, url, screenshot_url, status, fetched_at";

/** Fields of the audit and client rows the public report never reads. */
const AUDIT_PRIVATE_FIELDS = ["context", "created_by"];
const CLIENT_PRIVATE_FIELDS = ["notes", "email", "hubspot_company_id", "created_by", "api_key_placeholder"];


type Row = Record<string, unknown>;
type Payload = Record<string, unknown>;

class NotFound extends Error {}

/** Redact the internal-only fields before anything is returned. This is a
 * public link: `audits.context` is the strategist's private brief and
 * `clients.notes` is internal, and the report renders neither. The same goes
 * for who created it, the client's own email and CRM ids, and anything the
 * report hides: hidden copy is taken out here rather than only hidden in the
 * browser. Redacted in place so the frontend gets the row shapes it expects. */
function redactAudit(row: Row): Row {
  for (const key of AUDIT_PRIVATE_FIELDS) delete row[key];
  row.executive_summary = redactExecutiveSummary(row.executive_summary);
  row.layout = redactLayout(row.layout);
  return row;
}
function redactClient(row: Row): Row {
  for (const key of CLIENT_PRIVATE_FIELDS) delete row[key];
  return row;
}

/** The web report's public payload, read live from the working tables. */
async function buildWebPayload(sb: SupabaseClient, audit: Row, preview: boolean): Promise<Payload> {
  const [webClient, webSections, pageSnaps, shopifySnaps] = await Promise.all([
    sb.from("clients").select("*").eq("id", audit.client_id).maybeSingle(),
    sb.from("audit_sections").select("*").eq("audit_id", audit.id),
    sb.from("web_page_snapshots").select(WEB_PAGE_SNAPSHOT_SELECT).eq("audit_id", audit.id).order("page_type").order("viewport"),
    // Newest first. Every refetch inserts another row, so without an order
    // the public link served an arbitrary one: Pipeliner's Cloud showed a
    // client $407,324 of a 7-day window days after the real 30-day figure of
    // $1.9M had been fetched.
    sb.from("shopify_data_snapshots").select("id, audit_id, client_id, snapshot_kind, timeframe_key, computed, fetched_at").eq("audit_id", audit.id).order("fetched_at", { ascending: false }),
  ]);
  if (webClient.error) throw webClient.error;
  if (webSections.error) throw webSections.error;
  if (pageSnaps.error) throw pageSnaps.error;
  if (shopifySnaps.error) throw shopifySnaps.error;
  if (!webClient.data) throw new NotFound();
  const isOutreach = audit.is_outreach === true;
  // Where the teaser's "Book a walkthrough" leads: Emil's booking link once he has set one,
  // and the short note on who made it (about_intro, from the Settings tab).
  const outreach = isOutreach
    ? ((await sb.from("outreach_settings").select("booking_url, about_intro").eq("id", "default").maybeSingle()).data as
      | { booking_url?: string | null; about_intro?: string | null }
      | null)
    : null;
  // Counted on the Outreach page's Overview: who opened their report after being
  // emailed (views before the email went out are Emil checking it), once per
  // visit (outreach_note_view). Emil's own links carry ?preview=1 and are not
  // counted. Best effort.
  if (isOutreach && !preview) await sb.rpc("outreach_note_view", { p_audit_id: audit.id }).then(() => {}, () => {});
  // Outreach audits (Emil, 2026-11-01) are a teaser: the strongest finding per page
  // and screen size, the rest only counted, and no roadmap, pricing or sales data.
  const rawWebSections = (webSections.data ?? []) as Row[];
  const servedSections = (isOutreach ? teaserSections(rawWebSections) : rawWebSections)
    .map(redactWebSection)
    .map(stripHiddenWebRows);
  return {
    audit,
    client: redactClient(webClient.data as Row),
    sections: servedSections,
    teaser: isOutreach
      ? { locked_total: teaserLockedTotal(rawWebSections), booking_url: outreach?.booking_url ?? null, about_intro: outreach?.about_intro ?? null }
      : null,
    // Same row shape as before, with the diagnostics columns left empty.
    webPageSnapshots: ((pageSnaps.data ?? []) as Row[]).map((row) => ({
      ...row,
      screenshot_path: null,
      error_message: null,
      metrics: {},
      raw: {},
    })),
    // The report reads only the newest row of each kind (newestSnapshot).
    shopifySnapshots: isOutreach ? [] : newestPerKind(shopifySnaps.data ?? []),
  };
}

/** The Klaviyo report's public payload, read live from the working tables. */
async function buildKlaviyoPayload(sb: SupabaseClient, audit: Row): Promise<Payload> {
  const [client, sections, assets, flows, flowSnaps, segSnaps, formSnaps, campSnaps, rollups, emailDesignRes, segNamesRow, campNamesRow] =
    await Promise.all([
      sb.from("clients").select("*").eq("id", audit.client_id).maybeSingle(),
      sb.from("audit_sections").select("*, annotations(*)").eq("audit_id", audit.id),
      sb.from("audit_assets").select("*").eq("audit_id", audit.id),
      sb.from("flow_performance").select("*").eq("audit_id", audit.id),
      sb.from("klaviyo_flow_snapshots").select(FLOW_SNAPSHOT_SELECT).eq("audit_id", audit.id),
      sb.from("klaviyo_segment_snapshots").select(SEGMENT_SNAPSHOT_SELECT).eq("audit_id", audit.id),
      sb.from("klaviyo_form_snapshots").select(FORM_SNAPSHOT_SELECT).eq("audit_id", audit.id),
      sb.from("klaviyo_campaign_snapshots").select(CAMPAIGN_SNAPSHOT_SELECT).eq("audit_id", audit.id),
      sb.from("klaviyo_reporting_rollups").select("timeframe_key, computed, campaigns").eq("audit_id", audit.id),
      sb.from("audit_email_design").select("*, ecd_example:industry_email_library(*)").eq("audit_id", audit.id).maybeSingle(),
      sb.from("klaviyo_segment_snapshots")
        .select("_ecd_group_names:raw->_ecd_group_names, _ecd_metric_names:raw->_ecd_metric_names")
        .eq("audit_id", audit.id)
        .limit(1)
        .maybeSingle(),
      sb.from("klaviyo_campaign_snapshots")
        .select("_ecd_group_names:raw->_ecd_group_names")
        .eq("audit_id", audit.id)
        .limit(1)
        .maybeSingle(),
    ]);

  for (const r of [client, sections, assets, flows, flowSnaps, segSnaps, formSnaps, campSnaps, rollups, emailDesignRes, segNamesRow, campNamesRow]) {
    if (r.error) throw r.error;
  }
  if (!client.data) throw new NotFound();

  const segNamesData = segNamesRow.data as { _ecd_group_names?: unknown; _ecd_metric_names?: unknown } | null;
  const campNamesData = campNamesRow.data as { _ecd_group_names?: unknown } | null;

  return {
    audit,
    client: redactClient(client.data as Row),
    sections: ((sections.data ?? []) as Row[]).map(redactKlaviyoSection),
    assets: assets.data ?? [],
    flowPerformance: flows.data ?? [],
    flowSnapshots: flowSnaps.data ?? [],
    segmentSnapshots: segSnaps.data ?? [],
    formSnapshots: formSnaps.data ?? [],
    campaignSnapshots: campSnaps.data ?? [],
    rollups: rollups.data ?? [],
    emailDesign: emailDesignRes.data ?? null,
    groupNames: segNamesData?._ecd_group_names ?? campNamesData?._ecd_group_names ?? null,
    metricNames: segNamesData?._ecd_metric_names ?? null,
  };
}

/** Everything the share link shows, built from the working tables. */
function buildPayload(sb: SupabaseClient, audit: Row, preview: boolean): Promise<Payload> {
  redactAudit(audit);
  return audit.audit_type === "web" ? buildWebPayload(sb, audit, preview) : buildKlaviyoPayload(sb, audit);
}

/**
 * Draft-then-republish (2026-11-30): a published report is served from the copy
 * saved when it was published, so edits in the workspace stay a draft until
 * someone republishes. Outreach teasers are generated and sent by the pipeline
 * and count opens on every view, so they stay live.
 */
function usesPublishedCopy(audit: Row): boolean {
  return audit.is_outreach !== true;
}

async function saveSnapshot(sb: SupabaseClient, auditId: unknown, payload: Payload, publishedBy: string | null): Promise<string> {
  const publishedAt = new Date().toISOString();
  const { error } = await sb
    .from("audit_published_snapshots")
    .upsert({ audit_id: auditId, payload, published_at: publishedAt, published_by: publishedBy }, { onConflict: "audit_id" });
  if (error) throw error;
  return publishedAt;
}

/** Staff action: save the report as it is now as the version the link shows. */
async function publishSnapshot(req: Request, sb: SupabaseClient, auditId: string, correlationId: string): Promise<Response> {
  let uid: string;
  try {
    uid = await requireStaffUserId(req, "audits");
  } catch {
    return json({ ok: false, error: { code: "forbidden" }, correlationId }, { status: 403 });
  }
  const { data: audit, error } = await sb.from("audits").select("*").eq("id", auditId).maybeSingle();
  if (error) throw error;
  if (!audit) return json({ ok: false, error: { code: "not_found" }, correlationId }, { status: 404 });
  if (audit.status !== "published") {
    return json({ ok: false, error: { code: "not_published", message: "Publish the report first." }, correlationId }, { status: 409 });
  }
  if (!usesPublishedCopy(audit)) return json({ ok: true, live: true, correlationId });
  const payload = await buildPayload(sb, audit as Row, true);
  const publishedAt = await saveSnapshot(sb, audit.id, payload, uid);
  return json({ ok: true, published_at: publishedAt, correlationId });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ ok: false, error: { code: "method_not_allowed" } }, { status: 405 });

  const correlationId = crypto.randomUUID();
  try {
    const body = (await req.json().catch(() => ({}))) as { token?: string; preview?: boolean; action?: string; audit_id?: string };
    const sb = assertServiceRoleClient();

    if (body.action === "publish") {
      const auditId = (body.audit_id ?? "").trim();
      if (!auditId) return json({ ok: false, error: { code: "bad_request", message: "Missing audit_id" }, correlationId }, { status: 400 });
      return await publishSnapshot(req, sb, auditId, correlationId);
    }

    const cleanToken = (body.token ?? "").trim();
    if (!cleanToken) {
      return json({ ok: false, error: { code: "bad_request", message: "Missing token" }, correlationId }, { status: 400 });
    }
    const preview = body.preview === true;

    // Token match + published status enforced here, server-side, with no
    // dependence on RLS -- this is the actual security boundary.
    const { data: audit, error: auditErr } = await sb
      .from("audits")
      .select("*")
      .eq("public_share_token", cleanToken)
      .eq("status", "published")
      .maybeSingle();
    if (auditErr) throw auditErr;
    if (!audit) {
      return json({ ok: false, error: { code: "not_found" }, correlationId }, { status: 404 });
    }

    if (usesPublishedCopy(audit)) {
      const { data: snap, error: snapErr } = await sb
        .from("audit_published_snapshots")
        .select("payload")
        .eq("audit_id", audit.id)
        .maybeSingle();
      if (snapErr) throw snapErr;
      if (snap?.payload) return json({ ok: true, ...(snap.payload as Payload), correlationId });
      // Published before saved copies existed: what the link shows today
      // becomes its published version, so nothing changes for the client.
      const payload = await buildPayload(sb, audit as Row, preview);
      await saveSnapshot(sb, audit.id, payload, null).catch(() => {});
      return json({ ok: true, ...payload, correlationId });
    }

    const payload = await buildPayload(sb, audit as Row, preview);
    return json({ ok: true, ...payload, correlationId });
  } catch (e) {
    if (e instanceof NotFound) {
      return json({ ok: false, error: { code: "not_found" }, correlationId }, { status: 404 });
    }
    return json(
      {
        ok: false,
        error: {
          code: "request_failed",
          message: e instanceof Error ? e.message : (e as { message?: string })?.message ?? JSON.stringify(e),
        },
        correlationId,
      },
      { status: 200 },
    );
  }
});
