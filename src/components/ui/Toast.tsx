import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import { AlertCircle, Check } from 'lucide-react';

interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

type ToastOptions = { tone?: 'success' | 'error' };
type ShowToast = (message: string, options?: ToastOptions) => void;

const ToastContext = createContext<ShowToast>(() => {});

let savedToastTimer: ReturnType<typeof setTimeout> | null = null;

/** Coalesced "Saved" toast — appears ~500ms after the last successful save in a burst. */
export function scheduleSavedToast(showToast: (message: string) => void, delayMs = 500) {
  if (savedToastTimer) clearTimeout(savedToastTimer);
  savedToastTimer = setTimeout(() => {
    showToast('Saved');
    savedToastTimer = null;
  }, delayMs);
}

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  const showToast = useCallback<ShowToast>((message, options) => {
    const id = ++counter.current;
    const tone = options?.tone ?? 'success';
    setToasts(prev => [...prev, { id, message, tone }]);
    // An error needs reading, not a glance: it stays longer.
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, tone === 'error' ? 6000 : 2200);
  }, []);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      <div className="fixed bottom-24 right-5 z-[9999] flex flex-col items-end gap-1.5 pointer-events-none">
        {toasts.map(t => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={`flex max-w-sm items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium shadow-sm backdrop-blur-sm animate-slide-up pointer-events-auto ${
              t.tone === 'error'
                ? 'border-red-200 bg-red-50/95 text-red-700'
                : 'border-gray-200/80 bg-white/95 text-gray-600'
            }`}
          >
            {t.tone === 'error'
              ? <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-500" strokeWidth={2.5} />
              : <Check className="h-3 w-3 shrink-0 text-emerald-500" strokeWidth={2.5} />}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
