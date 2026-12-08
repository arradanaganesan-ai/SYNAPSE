import type { ReactNode } from 'react';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { SITE_SECTION_LABELS, type SiteSectionId } from '@/types/synapse';

export interface SectionCopy {
  id: SiteSectionId;
  index: string;
  title: string;
  deck: string;
}

interface SiteSectionProps {
  copy: SectionCopy;
  /**
   * `flush` drops the standard vertical padding so a section can bleed a
   * full-bleed instrument panel up to the masthead rule.
   */
  children: ReactNode;
  /** Right-hand controls pinned to the masthead. */
  actions?: ReactNode;
  /** Alternate ground — used to separate the densest instrument sections. */
  ground?: 'default' | 'raised';
}

const GROUNDS: Record<NonNullable<SiteSectionProps['ground']>, string> = {
  default: '',
  raised: 'bg-graphite-2/40',
};

/**
 * The site's section chassis: hairline-bound block, masthead, then whatever
 * body the section supplies. Every anchor the masthead navigation targets is
 * created here so nav, scroll spy and deep links cannot drift apart.
 */
export function SiteSection({
  copy,
  children,
  actions,
  ground = 'default',
}: SiteSectionProps) {
  return (
    <section
      id={copy.id}
      className={`scroll-mt-24 border-b border-hairline ${GROUNDS[ground]}`.trim()}
    >
      <div className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 sm:py-20">
        <SectionHeading
          index={copy.index}
          kicker={SITE_SECTION_LABELS[copy.id]}
          title={copy.title}
          deck={copy.deck}
          actions={actions}
        />
        {children}
      </div>
    </section>
  );
}
