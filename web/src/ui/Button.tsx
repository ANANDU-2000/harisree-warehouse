import { SpinnerSvg } from './BrandLoader'
import { clsx } from 'clsx'
import { play } from './sound'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * HexaPillButton (redesign-v2 hexa_v2_components.dart): pill, 56px (48 small), 3px bottom
 * "edge" that presses down, 17px/800 label. Disabled = surface2 face, border edge, disabled text.
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const styles: Record<Variant, string> = {
  primary: 'bg-primary text-white shadow-[0_1px_2px_rgba(0,55,107,.3),inset_0_1px_0_rgba(255,255,255,.18)] active:bg-primary-pressed active:shadow-[inset_0_2px_4px_rgba(0,0,0,.25)]',
  secondary: 'border-[1.5px] border-field-border bg-glass-solid text-link shadow-[var(--shadow-field)] active:bg-surface2 active:shadow-[inset_0_2px_3px_rgba(0,0,0,.10)]',
  ghost: 'text-primary hover:bg-primary-soft',
  danger: 'bg-error text-white shadow-sm active:brightness-90 active:shadow-[inset_0_2px_4px_rgba(0,0,0,.25)]',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  loading?: boolean
  icon?: ReactNode
  block?: boolean
  small?: boolean
}

/** Page header action: icon only on phones so the title keeps its room, icon and label from tablet up. */
export function HeaderAction({ label, className, ...rest }: Omit<ButtonProps, 'children'> & { label: string; icon: ReactNode }) {
  return <Button small title={label} className={clsx('max-tablet:size-11 max-tablet:px-0', className)} {...rest}><span className="max-tablet:sr-only">{label}</span></Button>
}

export function Button({ variant = 'primary', loading, icon, block, small, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  const off = disabled || loading
  return (
    <button
      type={type}
      disabled={off}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex items-center justify-center gap-2 [&>svg]:shrink-0 rounded-xl px-5 font-bold transition duration-150 select-none active:scale-[0.98]',
        small ? clsx('min-h-11 text-[15px] whitespace-nowrap', !block && 'shrink-0') : 'min-h-[50px] text-base',
        off && variant !== 'ghost'
          ? 'cursor-not-allowed bg-surface2 text-disabled'
          : styles[variant],
        off && variant === 'ghost' && 'cursor-not-allowed text-disabled',
        block && 'btn-block w-full min-w-0',
        className,
      )}
      {...rest}
      onClick={(e) => { if (!off) play('tap'); rest.onClick?.(e) }}
    >
      {loading ? <SpinnerSvg className="size-[22px]" /> : icon}
      {loading ? <span className="sr-only">{children}</span> : children}
    </button>
  )
}
