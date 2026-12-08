import type { HTMLAttributes, ReactNode } from 'react';

type PanelTone = 'default' | 'raised' | 'well' | 'accent';

interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * default  — flat graphite surface with one hairline (the norm)
   * raised   — same, plus the overlay shadow for genuinely floating layers
   * well     — recessed obsidian well for readouts and inputs
   * accent   — hairline turns mint; use only for the live/active surface
   */
  tone?: PanelTone;
  children: ReactNode;
}

const TONES: Record<PanelTone, string> = {
  default: 'panel',
  raised: 'panel shadow-overlay',
  well: 'well',
  accent: 'panel panel-active',
};

export function Panel({
  tone = 'default',
  className = '',
  children,
  ...rest
}: PanelProps) {
  return (
    <div className={`${TONES[tone]} rounded-2xl ${className}`.trim()} {...rest}>
      {children}
    </div>
  );
}

/** Panel that keeps semantic sectioning for document outline / screen readers. */
export function PanelSection({
  tone = 'default',
  className = '',
  children,
  ...rest
}: PanelProps) {
  return (
    <section className={`${TONES[tone]} rounded-2xl ${className}`.trim()} {...rest}>
      {children}
    </section>
  );
}
