import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { SortDir } from '../../lib/list-params';

/**
 * Building blocks for the list tables (Audits, Proposals, Documents), so they
 * share one look: sortable headers, money right-aligned, and a real link on
 * each row's title (keyboard, screen readers, right-click "open in new tab").
 */

// relative: keeps a screen-reader-only label (sr-only is absolutely placed) inside
// the table's scroll box; without it the label escaped and widened the phone page.
const TH = 'relative px-6 py-3 text-xs font-medium uppercase tracking-wide text-gray-500';

export function Th({ children, align = 'left', className }: { children?: ReactNode; align?: 'left' | 'right'; className?: string }) {
  return (
    <th scope="col" className={cn(TH, align === 'right' ? 'text-right' : 'text-left', className)}>
      {children}
    </th>
  );
}

/** A header that sorts its column. Click once for the column's natural order,
 * again to flip it. */
export function SortTh({
  label,
  sortKey,
  sort,
  dir,
  onSort,
  align = 'left',
  defaultDir = 'asc',
  className,
}: {
  label: string;
  sortKey: string;
  sort: string;
  dir: SortDir;
  onSort: (key: string, dir: SortDir) => void;
  align?: 'left' | 'right';
  /** The first click's direction: newest-first dates and biggest-first money want 'desc'. */
  defaultDir?: SortDir;
  className?: string;
}) {
  const active = sort === sortKey;
  const Icon = !active ? ArrowUpDown : dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn(TH, align === 'right' ? 'text-right' : 'text-left', className)}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey, active ? (dir === 'asc' ? 'desc' : 'asc') : defaultDir)}
        className={cn(
          'inline-flex items-center gap-1 rounded uppercase tracking-wide hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40',
          align === 'right' && 'flex-row-reverse',
          active && 'text-gray-800',
        )}
      >
        {label}
        <Icon className={cn('h-3 w-3', active ? 'opacity-100' : 'opacity-40')} aria-hidden />
      </button>
    </th>
  );
}

/** The row's title as a link. The row stays clickable everywhere; this makes
 * it reachable by keyboard and openable in a new tab like any link. */
export function RowLink({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'rounded text-sm font-medium text-gray-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40',
        className,
      )}
    >
      {children}
    </Link>
  );
}

/** Money and counts: right-aligned with figures that line up. */
export const NUM_CELL = 'text-right tabular-nums whitespace-nowrap';
