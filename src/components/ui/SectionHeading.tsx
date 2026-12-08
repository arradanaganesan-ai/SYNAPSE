import type { ElementType, ReactNode } from 'react';

interface SectionHeadingProps {
  /** Two-digit section index, e.g. "02". Rendered in mono. */
  index: string;
  /** Tracked uppercase label, e.g. "NETWORK INTELLIGENCE". */
  kicker: string;
  title: ReactNode;
  /** Instrument Serif italic deck — the editorial counterweight to the title. */
  deck?: ReactNode;
  /** Anchor id so navigation can target the section. */
  id?: string;
  /** Right-hand controls for the section. */
  actions?: ReactNode;
  /** Heading level. Keep the document outline correct. */
  as?: 'h2' | 'h3';
  className?: string;
}

/**
 * The signature SYNAPSE masthead: mono index, hairline, tracked kicker, then an
 * asymmetric split — display title left, serif deck right.
 */
export function SectionHeading({
  index,
  kicker,
  title,
  deck,
  id,
  actions,
  as: Heading = 'h2',
  className = '',
}: SectionHeadingProps) {
  return (
    <header id={id} className={`scroll-mt-24 ${className}`.trim()}>
      <div className="flex items-center gap-4">
        <span className="label-mono text-mint-dim">{index}</span>
        <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
        <span className="label-mono">{kicker}</span>
      </div>

      <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <Heading className="display max-w-[18ch] text-h2 text-warmgrey">
          {title}
        </Heading>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>

      {deck && (
        <p className="editorial mt-4 max-w-[46ch] text-lede text-ash lg:ml-auto lg:text-right">
          {deck}
        </p>
      )}
    </header>
  );
}

interface EyebrowProps {
  children: ReactNode;
  tone?: 'default' | 'mint' | 'ochre' | 'clay' | 'sage';
  className?: string;
}

const EYEBROW_TONES: Record<NonNullable<EyebrowProps['tone']>, string> = {
  default: 'text-ash-dim',
  mint: 'text-mint-dim',
  ochre: 'text-ochre',
  clay: 'text-clay',
  sage: 'text-sage',
};

/** Small tracked label above a block of content. */
export function Eyebrow({ children, tone = 'default', className = '' }: EyebrowProps) {
  return (
    <span className={`label-mono ${EYEBROW_TONES[tone]} ${className}`.trim()}>
      {children}
    </span>
  );
}

interface HeadingProps {
  children: ReactNode;
  as?: ElementType;
  className?: string;
}

/** Display heading at the smaller editorial sizes. */
export function Heading({ children, as: Tag = 'h3', className = '' }: HeadingProps) {
  return <Tag className={`display text-h3 text-warmgrey ${className}`.trim()}>{children}</Tag>;
}
