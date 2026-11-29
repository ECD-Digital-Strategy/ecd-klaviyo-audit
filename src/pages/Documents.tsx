import { useEffect, useMemo, useState } from 'react';
import { rowNavProps } from '../lib/row-nav';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FileText, LayoutTemplate, Plus, Search, Settings2, Trash2 } from 'lucide-react';
import TopBar from '../components/layout/TopBar';
import Modal from '../components/ui/Modal';
import { SkeletonTable } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import DocumentTemplatesPanel from '../components/document/DocumentTemplatesPanel';
import DocumentSettingsPanel from '../components/document/DocumentSettingsPanel';
import { DocumentAgentProvider } from '../components/document/agent/DocumentAgentContext';
import { DocumentAgentLayout, DocAgentToggleButton } from '../components/document/agent/DocumentAgentLayout';
import { deleteDocument, listDocuments } from '../lib/documents-db';
import { applyDraftAsNewDocument, type DocDraftPayload } from '../lib/document-agent';
import { linkDocConversationToDocument } from '../lib/document-agent-db';
import { isPastValidUntil } from '../lib/valid-until';
import type { Document, DocumentDisplayStatus } from '../lib/types';
import Tabs from '../components/ui/Tabs';
import { useListParams, sortRows, type SortDir } from '../lib/list-params';
import { RowLink, SortTh, Th } from '../components/ui/DataTable';

const TABS = [
  { id: 'overview', label: 'Documents', icon: FileText },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'settings', label: 'Document settings', icon: Settings2 },
] as const;

type TabId = (typeof TABS)[number]['id'];

const STATUS_LABELS: Record<DocumentDisplayStatus, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'bg-gray-100 text-gray-600' },
  sent: { label: 'Sent', tone: 'bg-blue-50 text-blue-600' },
  viewed: { label: 'Viewed', tone: 'bg-purple-50 text-purple-600' },
  signed: { label: 'Signed', tone: 'bg-emerald-50 text-emerald-600' },
  void: { label: 'Void', tone: 'bg-red-50 text-red-600' },
  expired: { label: 'Expired', tone: 'bg-amber-50 text-amber-700' },
};

function displayStatus(doc: Document): DocumentDisplayStatus {
  // Same New York clock as the public link (valid-until.ts).
  if ((doc.status === 'sent' || doc.status === 'viewed') && isPastValidUntil(doc.valid_until)) return 'expired';
  return doc.status;
}

