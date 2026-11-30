import type { Document, Proposal } from './types';

/**
 * The Dashboard's "Needs attention" list: work that is waiting on someone and
 * would otherwise sit unnoticed. Pure, so the rules are tested on their own.
 */

export type AttentionItem = {
  key: string;
  kind: 'proposal' | 'document';
  title: string;
  /** Client or recipient. */
  who: string | null;
  reason: string;
  href: string;
  /** Lower comes first. */
  rank: number;
  /** Days the thing has been waiting, for ordering within a rank. */
  days: number;
};

const DAY = 24 * 60 * 60 * 1000;
export const STALE_DAYS = 7;
export const EXPIRING_DAYS = 3;

function daysSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.floor((now.getTime() - t) / DAY) : null;
}

/** Whole days left before a valid_until DATE ends (its last day counts as 0). */
function daysUntilDate(date: string | null | undefined, now: Date): number | null {
  if (!date) return null;
  const end = new Date(`${date}T23:59:59`).getTime();
  return Number.isFinite(end) ? Math.floor((end - now.getTime()) / DAY) : null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function attentionItems(
  { proposals = [], documents = [] }: { proposals?: Proposal[]; documents?: Document[] },
  now: Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const p of proposals) {
    if (p.status !== 'sent' && p.status !== 'viewed') continue;
    const left = daysUntilDate(p.valid_until, now);
    if (left !== null && left < 0) continue; // expired: no longer actionable here
    const base = {
      kind: 'proposal' as const,
      title: p.title || 'Untitled proposal',
      who: p.client?.company_name ?? null,
      href: `/proposals/${p.id}`,
    };
    if (left !== null && left <= EXPIRING_DAYS) {
      items.push({ ...base, key: `p-exp-${p.id}`, reason: left === 0 ? 'Expires today' : `Expires in ${plural(left, 'day')}`, rank: 0, days: -left });
      continue;
    }
    const sent = daysSince(p.sent_at, now);
    if (!p.first_viewed_at && sent !== null && sent >= STALE_DAYS) {
      items.push({ ...base, key: `p-unopened-${p.id}`, reason: `Sent ${plural(sent, 'day')} ago, not opened yet`, rank: 1, days: sent });
      continue;
    }
    const viewed = daysSince(p.first_viewed_at, now);
    if (viewed !== null && viewed >= STALE_DAYS) {
      items.push({ ...base, key: `p-unsigned-${p.id}`, reason: `Opened ${plural(viewed, 'day')} ago, not signed`, rank: 2, days: viewed });
    }
  }

  for (const d of documents) {
    if ((d.status !== 'sent' && d.status !== 'viewed') || d.signed_at) continue;
    const left = daysUntilDate(d.valid_until, now);
    if (left !== null && left < 0) continue;
    const sent = daysSince(d.sent_at, now);
    if (sent === null || sent < STALE_DAYS) continue;
    items.push({
      key: `d-unsigned-${d.id}`,
      kind: 'document',
      title: d.title || 'Untitled document',
      who: d.recipient_name || d.recipient_email || null,
      reason: `Sent ${plural(sent, 'day')} ago, not signed`,
      href: `/documents/${d.id}`,
      rank: 2,
      days: sent,
    });
  }

  return items.sort((a, b) => a.rank - b.rank || b.days - a.days);
}
