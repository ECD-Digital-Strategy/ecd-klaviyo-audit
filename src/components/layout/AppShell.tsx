import { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import { useEffect, useMemo, useState } from 'react';
import AppPreloader from '../ui/AppPreloader';
import ErrorBoundary from '../ui/ErrorBoundary';
import WhatsNewModal from './WhatsNewModal';
import { AppRail } from './AppRail';
import { MobileNavContext } from './mobile-nav';

const AUDIT_WORKSPACE_PATH = /^\/audits\/[^/]+$/;
// The document workspace (a single doc, its editor, or a template editor) wants
// the extra width; the list and "new" pages do not.
function isDocumentWorkspace(pathname: string): boolean {
  return pathname.startsWith('/documents/') && pathname !== '/documents/new';
}

// Phones (below Tailwind's md): the menu is a 68px icon strip and opens OVER the
// page instead of pushing it aside. Pushing it left a phone about 135px for the
// page, so everything spilled past the edge (Emil, 2026-10-28).
const PHONE = '(max-width: 767px)';
const isPhone = () => typeof window !== 'undefined' && window.matchMedia(PHONE).matches;

export default function AppShell() {
  const location = useLocation();
  const wantsCollapse = useMemo(
    () => AUDIT_WORKSPACE_PATH.test(location.pathname) || isDocumentWorkspace(location.pathname),
    [location.pathname],
  );
  const initial = () => wantsCollapse || isPhone() || readCollapsedPreference();
  const [collapsed, setCollapsedState] = useState(initial);
  const [phone, setPhone] = useState(isPhone);

  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const onChange = () => setPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Collapsing on a computer is a preference worth keeping across visits;
  // opening the drawer on a phone is not.
  const setCollapsed = (next: boolean) => {
    setCollapsedState(next);
    if (!isPhone() && !wantsCollapse) writeCollapsedPreference(next);
  };

  // On every page change: the page's own preference, and always closed on a phone.
  useEffect(() => {
    setCollapsedState(wantsCollapse || isPhone() || readCollapsedPreference());
  }, [wantsCollapse, location.pathname]);

  // Phones: Escape closes the open menu drawer.
  const drawerOpen = phone && !collapsed;
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCollapsedState(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const mobileNav = useMemo(() => ({ open: () => setCollapsedState(false) }), []);

  return (
    <MobileNavContext.Provider value={mobileNav}>
    <div className="min-h-screen bg-[#f8f8f8]">
      <WhatsNewModal />
      {/* Phones: the menu is a drawer over the page, opened from the menu
          button in the top bar; tapping outside closes it. */}
      {drawerOpen && (
        <div className="fixed inset-0 z-30 bg-black/30 md:hidden" aria-hidden onClick={() => setCollapsedState(true)} />
      )}
      {/* The ECD app rail (Zak, 2026-10-27): the same column in every ECD app, left of
          this app's own menu, above it so the More list can open over it. Phones get it
          behind the Apps button in the menu. An aside, so printing hides it. */}
      <aside className="hidden md:block fixed left-0 top-0 h-screen w-[68px] z-40 px-1.5 bg-white border-r border-gray-100">
        <AppRail />
      </aside>
      <Sidebar collapsed={collapsed} onCollapsedChange={setCollapsed} />
      <div
        className={`app-shell-offset ${
          // Phones: the page gets the full width; the menu opens over it.
          collapsed ? 'ml-0 md:ml-[136px]' : 'ml-0 md:ml-[308px]'
        } flex flex-col min-h-screen transition-[margin] duration-300`}
      >
        <main className="flex flex-1 flex-col min-h-[100dvh]">
          {/* A crashing page keeps the menu; moving to another page clears it. */}
          <ErrorBoundary compact resetKey={location.pathname}>
            <Suspense fallback={<AppPreloader compact />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
    </MobileNavContext.Provider>
  );
}

const COLLAPSE_KEY = 'ecd.sidebarCollapsed';

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsedPreference(collapsed: boolean) {
  try {
    window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage blocked: the menu simply opens expanded next time.
  }
}
