import { type ReactNode } from 'react';
import Drawer from '../ui/Drawer';

export function RevenueOpportunitiesDrawer({
  open,
  onClose,
  title = 'Revenue opportunities',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={title}
      subtitle="Select an add-on on the left to edit. Changes save automatically."
      className="max-w-[min(100vw,72rem)]"
      bodyClassName="flex flex-col overflow-hidden p-4 sm:p-5"
    >
      {children}
    </Drawer>
  );
}
