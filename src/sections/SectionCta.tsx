import { memo } from 'react';
import { ArrowRight } from 'lucide-react';
import { LinkButton } from '@/components/ui/Button';

interface SectionCtaProps {
  /** Anchor id so the masthead's scroll spy can resolve this section. */
  id: string;
}

/**
 * Section 08 — Final CTA.
 *
 * Deliberately the quietest surface on the page: after six instrument-heavy
 * sections the close is a single statement, one paragraph and one action. No
 * gradient, no glow, no second competing button.
 */
export const SectionCta = memo(function SectionCta({ id }: SectionCtaProps) {
  return (
    <section id={id} className="scroll-mt-24 bg-obsidian">
      <div className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 sm:py-24 lg:py-28">
        <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-7">
            <div className="flex items-center gap-4">
              <span className="label-mono text-mint-dim">08</span>
              <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
              <span className="label-mono">Get Started</span>
            </div>

            <h2 className="display mt-7 max-w-[15ch] text-h1 text-warmgrey">
              Connectivity can fail. Your work shouldn’t.
            </h2>
          </div>

          <div className="lg:col-span-5 lg:self-end">
            <p className="max-w-[44ch] text-[15px] leading-[1.75] text-ash">
              SYNAPSE works in the seconds before a link fails — forecasting the
              window, budgeting it, and moving unfinished work somewhere the
              network cannot reach. Nothing leaves your device without an
              acknowledgement, and nothing is lost because a connection dropped.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <LinkButton
                href="#/dashboard"
                variant="primary"
                size="lg"
                trailing={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Launch Dashboard
              </LinkButton>
              <LinkButton href="#architecture" variant="secondary" size="lg">
                Read the architecture
              </LinkButton>
            </div>

            <p className="mt-6 font-mono-num text-[11px] uppercase tracking-[0.16em] text-ash-deep">
              Predict. Protect. Recover.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
});
