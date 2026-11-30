/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { attentionItems } from './attention';
import type { Document, Proposal } from './types';

const now = new Date('2026-11-30T12:00:00');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86400000).toISOString();
const dateIn = (n: number) => new Date(now.getTime() + n * 86400000).toISOString().slice(0, 10);

const proposal = (over: Partial<Proposal>): Proposal =>
  ({ id: 'p', title: 'Retainer', status: 'sent', sent_at: daysAgo(10), first_viewed_at: null, valid_until: null, client: { company_name: 'Acme' }, ...over }) as unknown as Proposal;
const doc = (over: Partial<Document>): Document =>
  ({ id: 'd', title: 'NDA', status: 'sent', sent_at: daysAgo(9), signed_at: null, valid_until: null, recipient_name: 'Jane', ...over }) as unknown as Document;

describe('attentionItems', () => {
  it('flags a proposal sent a week+ ago that was never opened', () => {
    const [item] = attentionItems({ proposals: [proposal({})] }, now);
    expect(item.reason).toBe('Sent 10 days ago, not opened yet');
    expect(item.href).toBe('/proposals/p');
    expect(item.who).toBe('Acme');
  });

  it('leaves recent, closed and expired proposals alone', () => {
    expect(attentionItems({ proposals: [
      proposal({ id: 'a', sent_at: daysAgo(2) }),
      proposal({ id: 'b', status: 'won' as Proposal['status'] }),
      proposal({ id: 'c', valid_until: dateIn(-2) }),
    ] }, now)).toEqual([]);
  });

  it('flags opened-but-unsigned and expiring-soon, expiring first', () => {
    const items = attentionItems({ proposals: [
      proposal({ id: 'opened', status: 'viewed' as Proposal['status'], first_viewed_at: daysAgo(8) }),
      proposal({ id: 'soon', sent_at: daysAgo(1), valid_until: dateIn(2) }),
    ] }, now);
    expect(items.map(i => i.key)).toEqual(['p-exp-soon', 'p-unsigned-opened']);
    expect(items[0].reason).toBe('Expires in 2 days');
    expect(items[1].reason).toBe('Opened 8 days ago, not signed');
  });

  it('flags documents waiting a week+ for a signature', () => {
    const items = attentionItems({ documents: [doc({}), doc({ id: 'signed', signed_at: daysAgo(1) }), doc({ id: 'new', sent_at: daysAgo(1) })] }, now);
    expect(items.map(i => i.key)).toEqual(['d-unsigned-d']);
    expect(items[0].reason).toBe('Sent 9 days ago, not signed');
  });
});
