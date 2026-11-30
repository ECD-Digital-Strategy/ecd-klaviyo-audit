import { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardCheck, FileSignature, FileText, Search, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatClientListMeta } from '../../lib/client-display';
import { searchAudits, searchClients } from '../../lib/db';
import { rankByPrefix, searchDocuments, searchProposals, type DocumentHit, type ProposalHit } from '../../lib/global-search';
import { canAccessArea } from '../../lib/access';
import { useAuth } from '../../contexts/AuthContext';
import SiteFavicon from './SiteFavicon';
import type { Audit, Client } from '../../lib/types';

type Result =
  | { type: 'client'; item: Client }
  | { type: 'audit'; item: Audit }
  | { type: 'proposal'; item: ProposalHit }
  | { type: 'document'; item: DocumentHit };

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

const shortDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString() : '');
const pad4 = (n: number) => String(n).padStart(4, '0');

/**
 * The top-bar search: clients, audits, proposals and documents in one box, each
 * area only for people who can open it. Names starting with what you typed come
 * first ("lane" finds Lane 201 before everlane), and proposal and document
 * numbers work too ("ECD-0099", "DOC-19").
 */
export default function GlobalSearch({ fullWidth = false, autoFocus = false }: { fullWidth?: boolean; autoFocus?: boolean } = {}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canAudits = canAccessArea(user, 'audits');
  const canProposals = canAccessArea(user, 'proposals');
  const canDocuments = canAccessArea(user, 'documents');
  const [q, setQ] = useState('');
  const debounced = useDebouncedValue(q, 200);
  const [clients, setClients] = useState<Client[]>([]);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [proposals, setProposals] = useState<ProposalHit[]>([]);
  const [documents, setDocuments] = useState<DocumentHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const results: Result[] = useMemo(() => [
    ...clients.map(item => ({ type: 'client' as const, item })),
    ...audits.map(item => ({ type: 'audit' as const, item })),
    ...proposals.map(item => ({ type: 'proposal' as const, item })),
    ...documents.map(item => ({ type: 'document' as const, item })),
  ], [clients, audits, proposals, documents]);

  const clientById = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);

  useEffect(() => {
    let cancelled = false;
    const query = debounced.trim();
    if (!query) {
      setClients([]);
      setAudits([]);
      setProposals([]);
      setDocuments([]);
      setError('');
      setLoading(false);
      setActiveIndex(0);
      return;
    }
    (async () => {
      try {
        setLoading(true);
        setError('');
        // One area failing (a permission, a timeout) should not blank the rest.
        const none = <T,>() => Promise.resolve([] as T[]);
        const [c, a, p, d] = await Promise.all([
          searchClients(query, 8).catch(() => [] as Client[]),
          canAudits ? searchAudits(query, 8).catch(() => [] as Audit[]) : none<Audit>(),
          canProposals ? searchProposals(query, 5).catch(() => [] as ProposalHit[]) : none<ProposalHit>(),
          canDocuments ? searchDocuments(query, 5).catch(() => [] as DocumentHit[]) : none<DocumentHit>(),
        ]);
        if (cancelled) return;
        setClients(rankByPrefix(c, query, x => x.company_name).slice(0, 5));
        setAudits(rankByPrefix(a, query, x => x.title).slice(0, 5));
        setProposals(rankByPrefix(p, query, x => x.title));
        setDocuments(rankByPrefix(d, query, x => x.title));
        setActiveIndex(0);
        setOpen(true);
      } catch (e: unknown) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Search failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debounced, canAudits, canProposals, canDocuments]);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  const onPick = (r: Result) => {
    setOpen(false);
    setQ('');
    if (r.type === 'client') navigate(`/clients/${r.item.id}`);
    else if (r.type === 'audit') navigate(`/audits/${r.item.id}`);
    else if (r.type === 'proposal') navigate(`/proposals/${r.item.id}`);
    else navigate(`/documents/${r.item.id}`);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) setOpen(true);
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(i + 1, Math.max(0, results.length - 1)));
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(i - 1, 0));
    }
    if (e.key === 'Enter') {
      const r = results[activeIndex];
      if (r) onPick(r);
    }
  };

  // Index of each result in the flat keyboard order, by section.
  const offsets = {
    audit: clients.length,
    proposal: clients.length + audits.length,
    document: clients.length + audits.length + proposals.length,
  };

  const label = [
    'clients',
    canAudits && 'audits',
    canProposals && 'proposals',
    canDocuments && 'documents',
  ].filter(Boolean).join(', ');

  return (
    <div ref={containerRef} className="relative">
      <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
      <input
        type="text"
        value={q}
        onChange={e => setQ(e.target.value)}
        onFocus={() => q.trim() && setOpen(true)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        aria-label={`Search ${label}`}
        placeholder="Search everything..."
        className={`pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20 transition-all ${fullWidth ? 'w-full' : 'w-48 lg:w-56 xl:w-72'}`}
      />

      {open && (q.trim() || loading || error) && (
        <div className={`absolute right-0 mt-2 ${fullWidth ? 'left-0 w-auto' : 'w-[420px]'} max-w-[calc(100vw-2rem)] bg-white border border-gray-100 rounded-xl shadow-lg overflow-hidden z-50`}>
          <div className="px-4 py-2.5 border-b border-gray-50 flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Search results</span>
            {loading && <span className="text-xs text-gray-400">Searching…</span>}
          </div>

          {error ? (
            <div className="p-4 text-sm text-red-600 bg-red-50">{error}</div>
          ) : results.length === 0 && !loading ? (
            <div className="p-4 text-sm text-gray-500">No {label} match “{q.trim()}”.</div>
          ) : (
            <div className="max-h-[360px] overflow-auto">
              {clients.length > 0 && (
                <Section title="Clients" icon={Users}>
                  {clients.map((c, idx) => (
                    <Row
                      key={c.id}
                      active={idx === activeIndex}
                      title={c.company_name}
                      subtitle={formatClientListMeta(c)}
                      leading={<SiteFavicon url={c.website_url} />}
                      onClick={() => onPick({ type: 'client', item: c })}
                      onMouseEnter={() => setActiveIndex(idx)}
                    />
                  ))}
                </Section>
              )}

              {audits.length > 0 && (
                <Section title="Audits" icon={ClipboardCheck}>
                  {audits.map((a, idx) => {
                    const i = offsets.audit + idx;
                    const kind = a.audit_type === 'web' ? 'Web' : 'Klaviyo';
                    const subtitle = [kind, a.status.replace('_', ' '), `updated ${shortDate(a.updated_at)}`].join(' · ');
                    return (
                      <Row
                        key={a.id}
                        active={i === activeIndex}
                        title={a.title}
                        subtitle={subtitle}
                        leading={<SiteFavicon url={clientById.get(a.client_id)?.website_url} />}
                        onClick={() => onPick({ type: 'audit', item: a })}
                        onMouseEnter={() => setActiveIndex(i)}
                      />
                    );
                  })}
                </Section>
              )}

              {proposals.length > 0 && (
                <Section title="Proposals" icon={FileSignature}>
                  {proposals.map((p, idx) => {
                    const i = offsets.proposal + idx;
                    return (
                      <Row
                        key={p.id}
                        active={i === activeIndex}
                        title={p.title || 'Untitled proposal'}
                        subtitle={[`ECD-${pad4(p.proposal_number)}`, p.client?.company_name, p.status].filter(Boolean).join(' · ')}
                        leading={<SiteFavicon url={p.client?.website_url} />}
                        onClick={() => onPick({ type: 'proposal', item: p })}
                        onMouseEnter={() => setActiveIndex(i)}
                      />
                    );
                  })}
                </Section>
              )}

              {documents.length > 0 && (
                <Section title="Documents" icon={FileText}>
                  {documents.map((d, idx) => {
                    const i = offsets.document + idx;
                    return (
                      <Row
                        key={d.id}
                        active={i === activeIndex}
                        title={d.title || 'Untitled document'}
                        subtitle={[`DOC-${pad4(d.document_number)}`, d.recipient_name, d.status].filter(Boolean).join(' · ')}
                        onClick={() => onPick({ type: 'document', item: d })}
                        onMouseEnter={() => setActiveIndex(i)}
                      />
                    );
                  })}
                </Section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <div className="py-2">
      <div className="px-4 py-1.5 flex items-center gap-2 text-[11px] font-semibold text-gray-400 uppercase tracking-wide">
        <Icon className="w-3.5 h-3.5" />
        {title}
      </div>
      <div>{children}</div>
    </div>
  );
}

function Row({
  title,
  subtitle,
  leading,
  active,
  onClick,
  onMouseEnter,
}: {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  active: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`w-full cursor-pointer text-left px-4 py-2.5 flex items-start gap-2.5 ${
        active ? 'bg-brand-primary/5' : 'hover:bg-gray-50'
      }`}
    >
      {leading ? <div className="mt-0.5 shrink-0">{leading}</div> : null}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-gray-900 truncate">{title}</div>
        {subtitle && <div className="text-xs text-gray-500 truncate mt-0.5">{subtitle}</div>}
      </div>
    </button>
  );
}
