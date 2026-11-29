import { createContext, useContext } from 'react';

/** Opens the menu drawer on phones. Null outside the staff shell (public pages). */
export const MobileNavContext = createContext<{ open: () => void } | null>(null);

export function useMobileNav() {
  return useContext(MobileNavContext);
}
