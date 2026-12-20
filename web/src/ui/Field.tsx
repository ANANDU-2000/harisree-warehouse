import { clsx } from 'clsx'
import { AlertCircle } from 'lucide-react'
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

interface FieldShellProps {
  label: string
  error?: string
  hint?: string
  required?: boolean
  id: string
  children: ReactNode
}

function FieldShell({ label, error, hint, required, id, children }: FieldShellProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="group relative pt-2">
        <label htmlFor={id} className="pointer-events-none absolute top-0 left-3 z-10 max-w-[calc(100%-1.5rem)] truncate rounded bg-card px-1 text-xs font-semibold text-muted group-focus-within:text-primary">
          {label}
          {required && <span className="text-error"> *</span>}
        </label>
        {children}
      </div>
      {error ? (
        <p id={`${id}-err`} role="alert" className="flex items-start gap-1 text-sm font-medium text-error"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

const control = (error?: string) =>
  clsx(
    'min-h-[52px] w-full rounded-xl border bg-card px-4 tablet:min-h-12 text-base font-medium text-text placeholder:text-disabled focus:border-primary focus:ring-2 focus:ring-primary/25 focus:outline-none disabled:bg-surface2',
    error ? 'border-error ring-2 ring-error/20' : 'border-border-strong/70',
  )

type Common = { label: string; error?: string; hint?: string; suffix?: ReactNode }

export const Input = forwardRef<HTMLInputElement, Common & InputHTMLAttributes<HTMLInputElement>>(function Input(
  { label, error, hint, required, id, className, suffix, ...rest },
  ref,
) {
  const auto = useId()
  const fid = id ?? auto
  const input = (
      <input
        ref={ref}
        id={fid}
        required={required}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${fid}-err` : undefined}
        className={clsx(control(error), suffix ? 'pr-14' : undefined, className)}
        {...rest}
      />
  )
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} id={fid}>
      {suffix ? (
        <div className="relative">
          {input}
          <div className="absolute inset-y-0 right-1 flex items-center">{suffix}</div>
        </div>
      ) : (
        input
      )}
    </FieldShell>
  )
})

export const Select = forwardRef<
  HTMLSelectElement,
  Common & SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string }
>(function Select({ label, error, hint, required, id, options, placeholder, className, ...rest }, ref) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} id={fid}>
      <select ref={ref} id={fid} required={required} aria-invalid={!!error || undefined} className={clsx(control(error), className)} {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, Common & TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { label, error, hint, required, id, className, ...rest },
  ref,
) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} id={fid}>
      <textarea ref={ref} id={fid} required={required} aria-invalid={!!error || undefined} className={clsx(control(error), 'py-2', className)} {...rest} />
    </FieldShell>
  )
})
