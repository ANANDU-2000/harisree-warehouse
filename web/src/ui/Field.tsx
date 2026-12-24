import { clsx } from 'clsx'
import { AlertCircle, Search, X } from '@/ui/icons'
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
    <div className="form-field flex min-w-0 flex-col gap-1.5">
      <div className="fbox relative">
        <label htmlFor={id}>
          {label}
          {required && <span className="text-error"> *</span>}
        </label>
        {children}
      </div>
      {error ? (
        <p id={`${id}-err`} role="alert" className="flex items-start gap-1 px-0.5 text-sm font-medium text-error"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p className="px-0.5 text-[13px] text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

// Visual rules live in styles.css (.field); the error look follows aria-invalid.
const control = () => 'field'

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
        className={clsx(control(), suffix ? 'has-suffix' : undefined, className)}
        {...rest}
      />
  )
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} id={fid}>
      {suffix ? (
        <>
          {input}
          <div className="absolute inset-y-0 right-1 flex items-center">{suffix}</div>
        </>
      ) : (
        input
      )}
    </FieldShell>
  )
})

/** The one search box: magnifier, 16px text, clear button. `label` is its accessible name. */
export function SearchField({ label, value, onChange, placeholder, className }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <label className={clsx('flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-field-border bg-card px-3 focus-within:border-primary focus-within:shadow-[var(--shadow-field-focus)]', className)}>
      <Search className="size-5 shrink-0 text-muted" />
      <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? label} autoComplete="off" className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted outline-none" />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="-mr-2 grid size-11 shrink-0 place-items-center"><X className="size-5 text-muted" /></button>}
    </label>
  )
}

export const Select = forwardRef<
  HTMLSelectElement,
  Common & SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string }
>(function Select({ label, error, hint, required, id, options, placeholder, className, ...rest }, ref) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} id={fid}>
      <select ref={ref} id={fid} required={required} aria-invalid={!!error || undefined} className={clsx(control(), className)} {...rest}>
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
      <textarea ref={ref} id={fid} required={required} aria-invalid={!!error || undefined} className={clsx(control(), className)} {...rest} />
    </FieldShell>
  )
})
