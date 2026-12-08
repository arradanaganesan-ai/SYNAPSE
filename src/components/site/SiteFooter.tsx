import { SITE_SECTION_LABELS, type SiteSectionId } from '@/types/synapse';
import { Mark } from '@/components/site/Mark';
import { Rule } from '@/components/ui/Rule';

const PRODUCT_LINKS: { href: string; label: string }[] = [
  { href: '#/dashboard', label: 'Command Dashboard' },
  { href: '#/fieldkit', label: 'FieldKit App' },
  { href: '#/benchmark', label: 'Benchmark Lab' },
];

const SITE_LINKS: SiteSectionId[] = [
  'problem',
  'intelligence',
  'compiler',
  'architecture',
];

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-hairline bg-obsidian">
      <div className="mx-auto max-w-[1440px] px-5 py-14 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="flex items-center gap-2.5 text-warmgrey">
              <Mark className="h-6 w-6" />
              <span className="font-display text-[15px] font-semibold tracking-[0.22em]">
                SYNAPSE
              </span>
            </div>
            <p className="editorial mt-5 max-w-[26ch] text-[22px] leading-tight text-warmgrey">
              Predict. Protect. Recover.
            </p>
            <p className="mt-3 max-w-[38ch] text-[13px] leading-relaxed text-ash-dim">
              The User-Work Survival Engine — forecast the link, compile the window,
              protect the work, verify the recovery.
            </p>
          </div>

          <nav aria-label="Product" className="lg:col-span-3">
            <p className="label-mono">Product</p>
            <ul className="mt-4 space-y-2.5">
              {PRODUCT_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="text-[13px] text-ash transition-colors hover:text-mint"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label="Sections" className="lg:col-span-2">
            <p className="label-mono">Sections</p>
            <ul className="mt-4 space-y-2.5">
              {SITE_LINKS.map((id) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="text-[13px] text-ash transition-colors hover:text-mint"
                  >
                    {SITE_SECTION_LABELS[id]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="lg:col-span-2">
            <p className="label-mono">Provenance</p>
            <p className="mt-4 text-[12px] leading-relaxed text-ash-dim">
              Browser probes are live. Simulator, FieldKit and Benchmark Lab traces are
              deterministic simulations, not production RF measurements.
            </p>
          </div>
        </div>

        <Rule className="mt-12" />

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-ash-dim">
          <span>© {year} SYNAPSE</span>
          <span className="tracking-[0.14em] uppercase">Predict. Protect. Recover.</span>
        </div>
      </div>
    </footer>
  );
}
