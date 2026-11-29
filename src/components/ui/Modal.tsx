import { type ReactNode, useCallback, useId, useMemo, useRef, useState } from 'react';
import { ModalControlsContext } from './modal-context';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useOverlay } from './overlay';
import { useConfirm } from './ConfirmProvider';

type ModalProps = {
  open: boolean;
  title?: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  /** True while the modal holds input that closing would throw away. Escape,
   * the backdrop and the X then ask first instead of closing straight away. */
  dirty?: boolean;
  /** What the discard question says, when `dirty`. */
  dirtyMessage?: string;
};

export default function Modal({ open, title, children, onClose, className, dirty = false, dirtyMessage }: ModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const confirm = useConfirm();
  // Content inside can also report unsaved input (useModalDirty), for modals
  // whose form state lives in the child, like Add Client and New Audit.
  const [childDirty, setChildDirty] = useState(false);
  const isDirty = dirty || childDirty;

  const requestClose = useCallback(async () => {
    if (isDirty) {
      const discard = await confirm({
        title: 'Discard what you typed?',
        body: dirtyMessage ?? 'Closing this loses what you have entered so far.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        destructive: true,
      });
      if (!discard) return;
    }
    onClose();
  }, [isDirty, dirtyMessage, confirm, onClose]);

  const controls = useMemo(
    () => ({ setDirty: setChildDirty, requestClose: () => { void requestClose(); } }),
    [requestClose],
  );

  useOverlay(open, panelRef, () => { void requestClose(); });

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      onMouseDown={e => { if (e.target === e.currentTarget) void requestClose(); }}
      role="presentation"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn('flex max-h-[90vh] w-full max-w-3xl flex-col bg-white rounded-xl shadow-xl border border-gray-100 outline-none', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
      >
          <div className="flex shrink-0 items-start justify-between gap-3 px-5 py-4 border-b border-gray-100">
            <div className="min-w-0">
              {title && <h2 id={titleId} className="text-base font-semibold text-gray-900 truncate">{title}</h2>}
            </div>
            <button
              type="button"
              onClick={() => { void requestClose(); }}
              aria-label="Close"
              data-overlay-close
              className="h-9 w-9 rounded-lg border border-gray-200 text-gray-400 hover:text-gray-700 hover:bg-gray-50 transition-colors inline-flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ModalControlsContext.Provider value={controls}>{children}</ModalControlsContext.Provider>
          </div>
      </div>
    </div>,
    document.body,
  );
}
