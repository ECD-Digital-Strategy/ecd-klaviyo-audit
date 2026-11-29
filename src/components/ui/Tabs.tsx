import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

export type TabItem<T extends string> = { id: T; label: string; icon?: LucideIcon };

/**
 * The page-level tab bar (Audits, Proposals, Documents, Settings, Outreach).
 * One look everywhere; scrolls sideways on a phone instead of widening the
 * page; arrow keys move between tabs. `trailing` sits at the right, outside the
 * scrolling strip, so a menu in it (the year picker) is never clipped.
 */
export default function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  trailing,
  className,
}: {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** What the tabs switch between, for screen readers, e.g. "Audits sections". */
  label: string;
  trailing?: ReactNode;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = items.length - 1;
    const next =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
        : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
          : e.key === 'Home' ? 0
            : e.key === 'End' ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    onChange(items[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div className={cn('mb-6 flex items-center gap-2 border-b border-gray-100 pb-3', className)}>
      <div role="tablist" aria-label={label} className="flex min-w-0 items-center gap-2 overflow-x-auto">
        {items.map((t, i) => {
          const selected = t.id === value;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              ref={el => { refs.current[i] = el; }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(t.id)}
              onKeyDown={e => onKeyDown(e, i)}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40',
                selected ? 'bg-brand-primary/10 text-brand-primary' : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700',
              )}
            >
              {Icon && <Icon className="h-4 w-4" aria-hidden />}
              {t.label}
            </button>
          );
        })}
      </div>
      {trailing && <div className="ml-auto shrink-0">{trailing}</div>}
    </div>
  );
}