function DocumentList({
  documents,
  onDeleted,
  emptyAction,
}: {
  documents: Document[];
  onDeleted: (id: string) => void;
  emptyAction: React.ReactNode;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [deleteTarget, setDeleteTarget] = useState<Document | null>(null);
  // Search and sort in the URL, like the other lists.
  const [listParams, setListParams, resetListParams] = useListParams({ q: '', sort: 'updated', dir: 'desc' });
  const sortDir: SortDir = listParams.dir === 'asc' ? 'asc' : 'desc';
  const onSort = (sort: string, dir: SortDir) => setListParams({ sort, dir });
  const q = listParams.q.trim().toLowerCase();
  const shown = sortRows(
    q
      ? documents.filter(d =>
          (d.title || '').toLowerCase().includes(q) ||
          (d.recipient_name || '').toLowerCase().includes(q) ||
          (d.recipient_email || '').toLowerCase().includes(q) ||
          `doc-${String(d.document_number).padStart(4, '0')}`.includes(q))
      : documents,
    listParams.sort,
    sortDir,
    {
      title: d => d.title || null,
      recipient: d => d.recipient_name || d.recipient_email || null,
      status: d => displayStatus(d),
      updated: d => new Date(d.updated_at).getTime(),
    },
  );

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDocument(deleteTarget.id);
      onDeleted(deleteTarget.id);
      toast('Document deleted');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not delete document');
    } finally {
      setDeleteTarget(null);
    }
  };

  if (documents.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-gray-200 bg-white p-12 text-center">
        <FileText className="mx-auto h-9 w-9 text-gray-300" />
        <p className="mt-3 text-sm text-gray-500">No documents yet. Create one to send for signature.</p>
        <div className="mt-5 flex justify-center">{emptyAction}</div>
      </div>
    );
  }

  return (
    <>
    <div className="relative mb-4 max-w-md">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
      <input
        type="search"
        value={listParams.q}
        onChange={e => setListParams({ q: e.target.value })}
        placeholder="Search by title, recipient or DOC number..."
        aria-label="Search documents"
        className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-4 text-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary/20"
      />
    </div>
    {shown.length === 0 ? (
      <div className="rounded-xl border border-dashed border-gray-200 bg-white p-12 text-center">
        <p className="text-sm font-medium text-gray-900">No documents match “{listParams.q.trim()}”</p>
        <button
          type="button"
          onClick={resetListParams}
          className="mt-4 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Clear search
        </button>
      </div>
    ) : (
    <div className="overflow-x-auto rounded-xl bg-white card-shadow">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-gray-100">
            <SortTh className="px-5" label="Document" sortKey="title" sort={listParams.sort} dir={sortDir} onSort={onSort} />
            <SortTh className="px-5" label="Recipient" sortKey="recipient" sort={listParams.sort} dir={sortDir} onSort={onSort} />
            <SortTh className="px-5" label="Status" sortKey="status" sort={listParams.sort} dir={sortDir} onSort={onSort} />
            <SortTh className="px-5" label="Updated" sortKey="updated" sort={listParams.sort} dir={sortDir} onSort={onSort} defaultDir="desc" />
            <Th className="px-5"><span className="sr-only">Actions</span></Th>
          </tr>
        </thead>
        <tbody>
          {shown.map(doc => {
            const status = displayStatus(doc);
            return (
              <tr
                key={doc.id}
                {...rowNavProps(`/documents/${doc.id}`, navigate)}
                className="cursor-pointer border-b border-gray-50 last:border-0 hover:bg-gray-50/60"
              >
                <td className="px-5 py-3.5">
                  <div><RowLink to={`/documents/${doc.id}`}>{doc.title || 'Untitled document'}</RowLink></div>
                  <div className="text-xs text-gray-400">DOC-{String(doc.document_number).padStart(4, '0')}</div>
                </td>
                <td className="px-5 py-3.5 text-gray-600">
                  {doc.recipient_name || doc.recipient_email || <span className="text-gray-300">Not set</span>}
                </td>
                <td className="px-5 py-3.5">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_LABELS[status].tone}`}>
                    {STATUS_LABELS[status].label}
                  </span>
                </td>
                <td className="px-5 py-3.5 text-gray-500">{new Date(doc.updated_at).toLocaleDateString()}</td>
                <td className="px-5 py-3.5 text-right">
                  {/* A signed document is a completed agreement: it can be kept or
                      voided before signing, never deleted from the list. */}
                  {!doc.signed_at && doc.status !== 'signed' && (
                    <button
                      onClick={e => { e.stopPropagation(); setDeleteTarget(doc); }}
                      className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500"
                      aria-label="Delete document"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    )}

      <Modal open={!!deleteTarget} title="Delete document?" onClose={() => setDeleteTarget(null)} className="max-w-md">
        <div className="p-5">
          <p className="text-sm text-gray-700">Permanently delete "{deleteTarget?.title || 'Untitled document'}"? This cannot be undone.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button onClick={() => setDeleteTarget(null)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
            <button onClick={remove} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">Delete</button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export default function Documents() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: TabId = TABS.some(t => t.id === tabParam) ? (tabParam as TabId) : 'overview';

  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError('');
        const data = await listDocuments();
        if (!cancelled) setDocuments(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load documents');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const newButton = useMemo(
    () => (
      <button
        onClick={() => navigate('/documents/new')}
        className="flex items-center gap-2 rounded-lg gradient-bg px-4 py-2 text-sm font-medium text-white hover:opacity-90"
      >
        <Plus className="h-4 w-4" /> New Document
      </button>
    ),
    [navigate],
  );

  const onApplyDraft = async (draft: DocDraftPayload, conversationId: string) => {
    const doc = await applyDraftAsNewDocument(draft);
    if (conversationId) await linkDocConversationToDocument(conversationId, doc.id).catch(() => {});
    navigate(`/documents/${doc.id}`);
  };

  return (
    <DocumentAgentProvider config={{ documentId: null, onApplyDraft }}>
      <DocumentAgentLayout>
        <div>
          <TopBar
            title="Documents"
            subtitle={`${documents.length} total`}
            actions={
              <div className="flex items-center gap-3">
                {newButton}
                <DocAgentToggleButton className="px-4 py-2 text-sm" />
              </div>
            }
          />

          <div className="p-4 md:p-8 animate-fade-in">
            <Tabs
              label="Document sections"
              items={TABS}
              value={tab}
              onChange={id => setSearchParams(id === 'overview' ? {} : { tab: id }, { replace: true })}
            />

            {tab === 'overview' && (
              <>
                {error && <div className="mb-6 rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-600">{error}</div>}
                {loading ? (
                  <SkeletonTable rows={5} cols={5} />
                ) : (
                  <DocumentList
                    documents={documents}
                    onDeleted={id => setDocuments(prev => prev.filter(d => d.id !== id))}
                    emptyAction={newButton}
                  />
                )}
              </>
            )}
            {tab === 'templates' && <DocumentTemplatesPanel />}
            {tab === 'settings' && <DocumentSettingsPanel />}
          </div>
        </div>
      </DocumentAgentLayout>
    </DocumentAgentProvider>
  );
}
