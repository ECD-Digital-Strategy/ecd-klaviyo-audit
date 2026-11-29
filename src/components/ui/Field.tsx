import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export type FieldControlProps = {
  id: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
};

/**
 * A labelled form field: the label is tied to its input (click and screen
 * readers both work), required fields carry a marker, and the hint or error
 * sits under the input and is announced with it.
 *
 *   <Field label="Company name" required error={errors.company}>
 *     {p => <Input {...p} value={…} onChange={…} />}
 *   </Field>
 */
export function Field({
  label,
  required = false,
  hint,
  error,
  aside,
  className,
  children,
}: {
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  /** Sits right of the label, e.g. a help link. */
  aside?: ReactNode;
  className?: string;
  children: (props: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const describedId = `${id}-desc`;
  const described = Boolean(error || hint);
  return (
    <div className={className}>
      <div className="mb-1 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <label htmlFor={id} className="block text-sm font-medium text-gray-700">
          {label}
          {required && <span className="ml-0.5 text-red-500" aria-hidden>*</span>}
        </label>
        {aside}
      </div>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described ? describedId : undefined,
        'aria-required': required || undefined,
      })}
      {error ? (
        <p id={describedId} className="mt-1 text-xs text-red-600">{error}</p>
      ) : hint ? (
        <p id={describedId} className="mt-1 text-xs text-gray-400">{hint}</p>
      ) : null}
    </div>
  );
}

const CONTROL =
  'w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-1 aria-[invalid=true]:border-red-300 aria-[invalid=true]:focus:border-red-400 aria-[invalid=true]:focus:ring-red-200 border-gray-200 focus:border-brand-primary focus:ring-brand-primary/20';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(CONTROL, className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(CONTROL, 'resize-none', className)} {...rest} />;
});
