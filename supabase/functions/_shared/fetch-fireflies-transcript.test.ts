import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  type ConnectorsMeeting,
  extractFirefliesTranscriptId,
  fetchFirefliesTranscript,
  formatTranscript,
  transcriptOfMeeting,
} from "./fetch-fireflies-transcript.ts";

// GET /api/v1/fireflies/meetings/01SYNTHETICMEETING0001 as ECD Connectors answers it (synthetic, trimmed to what is read).
const RECORDED: { meeting: ConnectorsMeeting } = {
  meeting: {
    firefliesId: "01SYNTHETICMEETING0001",
    date: "2026-11-20T15:00:00.123456Z",
    title: "Example Brand <> ECD | Audit review",
    durationMinutes: 31.6,
    summary: { overview: "They reviewed the audit.", actionItems: "**Ana**\nSend the proposal (05:10)", keywords: ["flows", "sms"] },
    people: [
      { email: "ana@example-agency.test", name: "Ana Example", participated: true },
      { email: "bo@example-brand.test", name: "Bo Client", participated: false },
      { email: null, name: "Phone Guest", participated: true },
    ],
    sentences: [
      { speakerName: "Ana Example", text: "Hi everyone." },
      { speakerName: "Ana Example", text: "Let's start." },
      { speakerName: null, text: "Sounds good." },
    ],
  },
};

const settings = (url: string, key: string) => (name: string) =>
  Promise.resolve(name === "ecd_connectors_api_url" ? url : name === "ecd_connectors_api_key" ? key : "");

Deno.test("an ECD Connectors meeting formats as the Fireflies transcript did", () => {
  const t = transcriptOfMeeting(RECORDED.meeting);
  assertEquals(t.dateString, "2026-11-20T15:00:00.123Z");
  assertEquals(t.participants, ["ana@example-agency.test", "Phone Guest"]);
  assertEquals(
    formatTranscript(t),
    [
      "Fireflies meeting transcript",
      "Title: Example Brand <> ECD | Audit review",
      "Date: 2026-11-20T15:00:00.123Z",
      "Duration: 32 min",
      "Participants: ana@example-agency.test, Phone Guest",
      "",
      "Summary:",
      "They reviewed the audit.",
      "",
      "Action items:",
      "**Ana**\nSend the proposal (05:10)",
      "",
      "Keywords: flows, sms",
      "",
      "Transcript:",
      "Ana Example: Hi everyone.",
      "Let's start.",
      "Speaker: Sounds good.",
    ].join("\n"),
  );
});

Deno.test("no summary or people: left out, not invented", () => {
  const t = transcriptOfMeeting({ ...RECORDED.meeting, summary: null, people: null, sentences: [] });
  assertEquals(formatTranscript(t), "Fireflies meeting transcript\nTitle: Example Brand <> ECD | Audit review\nDate: 2026-11-20T15:00:00.123Z\nDuration: 32 min");
});

Deno.test("reads the one-meeting endpoint with the Connectors key", async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const fake = ((url: string, init?: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    return Promise.resolve(new Response(JSON.stringify(RECORDED), { status: 200 }));
  }) as typeof fetch;
  const r = await fetchFirefliesTranscript(
    "https://app.fireflies.ai/view/Audit-Review::01SYNTHETICMEETING0001",
    fake,
    settings("https://connectors.example.test/", "ecdc_synthetic"),
  );
  assert(r.ok);
  if (r.ok) {
    assertEquals(r.transcript_id, "01SYNTHETICMEETING0001");
    assertEquals(r.title, "Example Brand <> ECD | Audit review");
    assert(r.content.includes("Ana Example: Hi everyone."));
  }
  assertEquals(calls, [{ url: "https://connectors.example.test/api/v1/fireflies/meetings/01SYNTHETICMEETING0001", auth: "Bearer ecdc_synthetic" }]);
});

Deno.test("no API key: not_configured, and nothing is called", async () => {
  let called = false;
  const fake = (() => { called = true; return Promise.resolve(new Response("{}")); }) as typeof fetch;
  const r = await fetchFirefliesTranscript("01SYNTHETICMEETING0001", fake, settings("", ""));
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.error_code, "not_configured");
    assert(r.message.includes("ECD Connectors API key"));
  }
  assertEquals(called, false);
});

Deno.test("no address set: the ECD Connectors default is used", async () => {
  const calls: string[] = [];
  const fake = ((u: string) => { calls.push(String(u)); return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 404 })); }) as typeof fetch;
  await fetchFirefliesTranscript("01SYNTHETICMEETING0001", fake, settings("", "ecdc_synthetic"));
  assertEquals(calls, ["https://connectors.ecdigitalstrategy.com/api/v1/fireflies/meetings/01SYNTHETICMEETING0001"]);
});

Deno.test("404 is not_found, 401 is not_authorized", async () => {
  const answer = (status: number) => (() => Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status }))) as typeof fetch;
  const ok = settings("https://connectors.example.test", "ecdc_synthetic");
  const nf = await fetchFirefliesTranscript("01SYNTHETICMEETING0001", answer(404), ok);
  assertEquals(nf.ok ? "" : nf.error_code, "not_found");
  const na = await fetchFirefliesTranscript("01SYNTHETICMEETING0001", answer(401), ok);
  assertEquals(na.ok ? "" : na.error_code, "not_authorized");
});

Deno.test("link parsing is unchanged", () => {
  assertEquals(extractFirefliesTranscriptId("https://app.fireflies.ai/view/01SYNTHETICMEETING0001"), "01SYNTHETICMEETING0001");
  assertEquals(extractFirefliesTranscriptId("not a link"), null);
});
