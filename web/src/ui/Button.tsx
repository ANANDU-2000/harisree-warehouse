import { SpinnerSvg } from './BrandLoader'
import { clsx } from 'clsx'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * HexaPillButton (redesign-v2 hexa_v2_components.dart): pill, 56px (48 small), 3px bottom
 * "edge" that presses down, 17px/800 label. Disabled = surface2 face, border edge, disabled text.
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const styles: Record<Variant, string> = {
  primary: 'bg-primary text-white shadow-sm active:bg-primary-pressed',
  secondary: 'border border-border-strong bg-card text-link active:bg-surface2',
  ghost: 'text-primary hover:bg-primary-soft',
  danger: 'bg-error text-white shadow-sm active:brightness-90',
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
        'inline-flex items-center justify-center gap-2 rounded-lg px-5 font-semibold transition duration-150 select-none active:scale-[0.98]',
        small ? 'min-h-11 text-[15px]' : 'min-h-[50px] text-base',
        off && variant !== 'ghost'
          ? 'cursor-not-allowed bg-surface2 text-disabled'
          : styles[variant],
        off && variant === 'ghost' && 'cursor-not-allowed text-disabled',
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <SpinnerSvg className="size-[22px]" /> : icon}
      {loading ? <span className="sr-only">{children}</span> : children}
    </button>
  )
}
