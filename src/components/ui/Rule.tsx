import type { ReactNode } from 'react';

interface RuleProps {
  /** Optional label sitting on the rule, in tracked mono. */
  label?: string;
  /** Put the label at the trailing edge instead of the leading edge. */
  trailing?: boolean;
  className?: string;
}

/** A hairline with an optional technical label. The recurring structural mark. */
export function Rule({ label, trailing = false, className = '' }: RuleProps) {
  if (!label) {
    return <hr className={`border-0 border-t border-hairline ${className}`.trim()} />;
  }

  return (
    <div
      className={`flex items-center gap-3 ${className}`.trim()}
      role="presentation"
    >
      {trailing && <span className="label-mono shrink-0">{label}</span>}
      <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
      {!trailing && <span className="label-mono shrink-0">{label}</span>}
    </div>
  );
}

interface DividerProps {
  children: ReactNode;
  className?: string;
}

/** Labelled horizontal rule used between dense data blocks. */
export function LabeledRule({ children, className = '' }: DividerProps) {
  return (
    <div className={`flex items-center gap-3 ${className}`.trim()}>
      <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
      <span className="label-mono">{children}</span>
      <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
    </div>
  );
}
