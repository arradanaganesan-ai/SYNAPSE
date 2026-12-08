import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { SITE_SECTION_LABELS, type SiteSectionId } from '@/types/synapse';
import { Mark } from '@/components/site/Mark';
import { LinkButton } from '@/components/ui/Button';

/** Sections exposed in the masthead. `hero` and `cta` are reached by scroll. */
const NAV_SECTIONS: SiteSectionId[] = [
  'problem',
  'intelligence',
  'compiler',
  'fieldkit',
  'benchmark',
  'architecture',
];

interface SiteHeaderProps {
  /** Id of the section currently under the reading position. */
  activeSection?: string | null;
}

export function SiteHeader({ activeSection = null }: SiteHeaderProps) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Escape closes the disclosure and returns focus to its trigger.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const linkCls = (active: boolean) =>
    [
      'rounded-sm px-2.5 py-1.5 font-display text-[13px] tracking-tight transition-colors duration-150',
      active ? 'text-mint' : 'text-ash hover:text-warmgrey',
    ].join(' ');

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-obsidian">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8">
        <a
          href="#/"
          className="flex shrink-0 items-center gap-2.5 text-warmgrey transition-colors hover:text-mint"
        >
          <Mark className="h-6 w-6" />
          <span className="font-display text-[15px] font-semibold tracking-[0.22em]">
            SYNAPSE
          </span>
        </a>

        <nav aria-label="Sections" className="hidden items-center gap-0.5 lg:flex">
          {NAV_SECTIONS.map((id) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={activeSection === id ? 'location' : undefined}
              className={linkCls(activeSection === id)}
            >
              {SITE_SECTION_LABELS[id]}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <LinkButton
            href="#/dashboard"
            variant="primary"
            size="sm"
            trailing={<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Launch Dashboard
          </LinkButton>

          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls="site-mobile-nav"
            aria-label={open ? 'Close navigation' : 'Open navigation'}
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-sm border border-hairline text-ash transition-colors hover:border-hairline-strong hover:text-warmgrey lg:hidden"
          >
            {open ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {open && (
        <nav
          id="site-mobile-nav"
          aria-label="Sections"
          className="border-t border-hairline bg-obsidian px-5 pb-4 pt-2 lg:hidden"
        >
          {NAV_SECTIONS.map((id) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={activeSection === id ? 'location' : undefined}
              onClick={() => setOpen(false)}
              className={`block border-b border-hairline/70 py-3 font-display text-[15px] tracking-tight transition-colors ${
                activeSection === id ? 'text-mint' : 'text-warmgrey'
              }`}
            >
              {SITE_SECTION_LABELS[id]}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}
