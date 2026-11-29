import type { LucideIcon } from 'lucide-react';

interface KPICardProps {
  label: string;
  value: string | number;
  change?: string;
  /** Small neutral context line under the value (e.g. "3 proposals"). */
  sub?: string;
  icon: LucideIcon;
  accent?: 'primary' | 'secondary' | 'success' | 'warning';
}

const accentStyles = {
  primary: 'bg-brand-primary/10 text-brand-primary',
  secondary: 'bg-emerald-50 text-emerald-700',
  success: 'bg-emerald-50 text-emerald-600',
  warning: 'bg-amber-50 text-amber-600',
};

export default function KPICard({ label, value, change, sub, icon: Icon, accent = 'primary' }: KPICardProps) {
  return (
    <div className="bg-white rounded-xl p-5 card-shadow hover:card-shadow-hover transition-shadow duration-200">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 pt-1 text-sm text-gray-500 font-medium">{label}</p>
        <div className={`w-10 h-10 shrink-0 rounded-lg flex items-center justify-center ${accentStyles[accent]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      {/* Never truncate the number. "$77,..." hides the magnitude, which is the
          one thing the card exists to show. It gets the card's full width below
          the icon row: beside the icon it wrapped mid-number ("$435,34 / 4"). */}
      <p className="text-xl sm:text-2xl font-bold text-gray-900 mt-1 break-words tabular-nums">{value}</p>
      {change && (
        <p className="text-xs text-emerald-600 font-medium mt-1">{change}</p>
      )}
      {/* Below the icon row, not beside it: the context line gets the card's full
          width so it fits on one line instead of being squeezed into the narrow
          column left of the icon. */}
      {sub && (
        <p className="mt-1 truncate whitespace-nowrap text-xs font-medium text-gray-400" title={sub}>
          {sub}
        </p>
      )}
    </div>
  );
}
