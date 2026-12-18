import { clsx } from 'clsx'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * HexaPillButton (redesign-v2 hexa_v2_components.dart): pill, 56px (48 small), 3px bottom
 * "edge" that presses down, 17px/800 label. Disabled = surface2 face, border edge, disabled text.
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const styles: Record<Variant, string> = {
  primary: 'bg-primary text-white shadow-[0_3px_0_var(--color-primary-edge)]',
  secondary: 'bg-card text-primary border border-border-strong shadow-[0_3px_0_var(--color-border-strong)]',
  ghost: 'text-primary hover:bg-primary-soft',
  danger: 'bg-error text-white shadow-[0_3px_0_color-mix(in_srgb,var(--color-error)_70%,black)]',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  loading?: boolean
  icon?: ReactNode
  block?: boolean
  small?: boolean
}

export function Button({ variant = 'primary', loading, icon, block, small, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  const off = disabled || loading
  return (
    <button
      type={type}
      disabled={off}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-full px-6 font-extrabold transition-transform select-none',
        small ? 'min-h-12 text-base' : 'min-h-14 text-[17px]',
        variant !== 'ghost' && !off && 'mb-[3px] active:translate-y-[3px] active:shadow-none',
        variant !== 'ghost' && off && 'mb-[3px]',
        off && variant !== 'ghost'
          ? 'cursor-not-allowed bg-surface2 text-disabled shadow-[0_3px_0_var(--color-border)]'
          : styles[variant],
        off && variant === 'ghost' && 'cursor-not-allowed text-disabled',
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <span className="size-[22px] animate-spin rounded-full border-[2.5px] border-current border-t-transparent" aria-hidden /> : icon}
      {loading ? <span className="sr-only">{children}</span> : children}
    </button>
  )
}
