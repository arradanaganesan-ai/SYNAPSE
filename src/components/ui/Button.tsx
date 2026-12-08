import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Mint fill — the single dominant action on a surface. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading glyph. Decorative: pair with a text label for a11y. */
  icon?: ReactNode;
  /** Renders a trailing arrow affordance. */
  trailing?: ReactNode;
  children: ReactNode;
}

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-sm font-display font-medium ' +
  'transition-[background-color,border-color,color,opacity] duration-150 ease-out-soft ' +
  'disabled:cursor-not-allowed disabled:opacity-40 disabled:pointer-events-none';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-mint text-obsidian hover:bg-mint-hi active:bg-mint-dim',
  secondary:
    'border border-hairline-strong bg-transparent text-warmgrey hover:bg-graphite hover:border-mint-dim',
  ghost: 'text-ash hover:text-warmgrey hover:bg-graphite-2',
  danger: 'border border-clay/50 bg-clay/12 text-clay hover:bg-clay/20',
  quiet:
    'border border-hairline bg-graphite-2 text-ash hover:text-warmgrey hover:border-hairline-strong',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-[11px]',
  md: 'h-9 px-4 text-[13px]',
  lg: 'h-11 px-6 text-sm',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  trailing,
  className = '',
  type,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`.trim()}
      {...rest}
    >
      {icon}
      <span>{children}</span>
      {trailing}
    </button>
  );
}

/** Anchor-shaped twin of {@link Button}, for real navigation targets. */
interface LinkButtonProps {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function LinkButton({
  href,
  variant = 'secondary',
  size = 'md',
  icon,
  trailing,
  className = '',
  children,
}: LinkButtonProps) {
  return (
    <a
      href={href}
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`.trim()}
    >
      {icon}
      <span>{children}</span>
      {trailing}
    </a>
  );
}
