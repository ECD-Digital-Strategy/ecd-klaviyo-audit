import { getSecret } from "./app-secrets.ts";

// Fireflies meetings are read through ECD Connectors' data API, GET /api/v1/fireflies/meetings/<firefliesId> (which
// answers with the meeting's sentences), never Fireflies' own API: the fireflies_api_key secret is no longer read and
// nothing falls back to it. Settings, read like the app's other secrets (env var first, then app_secrets):
//   ecd_connectors_api_url  (ECD_CONNECTORS_API_URL; optional, defaults to https://connectors.ecdigitalstrategy.com)
//   ecd_connectors_api_key  (ECD_CONNECTORS_API_KEY, an ECD Connectors key with a Fireflies scope)
// The key reaches only the classes of meeting its scopes cover (fireflies.meetings: clients' external meetings); a
// link to any other meeting is answered as not found.

const FETCH_TIMEOUT_MS = 20_000;
const MAX_TRANSCRIPT_CHARS = 200_000;

export type FirefliesFetchResult =
  | { ok: true; transcript_id: string; title: string; content: string; truncated: boolean }
  | {
      ok: false;
      error_code: "invalid_url" | "not_configured" | "not_authorized" | "not_found" | "fetch_failed";
      message: string;
    };

/**
 * Pull the transcript id out of a Fireflies link. View URLs look like
 * https://app.fireflies.ai/view/Some-Meeting-Title::01ABCDEF..., where the id
 * follows the last "::". Some links omit the title and are just
 * https://app.fireflies.ai/view/01ABCDEF... — handle both, and accept a bare id.
 */
