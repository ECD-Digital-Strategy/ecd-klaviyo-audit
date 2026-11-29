import { useState } from 'react';
import { Menu, Search, X } from 'lucide-react';
import GlobalSearch from '../ui/GlobalSearch';
import { useMobileNav } from './mobile-nav';

interface TopBarProps {
  title: string;
  subtitle?: string;
  leadingIcon?: React.ReactNode;
  actions?: React.ReactNode;
  /** Hide the built-in global search (e.g. when the page places search among its own actions). */
  hideSearch?: boolean;
}

const ICON_BUTTON =
  'md:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40';

export default function TopBar({ title, subtitle, leadingIcon, actions, hideSearch }: TopBarProps) {
  const mobileNav = useMobileNav();
  // Phones: search opens as its own full-width row instead of squeezing beside the title.
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);

  return (
    <header className="min-h-16 bg-white border-b border-gray-100 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 md:h-16 md:flex-nowrap md:px-8 md:py-0 shrink-0">
      <div className="flex items-center gap-2 min-w-0 md:gap-3">
        {/* Phones: the menu lives in a drawer; this is the way in. */}
        {mobileNav && (
          <button type="button" onClick={mobileNav.open} aria-label="Open menu" className={`${ICON_BUTTON} -ml-2`}>
            <Menu className="h-5 w-5" />
          </button>
        )}
        {leadingIcon}
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-gray-900 truncate">{title}</h1>
          {subtitle && <p className="text-sm text-gray-500 -mt-0.5 truncate">{subtitle}</p>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:gap-3">
        {actions}

        {!hideSearch && (
          <>
            <div className="hidden md:block">
              <GlobalSearch />
            </div>
            <button
              type="button"
              onClick={() => setPhoneSearchOpen(o => !o)}
              aria-label={phoneSearchOpen ? 'Close search' : 'Search clients and audits'}
              aria-expanded={phoneSearchOpen}
              className={ICON_BUTTON}
            >
              {phoneSearchOpen ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
            </button>
          </>
        )}
      </div>

      {!hideSearch && phoneSearchOpen && (
        <div className="w-full md:hidden">
          <GlobalSearch fullWidth autoFocus />
        </div>
      )}
    </header>
  );
}

/** The phone menu button, for pages with their own header instead of TopBar. */
export function MobileMenuButton() {
  const mobileNav = useMobileNav();
  if (!mobileNav) return null;
  return (
    <button type="button" onClick={mobileNav.open} aria-label="Open menu" className={`${ICON_BUTTON} -ml-2`}>
      <Menu className="h-5 w-5" />
    </button>
  );
}
