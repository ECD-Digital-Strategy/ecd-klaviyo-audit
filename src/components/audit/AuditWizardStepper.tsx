import { Fragment } from 'react';
import { Check } from 'lucide-react';

interface Step {
  label: string;
  description: string;
}

interface AuditWizardStepperProps {
  steps: Step[];
  currentStep: number;
}

/**
 * Circles for every step, a label only on the current one. Five labels side by
 * side did not fit the full-page wizard and clipped the last step; the other
 * names stay available on hover and to screen readers.
 */
export default function AuditWizardStepper({ steps, currentStep }: AuditWizardStepperProps) {
  const current = steps[Math.min(currentStep, steps.length - 1)];
  return (
    <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
      <p className="shrink-0 text-sm text-gray-500" aria-live="polite">
        {steps.length > 1 && <span>Step {Math.min(currentStep, steps.length - 1) + 1} of {steps.length} · </span>}
        <span className="font-semibold text-gray-900">{current?.label}</span>
      </p>
      {steps.length > 1 && (
        <ol className="flex min-w-0 flex-1 items-center" aria-label="Steps">
          {steps.map((step, i) => {
            const isCompleted = i < currentStep;
            const isCurrent = i === currentStep;
            return (
              <Fragment key={i}>
                <li
                  className="flex shrink-0"
                  title={`${step.label}: ${step.description}`}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition-all ${
                      isCompleted
                        ? 'gradient-bg text-white'
                        : isCurrent
                          ? 'border-2 border-brand-primary bg-brand-primary/10 text-brand-primary'
                          : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {isCompleted ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
                    <span className="sr-only">{step.label}{isCompleted ? ' (done)' : ''}</span>
                  </span>
                </li>
                {i < steps.length - 1 && (
                  <li
                    className={`mx-2 h-px min-w-4 flex-1 self-center bg-gray-200 ${i < currentStep ? '!bg-brand-primary' : ''}`}
                    aria-hidden
                  />
                )}
              </Fragment>
            );
          })}
        </ol>
      )}
    </div>
  );
}