export function extractFirefliesTranscriptId(input: string): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;

  // "title::id" form (with or without a surrounding URL).
  const doubleColon = raw.split("::");
  if (doubleColon.length > 1) {
    const tail = doubleColon[doubleColon.length - 1];
    const id = /^([A-Za-z0-9_-]{6,})/.exec(tail)?.[1];
    if (id) return id;
  }

  // /view/<id> form.
  const viewMatch = /fireflies\.ai\/view\/([^/?#]+)/i.exec(raw);
  if (viewMatch) {
    const seg = viewMatch[1];
    const afterColon = seg.includes("::") ? seg.split("::").pop()! : seg;
    const id = /^([A-Za-z0-9_-]{6,})/.exec(afterColon)?.[1];
    if (id) return id;
  }

  // Bare id pasted on its own (no URL, no title).
  if (!/[/:.\s]/.test(raw) && /^[A-Za-z0-9_-]{6,}$/.test(raw)) return raw;

  return null;
}

type FirefliesSentence = { speaker_name?: string | null; text?: string | null };
type FirefliesTranscript = {
  title?: string | null;
  dateString?: string | null;
  duration?: number | null;
  participants?: string[] | null;
  summary?: { overview?: string | null; action_items?: string | null; keywords?: string[] | null } | null;
  sentences?: FirefliesSentence[] | null;
};

/** One meeting as ECD Connectors answers it (apps/web/src/lib/admin/api-fireflies.ts there); only what is read here. */
export type ConnectorsMeeting = {
  firefliesId: string;
  date: string; // when it started, UTC to the microsecond
  title: string | null;
  durationMinutes: number | null;
  summary: { overview: string | null; actionItems: string | null; keywords: string[] } | null;
  people: Array<{ email: string | null; name: string | null; participated: boolean }> | null;
  sentences?: Array<{ speakerName: string | null; text: string }>;
};

/**
 * An ECD Connectors meeting as the Fireflies fields this file used to select (title dateString duration participants
 * summary { overview action_items keywords } sentences { speaker_name text }). participants is rebuilt from the people
 * who took part (address, else name), lower-cased addresses sorted by address rather than Fireflies' order.
 */
export function transcriptOfMeeting(m: ConnectorsMeeting): FirefliesTranscript {
  const at = Date.parse((m.date ?? "").replace(/(\.\d{3})\d+/, "$1"));
  return {
    title: m.title,
    dateString: Number.isFinite(at) ? new Date(at).toISOString() : null,
    duration: m.durationMinutes,
    participants: (m.people ?? []).filter((p) => p.participated).map((p) => p.email ?? p.name ?? "").filter(Boolean),
    summary: m.summary
      ? { overview: m.summary.overview, action_items: m.summary.actionItems, keywords: m.summary.keywords }
      : null,
    sentences: (m.sentences ?? []).map((s) => ({ speaker_name: s.speakerName, text: s.text })),
  };
}

export function formatTranscript(t: FirefliesTranscript): string {
  const lines: string[] = ["Fireflies meeting transcript"];
  if (t.title) lines.push(`Title: ${t.title}`);
  if (t.dateString) lines.push(`Date: ${t.dateString}`);
  if (typeof t.duration === "number" && t.duration > 0) lines.push(`Duration: ${Math.round(t.duration)} min`);
  if (Array.isArray(t.participants) && t.participants.length) {
    lines.push(`Participants: ${t.participants.filter(Boolean).join(", ")}`);
  }

  const overview = t.summary?.overview?.trim();
  if (overview) lines.push("", "Summary:", overview);

  const actionItems = t.summary?.action_items?.trim();
  if (actionItems) lines.push("", "Action items:", actionItems);

  const keywords = t.summary?.keywords?.filter(Boolean);
  if (keywords && keywords.length) lines.push("", `Keywords: ${keywords.join(", ")}`);

  const sentences = Array.isArray(t.sentences) ? t.sentences : [];
  if (sentences.length) {
    lines.push("", "Transcript:");
    let lastSpeaker = "";
    for (const s of sentences) {
      const text = (s.text ?? "").trim();
      if (!text) continue;
      const speaker = (s.speaker_name ?? "").trim() || "Speaker";
      if (speaker !== lastSpeaker) {
        lines.push(`${speaker}: ${text}`);
        lastSpeaker = speaker;
      } else {
        lines.push(text);
      }
    }
  }

  return lines.join("\n");
}

// ECD Connectors' public address. A setting (ECD_CONNECTORS_API_URL) overrides it, for a test instance.
export const ECD_CONNECTORS_DEFAULT_URL = "https://connectors.ecdigitalstrategy.com";

const NOT_CONFIGURED =
  "Fireflies transcripts are read through ECD Connectors, which has no API key here yet: paste an ECD Connectors API key in Admin. Or paste the transcript text.";

/** A secret, or "" when it is not set anywhere. */
async function setting(name: string): Promise<string> {
  try {
    return (await getSecret(name)).trim();
  } catch {
    return "";
  }
}

/**
 * Fetch a Fireflies meeting transcript through ECD Connectors. Without an API key this returns not_configured (the address defaults to ECD_CONNECTORS_DEFAULT_URL),
 * never a read from Fireflies.
 */
export async function fetchFirefliesTranscript(
  url: string,
  fetchImpl: typeof fetch = fetch,
  read: (name: string) => Promise<string> = setting,
): Promise<FirefliesFetchResult> {
  const transcriptId = extractFirefliesTranscriptId(url);
  if (!transcriptId) {
    return { ok: false, error_code: "invalid_url", message: "Not a Fireflies transcript link" };
  }

  const base = ((await read("ecd_connectors_api_url")) || ECD_CONNECTORS_DEFAULT_URL).replace(/\/+$/, "");
  const apiKey = await read("ecd_connectors_api_key");
  if (!apiKey) return { ok: false, error_code: "not_configured", message: NOT_CONFIGURED };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/v1/fireflies/meetings/${encodeURIComponent(transcriptId)}`, {
      signal: controller.signal,
      headers: { accept: "application/json", authorization: `Bearer ${apiKey}` },
    });
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, error_code: "fetch_failed", message: e instanceof Error ? e.message : "fetch_failed" };
  }
  clearTimeout(timer);

  const payload = (await res.json().catch(() => null)) as { meeting?: ConnectorsMeeting; error?: string } | null;

  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      error_code: "not_authorized",
      message: `ECD Connectors rejected the key${payload?.error ? ` (${payload.error})` : ""}. Check ECD_CONNECTORS_API_KEY, or paste the transcript text.`,
    };
  }
  if (res.status === 404) {
    // A bad id, a meeting Connectors has not synced yet, and one outside the key's scopes are all a 404.
    return {
      ok: false,
      error_code: "not_found",
      message: "That Fireflies transcript could not be found in ECD Connectors (it may be internal, a prospect call, or not synced yet).",
    };
  }
  if (!res.ok) {
    return { ok: false, error_code: "fetch_failed", message: payload?.error ?? `ECD Connectors request failed (${res.status})` };
  }
  if (!payload?.meeting) {
    return { ok: false, error_code: "fetch_failed", message: "ECD Connectors returned an unreadable response." };
  }

  const transcript = transcriptOfMeeting(payload.meeting);
  const full = formatTranscript(transcript);
  const truncated = full.length > MAX_TRANSCRIPT_CHARS;
  return {
    ok: true,
    transcript_id: transcriptId,
    title: transcript.title ?? "",
    content: truncated ? full.slice(0, MAX_TRANSCRIPT_CHARS) : full,
    truncated,
  };
}
