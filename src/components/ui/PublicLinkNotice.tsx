import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import ReportBrandMark from '../report/ReportBrandMark';

/**
 * The full-page message a client sees when a shared link can't show anything
 * (not found, expired, offline). Branded, so a dead link still looks like it
 * came from us, and always says what to do next.
 */
export default function PublicLinkNotice({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-[#f9f9f9] p-6">
      <ReportBrandMark subtitle="Ecommerce growth agency" />
      <div className="w-full max-w-md rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-sm">
        <Icon className="mx-auto mb-4 h-10 w-10 text-gray-300" aria-hidden />
        <h1 className="mb-2 text-lg font-bold text-gray-900">{title}</h1>
        <div className="text-sm leading-relaxed text-gray-500">{description}</div>
        {action}
        <p className="mt-6 border-t border-gray-100 pt-4 text-xs text-gray-400">
          Reply to the email this link came in, or visit{' '}
          <a href="https://ecdigitalstrategy.com" className="font-medium text-brand-primary hover:underline">
            ecdigitalstrategy.com
          </a>
          .
        </p>
      </div>
    </div>
  );
}
