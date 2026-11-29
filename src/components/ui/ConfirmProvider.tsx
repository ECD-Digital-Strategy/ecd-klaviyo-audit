import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import ConfirmDialog from './ConfirmDialog';

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

// Outside a provider (tests, isolated renders) fall back to "no", never to the
// browser's confirm(), which the app no longer uses.
const ConfirmContext = createContext<ConfirmFn>(async () => false);

/**
 * `const confirm = useConfirm(); if (await confirm({ title: 'Delete it?' })) …`
 * The in-app replacement for window.confirm(): same one-line use, the app's own
 * dialog, and a real name on the button ("Delete", "Disconnect") instead of OK.
 */
export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>(options => {
    // A second ask while one is open answers the first with "no".
    resolveRef.current?.(false);
    setPending(options);
    return new Promise<boolean>(resolve => { resolveRef.current = resolve; });
  }, []);

  const settle = (ok: boolean) => {
    resolveRef.current?.(ok);
    resolveRef.current = null;
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        confirmLabel={pending?.confirmLabel ?? 'Confirm'}
        cancelLabel={pending?.cancelLabel}
        destructive={pending?.destructive}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      >
        {typeof pending?.body === 'string' ? <p>{pending.body}</p> : pending?.body}
      </ConfirmDialog>
    </ConfirmContext.Provider>
  );
}
