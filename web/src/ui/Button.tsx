import { clsx } from 'clsx'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * HexaPillButton (redesign-v2 hexa_v2_components.dart): pill, 56px (48 small), 3px bottom
 * "edge" that presses down, 17px/800 label. Disabled = surface2 face, border edge, disabled text.
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const styles: Record<Variant, string> = {
  primary: 'bg-primary text-white shadow-[0_6px_16px_-6px_rgba(8,127,99,.55)] active:bg-primary-pressed',
  secondary: 'bg-primary-soft text-primary active:bg-primary-soft2',
  ghost: 'text-primary hover:bg-primary-soft',
  danger: 'bg-error text-white shadow-[0_6px_16px_-6px_rgba(180,35,24,.45)] active:brightness-90',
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
        'inline-flex items-center justify-center gap-2 rounded-[14px] px-5 font-semibold transition duration-150 select-none active:scale-[0.98]',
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
      {loading ? <span className="size-[22px] animate-spin rounded-full border-[2.5px] border-current border-t-transparent" aria-hidden /> : icon}
      {loading ? <span className="sr-only">{children}</span> : children}
    </button>
  )
}
