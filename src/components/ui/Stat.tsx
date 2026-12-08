import type { ReactNode } from 'react';

type StatTone = 'default' | 'mint' | 'ochre' | 'clay' | 'sage' | 'ash';

interface StatProps {
  label: string;
  value: ReactNode;
  /** Suffix shown after the value, e.g. "%", "s", "ms". */
  unit?: string;
  tone?: StatTone;
  /** Caption beneath the value. */
  note?: ReactNode;
  /** Renders as a compact row instead of a stacked block. */
  inline?: boolean;
  className?: string;
}

const TONES: Record<StatTone, string> = {
  default: 'text-warmgrey',
  mint: 'text-mint',
  ochre: 'text-ochre',
  clay: 'text-clay',
  sage: 'text-sage',
  ash: 'text-ash',
};

/**
 * Tabular numeric readout. Values are always `font-mono-num` so columns align,
 * and are never animated — a number that counts up implies a measurement that
 * may not exist.
 */
export function Stat({
  label,
  value,
  unit,
  tone = 'default',
  note,
  inline = false,
  className = '',
}: StatProps) {
  if (inline) {
    return (
      <div
        className={`flex items-baseline justify-between gap-3 py-1.5 ${className}`.trim()}
      >
        <span className="text-[11px] text-ash">{label}</span>
        <span className={`font-mono-num text-[13px] font-medium ${TONES[tone]}`}>
          {value}
          {unit && <span className="text-[11px] text-ash-dim">{unit}</span>}
        </span>
      </div>
    );
  }

  return (
    <div className={className}>
      <div className="label-mono">{label}</div>
      <div className={`mt-1.5 font-mono-num text-2xl font-semibold ${TONES[tone]}`}>
        {value}
        {unit && <span className="ml-0.5 text-sm font-normal text-ash-dim">{unit}</span>}
      </div>
      {note && <div className="mt-1 text-[11px] leading-relaxed text-ash-dim">{note}</div>}
    </div>
  );
}
