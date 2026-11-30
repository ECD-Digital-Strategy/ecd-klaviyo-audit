import { useState } from 'react';
import { Loader2, UploadCloud } from 'lucide-react';
import { useReportEdit } from '../report/edit/ReportEditContext';
import { useToast } from '../ui/Toast';
import { republishAudit } from '../../lib/db';

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Draft-then-republish for a published report: the client's link shows the
 * copy saved at publish time, and this is where the draft becomes that copy.
 * Pending edits are saved first so nothing typed a moment ago is left out.
 */
export default function RepublishBanner({
  auditId,
  publishedAt,
  changed,
  onRepublished,
}: {
  auditId: string;
  publishedAt: string | null;
  changed: boolean;
  onRepublished: (publishedAt: string | null) => void;
}) {
  const { flushSaves } = useReportEdit();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const republish = async () => {
    setBusy(true);
    try {
      await flushSaves();
      const at = await republishAudit(auditId);
      onRepublished(at);
      toast('Republished. The client now sees this version.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not republish. Please try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const since = publishedAt ? `published ${formatWhen(publishedAt)}` : 'last published';

  return (
    <div
      role="status"
      className={`report-viewport-bleed flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b px-6 py-2.5 text-center text-sm ${
        changed ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-gray-200 bg-gray-50 text-gray-600'
      }`}
    >
      <span>
        {changed ? (
          <>
            <strong>You have changes the client can&apos;t see yet.</strong> Their link shows the version {since}.
          </>
        ) : (
          <>Edits here are a draft. The client&apos;s link shows the version {since} until you republish.</>
        )}
      </span>
      <button
        type="button"
        onClick={() => void republish()}
        disabled={busy}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-60 ${
          changed ? 'bg-brand-primary text-white hover:bg-brand-primary-dark' : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
        }`}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UploadCloud className="h-4 w-4" aria-hidden />}
        {busy ? 'Republishing…' : 'Republish'}
      </button>
    </div>
  );
}
