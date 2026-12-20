import { clsx } from 'clsx'
import { AlertCircle } from '@/ui/icons'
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
      <label htmlFor={id} className="truncate px-0.5 text-[13px] font-semibold text-body">
        {label}
        {required && <span className="text-error"> *</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-err`} role="alert" className="flex items-start gap-1 px-0.5 text-sm font-medium text-error"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p className="px-0.5 text-sm text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

const control = (error?: string) =>
  clsx(
    'min-h-12 w-full rounded-xl border border-transparent bg-surface2 px-4 text-base font-medium text-text placeholder:text-disabled focus:border-primary focus:bg-card focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:opacity-60',
    error && 'border-error bg-card ring-2 ring-error/15',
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
