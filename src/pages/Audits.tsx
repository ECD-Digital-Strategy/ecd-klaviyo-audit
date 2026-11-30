import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { rowNavProps } from '../lib/row-nav';
import {
  Plus,
  Search,
  ClipboardCheck,
  ExternalLink,
  Filter,
  Trash2,
  Palette,
  BarChart3,
  Workflow,
  Image as ImageIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import TopBar from '../components/layout/TopBar';
import StatusBadge from '../components/ui/StatusBadge';
import SiteFavicon from '../components/ui/SiteFavicon';
import EmptyState from '../components/ui/EmptyState';
import { SkeletonTable } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { canUseWebAudits } from '../lib/web-audit-access';
import { canAccessArea } from '../lib/access';
import { formatCurrency } from '../lib/revenue-calculator';
import { listAudits, listClients } from '../lib/db';
import { fetchActiveAuditRuns } from '../lib/audit-pipeline-status';
import AuditStatusBadge from '../components/ui/AuditStatusBadge';
import { useEffect } from 'react';
import type { Audit, Client } from '../lib/types';
import { Select, SelectContent, SelectItem, SelectItemText, SelectTrigger, SelectValue } from '../components/ui/select';
import Modal from '../components/ui/Modal';
import { supabase } from '../lib/supabase';
import PlatformReportSettingsPanel from '../components/admin/PlatformReportSettingsPanel';
import BenchmarkSettingsPanel from '../components/admin/BenchmarkSettingsPanel';
import CoreFlowStandardsPanel from '../components/admin/CoreFlowStandardsPanel';
import EmailLibraryPanel from '../components/admin/EmailLibraryPanel';
import { useToast } from '../components/ui/Toast';
import Tabs from '../components/ui/Tabs';
import { useListParams, sortRows, type SortDir } from '../lib/list-params';
import { NUM_CELL, RowLink, SortTh, Th } from '../components/ui/DataTable';

const TABS = [
  { id: 'overview', label: 'Audits', icon: ClipboardCheck, adminOnly: false },
  { id: 'report_display', label: 'Report Display', icon: Palette, adminOnly: true },
  { id: 'klaviyo_benchmarks', label: 'Klaviyo Benchmarks', icon: BarChart3, adminOnly: true },
  { id: 'core_flow_standards', label: 'Core Flow Standards', icon: Workflow, adminOnly: true },
  { id: 'email_library', label: 'Email Library', icon: ImageIcon, adminOnly: true },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function Audits() {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { hasRole, user } = useAuth();
  const isAdmin = hasRole('admin');
  const webLocked = !canUseWebAudits(user);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  // The audit settings (report display, benchmarks, core flows, email library)
  // belong to whoever works in Audits, not only admins (Emil, 2026-09-25).
  const canEditAuditSettings = isAdmin || canAccessArea(user, 'audits');
  const availableTabs = TABS.filter(t => !t.adminOnly || canEditAuditSettings);
  const tab: TabId = availableTabs.some(t => t.id === tabParam) ? (tabParam as TabId) : 'overview';
  // Search, filters and sort live in the URL: Back from an audit returns to the
  // same filtered list, and a filtered list can be bookmarked or shared.
  const [listParams, setListParams, resetListParams] = useListParams({
    q: '',
    status: '__all__',
    type: '__all__',
    sort: 'date',
    dir: 'desc',
  });
  const search = listParams.q;
  const statusFilter = listParams.status;
  const typeFilter = listParams.type;
  const setSearch = (q: string) => setListParams({ q });
  const setStatusFilter = (status: string) => setListParams({ status });
  const setTypeFilter = (type: string) => setListParams({ type });
  const onSort = (sort: string, dir: SortDir) => setListParams({ sort, dir });

  const [audits, setAudits] = useState<Audit[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingAudit, setDeletingAudit] = useState<Audit | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Which audits the server says are mid-run, so a run shows as Generating in
  // any tab rather than only the one that started it.
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError('');
        const [a, c] = await Promise.all([listAudits(), listClients()]);
        if (cancelled) return;
        setAudits(a);
        setClients(c);
        // Best effort: a failure here just means no Generating badge.
        fetchActiveAuditRuns(a.map(x => x.id))
          .then(ids => { if (!cancelled) setRunningIds(ids); })
          .catch(() => {});
      } catch (e: unknown) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Failed to load audits');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Refresh the running set while a run is in flight so the badge disappears
  // when it finishes, without needing a manual reload.
  useEffect(() => {
    if (audits.length === 0 || runningIds.size === 0) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      fetchActiveAuditRuns(audits.map(a => a.id))
        .then(ids => { if (!cancelled) setRunningIds(ids); })
        .catch(() => {});
    }, 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [audits, runningIds.size]);

  const clientById = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);

  const filtered = sortRows(
    audits.filter(a => {
      const client = clientById.get(a.client_id);
      const matchSearch =
        a.title.toLowerCase().includes(search.toLowerCase()) ||
        (client?.company_name || '').toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === '__all__' || !statusFilter || a.status === statusFilter;
      const matchType = typeFilter === '__all__' || (a.audit_type ?? 'klaviyo') === typeFilter;
      return matchSearch && matchStatus && matchType;
    }),
    listParams.sort,
    listParams.dir === 'asc' ? 'asc' : 'desc',
    {
      title: a => a.title,
      client: a => clientById.get(a.client_id)?.company_name ?? null,
      // Web audits have no revenue estimate: they sort with the empties.
      revenue: a => (a.audit_type === 'web' ? null : Number(a.total_revenue_opportunity) || 0),
      status: a => a.status,
      date: a => new Date(a.updated_at).getTime(),
    },
  );
  const sortDir: SortDir = listParams.dir === 'asc' ? 'asc' : 'desc';

  return (
    <div>
      <TopBar
        title="Audits"
        subtitle={filtered.length === audits.length ? `${audits.length} total audits` : `${filtered.length} of ${audits.length} audits`}
        actions={
          tab === 'overview' ? (
            <button
              onClick={() => navigate('/audits/new', { state: { backgroundLocation: location } })}
              className="flex items-center gap-2 px-4 py-2 gradient-bg text-white text-sm font-medium rounded-lg hover:opacity-90 transition-opacity"
            >
              <Plus className="w-4 h-4" />
              New Audit
            </button>
          ) : undefined
        }
      />

      <div className="p-4 md:p-8 animate-fade-in">
        {availableTabs.length > 1 && (
          <Tabs
            label="Audit sections"
            items={availableTabs}
            value={tab}
            onChange={id => setSearchParams(id === 'overview' ? {} : { tab: id }, { replace: true })}
          />
        )}

        {tab === 'report_display' && <PlatformReportSettingsPanel />}
        {tab === 'klaviyo_benchmarks' && <BenchmarkSettingsPanel />}
        {tab === 'core_flow_standards' && <CoreFlowStandardsPanel />}
        {tab === 'email_library' && <EmailLibraryPanel />}

        {tab === 'overview' && (
        <>
        <Modal
          open={deleteConfirmOpen}
          title="Delete audit?"
          onClose={() => {
            if (deleting) return;
            setDeleteConfirmOpen(false);
            setDeletingAudit(null);
          }}
          className="max-w-lg"
        >
          <div className="p-5">
            <p className="text-sm text-gray-700">
              {deletingAudit
                ? `Delete “${deletingAudit.title}”? This action cannot be undone.`
                : 'Delete this audit? This action cannot be undone.'}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteConfirmOpen(false);
                  setDeletingAudit(null);
                }}
                className="px-4 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting || !deletingAudit}
                onClick={async () => {
                  if (!deletingAudit) return;
                  try {
                    setDeleting(true);
                    const { data, error: fnError } = await supabase.functions.invoke('admin_delete_audit', {
                      body: { audit_id: deletingAudit.id },
                    });
                    if (fnError) throw fnError;
                    if (data?.ok !== true) throw new Error(data?.error?.message ?? 'Failed to delete audit');
                    setAudits(prev => prev.filter(a => a.id !== deletingAudit.id));
                    setDeleteConfirmOpen(false);
                    setDeletingAudit(null);
                  } catch (err: unknown) {
                    toast(err instanceof Error ? err.message : 'Failed to delete audit', { tone: 'error' });
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {deleting ? 'Deleting…' : 'Delete audit'}
              </button>
            </div>
          </div>
        </Modal>

        <div className="flex flex-wrap items-center gap-3 mb-6">
          <div className="relative min-w-[200px] flex-1 basis-full sm:basis-auto max-w-md">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search audits..."
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
            />
          </div>
          <div className="relative">
            <Filter className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <div className="min-w-[160px]">
              <Select value={statusFilter} onValueChange={v => setStatusFilter(v)}>
                <SelectTrigger className="pl-9">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__"><SelectItemText>All</SelectItemText></SelectItem>
                  <SelectItem value="draft"><SelectItemText>Draft</SelectItemText></SelectItem>
                  <SelectItem value="in_review"><SelectItemText>In Review</SelectItemText></SelectItem>
                  <SelectItem value="viewer_only"><SelectItemText>Viewer Only</SelectItemText></SelectItem>
                  <SelectItem value="published"><SelectItemText>Published</SelectItemText></SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="min-w-[140px]">
            <Select value={typeFilter} onValueChange={v => setTypeFilter(v)}>
              <SelectTrigger>
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__"><SelectItemText>All types</SelectItemText></SelectItem>
                <SelectItem value="klaviyo"><SelectItemText>Klaviyo</SelectItemText></SelectItem>
                <SelectItem value="web"><SelectItemText>Web</SelectItemText></SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {error && (
          <div className="mb-6 text-sm text-red-600 bg-red-50 px-4 py-2.5 rounded-lg">
            {error}
          </div>
        )}

        {loading ? (
          <SkeletonTable rows={5} cols={6} />
        ) : filtered.length === 0 && audits.length > 0 ? (
          // Filters or a search with no hits: not a first run.
          <EmptyState
            icon={ClipboardCheck}
            title="No audits match these filters"
            description="Try a different search, or clear the filters to see every audit."
            action={
              <button
                onClick={resetListParams}
                className="rounded-lg border border-gray-200 bg-white px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Clear filters
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title="No audits found"
            description="Create your first audit to start identifying revenue opportunities."
            action={
              <button
                onClick={() => navigate('/audits/new', { state: { backgroundLocation: location } })}
                className="flex items-center gap-2 px-5 py-2.5 gradient-bg text-white text-sm font-medium rounded-lg hover:opacity-90 transition-opacity"
              >
                <Plus className="w-4 h-4" />
                Start First Audit
              </button>
            }
          />
        ) : (
          <div className="bg-white rounded-xl card-shadow overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead>
                <tr className="bg-gray-50">
                  <SortTh label="Audit" sortKey="title" sort={listParams.sort} dir={sortDir} onSort={onSort} />
                  <SortTh label="Client" sortKey="client" sort={listParams.sort} dir={sortDir} onSort={onSort} />
                  <SortTh label="Revenue Opp." sortKey="revenue" sort={listParams.sort} dir={sortDir} onSort={onSort} align="right" defaultDir="desc" />
                  <SortTh label="Status" sortKey="status" sort={listParams.sort} dir={sortDir} onSort={onSort} />
                  <SortTh label="Updated" sortKey="date" sort={listParams.sort} dir={sortDir} onSort={onSort} defaultDir="desc" />
                  <Th><span className="sr-only">Actions</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.map(audit => {
                  const client = clientById.get(audit.client_id);
                  const isLockedWeb = audit.audit_type === 'web' && webLocked;
                  return (
                    <tr
                      key={audit.id}
                      {...rowNavProps(`/audits/${audit.id}`, navigate, { disabled: isLockedWeb })}
                      className={`transition-colors ${isLockedWeb ? 'opacity-60 cursor-not-allowed' : 'hover:bg-gray-50/50 cursor-pointer'}`}
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 min-w-0">
                          {isLockedWeb ? (
                            <p className="text-sm font-medium text-gray-900 truncate">{audit.title}</p>
                          ) : (
                            <RowLink to={`/audits/${audit.id}`} className="truncate">{audit.title}</RowLink>
                          )}
                          {isLockedWeb ? (
                            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                              Work in progress
                            </span>
                          ) : (
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                audit.audit_type === 'web'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-violet-50 text-violet-700'
                              }`}
                            >
                              {audit.audit_type === 'web' ? 'Web' : 'Klaviyo'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <SiteFavicon url={client?.website_url} />
                          <span className="text-sm text-gray-600 truncate">{client?.company_name || 'Unknown'}</span>
                        </div>
                      </td>
                      <td className={`px-6 py-4 ${NUM_CELL}`}>
                        {/* A web audit has no revenue estimate; the cell read $0 always. */}
                        {audit.audit_type === 'web' ? (
                          <span className="text-sm text-gray-300">&mdash;</span>
                        ) : (
                          <span className="text-sm font-semibold text-emerald-700">
                            {formatCurrency(audit.total_revenue_opportunity)}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={audit.status} />
                          <AuditStatusBadge audit={audit} runningIds={runningIds} />
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs text-gray-400">
                        {new Date(audit.updated_at).toLocaleDateString()}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-1">
                          {audit.public_share_token && !isLockedWeb && (
                            <a
                              href={`/report/${audit.public_share_token}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={e => e.stopPropagation()}
                              className="p-1.5 rounded hover:bg-gray-100 transition-colors inline-flex"
                              title="Open public report in new tab"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-gray-400" />
                            </a>
                          )}
                          {hasRole('admin') && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setDeletingAudit(audit);
                                setDeleteConfirmOpen(true);
                              }}
                              className="p-1.5 rounded hover:bg-red-50 transition-colors"
                              title="Delete audit"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-gray-400 hover:text-red-600" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
