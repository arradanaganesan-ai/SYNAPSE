interface MarkProps {
  className?: string;
}

/**
 * SYNAPSE mark: two linked nodes with the link interrupted at the centre, the
 * interruption bridged by a single mint synapse. Drawn as vector so it scales
 * from a 16px favicon slot to a footer lockup without resampling.
 */
export function Mark({ className = '' }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="5"
        cy="12"
        r="3.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle
        cx="19"
        cy="12"
        r="3.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M8.6 12H10.4M13.6 12H15.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="1.7" fill="#b6d8ce" />
    </svg>
  );
}
