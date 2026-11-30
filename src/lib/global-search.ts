import { supabase } from './supabase';
import { orIlikeAny } from './search-escape';

/** The proposal and document halves of the top-bar search (clients and audits
 * live in db.ts). Light selects: a title, a number and a status is all a result
 * row shows. */

export type ProposalHit = {
  id: string;
  title: string;
  proposal_number: number;
  status: string;
  updated_at: string;
  client: { company_name: string; website_url: string | null } | null;
};

export type DocumentHit = {
  id: string;
  title: string;
  document_number: number;
  status: string;
  updated_at: string;
  recipient_name: string | null;
};

/** "ECD-0099", "ecd 99", "DOC-12", "99": the number someone types for a record. */
export function parseRecordNumber(query: string, prefix: 'ecd' | 'doc'): number | null {
  const m = query.trim().toLowerCase().match(new RegExp(`^(?:${prefix}[-\\s]?)?0*(\\d{1,6})$`));
  return m ? Number(m[1]) : null;
}

export async function searchProposals(query: string, limit = 5): Promise<ProposalHit[]> {
  const q = query.trim();
  if (!q) return [];
  const num = parseRecordNumber(q, 'ecd');
  let req = supabase
    .from('proposals')
    .select('id, title, proposal_number, status, updated_at, client:clients(company_name, website_url)')
    .order('updated_at', { ascending: false })
    .limit(limit);
  req = num !== null ? req.or(`proposal_number.eq.${num},${orIlikeAny(['title'], q)}`) : req.or(orIlikeAny(['title'], q));
  const { data, error } = await req;
  if (error) throw error;
  return (data ?? []).map(row => {
    const r = row as unknown as ProposalHit & { client: ProposalHit['client'] | ProposalHit['client'][] };
    return { ...r, client: Array.isArray(r.client) ? (r.client[0] ?? null) : r.client };
  });
}

export async function searchDocuments(query: string, limit = 5): Promise<DocumentHit[]> {
  const q = query.trim();
  if (!q) return [];
  const num = parseRecordNumber(q, 'doc');
  let req = supabase
    .from('documents')
    .select('id, title, document_number, status, updated_at, recipient_name')
    .order('updated_at', { ascending: false })
    .limit(limit);
  const text = orIlikeAny(['title', 'recipient_name', 'recipient_email'], q);
  req = num !== null ? req.or(`document_number.eq.${num},${text}`) : req.or(text);
  const { data, error } = await req;
  if (error) throw error;
  return (data ?? []) as DocumentHit[];
}

/** Results whose name starts with the query first ("lane" finds "Lane 201"
 * before "everlane"), then the rest in their original order. */
export function rankByPrefix<T>(items: T[], query: string, name: (item: T) => string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const score = (item: T) => {
    const n = name(item).toLowerCase();
    if (n.startsWith(q)) return 0;
    if (n.split(/[\s\-_.]+/).some(word => word.startsWith(q))) return 1;
    return 2;
  };
  return items
    .map((item, i) => ({ item, i, s: score(item) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map(x => x.item);
}
