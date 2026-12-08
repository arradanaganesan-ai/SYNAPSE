import { ArrowDown, ArrowRight } from 'lucide-react';
import { LinkButton } from '@/components/ui/Button';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { LazyThree, loadGraphScene } from '@/three/LazyThree';
import { NetworkTopologyFallback } from '@/sections/NetworkTopologyFallback';
import type { RiskLevel } from '@/types/synapse';

interface HeroProps {
  /** Real engine prediction state, forwarded from the app shell. */
  riskLevel: RiskLevel;
  /** Real link state. `false` halts the topology's traffic. */
  online: boolean;
}

/**
 * Hero — editorial masthead with the network topology as its visual.
 *
 * The composition is deliberately asymmetric: headline, deck and the two
 * actions hold the left six columns; the topology sits opposite them, framed
 * as a recessed instrument window; the technical specification runs beneath
 * both as a full-width rail so the drawing never competes with the copy.
 *
 * Every line in the spec block is a statement about what the system is, not a
 * claimed measurement. The topology reads live engine state but invents none.
 *
 * Below 768px the 3D scene is not mounted at all — the gate is a cost
 * decision as much as a capability one. Phones get the identical static
 * diagram instead, and `CameraRig` keeps touch scrolling honest above the
 * gate by only ever capturing mouse pointers.
 */
const SPECS: { term: string; detail: string }[] = [
  { term: 'Forecast', detail: 'EWMA + OLS trend-slope' },
  { term: 'Decisions', detail: 'Complete · Protect · Defer · Block' },
  { term: 'Persistence', detail: 'IndexedDB v2 · atomic checkpoints' },
  { term: 'Recovery', detail: 'FastAPI + SQLite · idempotency-keyed' },
  { term: 'Evaluation', detail: '3 modes · 5 seeded scenarios' },
];

type StatusTone = {
  label: string;
  dot: string;
  text: string;
};

function statusFor(riskLevel: RiskLevel, online: boolean): StatusTone {
  if (!online || riskLevel === 'offline') {
    return { label: 'Offline', dot: 'bg-clay', text: 'text-clay' };
  }
  if (riskLevel === 'critical') {
    return { label: 'Critical risk', dot: 'bg-clay', text: 'text-clay' };
  }
  if (riskLevel === 'elevated') {
    return { label: 'Elevated risk', dot: 'bg-ochre', text: 'text-ochre' };
  }
  return { label: 'Nominal', dot: 'bg-sage', text: 'text-sage' };
}

const TOPOLOGY_LABEL =
  'SYNAPSE network topology: a central engine linked to four regional hubs and ' +
  'twelve work nodes, with data flowing along the trunk connections.';

export function Hero({ riskLevel, online }: HeroProps) {
  // Gate C of the 3D pipeline — the viewport gate. Reduced motion and WebGL
  // support are checked inside LazyThree, in that order, before this is read.
  const desktopViewport = useMediaQuery('(min-width: 768px)');
  const status = statusFor(riskLevel, online);

  const fallback = <NetworkTopologyFallback riskLevel={riskLevel} online={online} />;

  return (
    <section id="hero" className="relative scroll-mt-24 border-b border-hairline">
      <div className="mx-auto max-w-[1440px] px-5 pb-16 pt-14 sm:px-8 sm:pt-20 lg:pb-24 lg:pt-28">
        <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
          {/* ---- Headline column ------------------------------------ */}
          <div className="lg:col-span-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="label-mono text-mint-dim">
                The User-Work Survival Engine
              </span>
              <SourceBadge source="engine" />
            </div>

            <h1 className="display mt-8 max-w-[15ch] text-hero text-warmgrey">
              Your work deserves to survive the network.
            </h1>

            <p className="mt-7 max-w-[48ch] text-lede leading-relaxed text-ash">
              SYNAPSE predicts network degradation and protects unfinished work before
              connectivity fails.
            </p>

            <div className="mt-10 flex flex-wrap items-center gap-3">
              <LinkButton
                href="#/dashboard"
                variant="primary"
                size="lg"
                trailing={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Launch Dashboard
              </LinkButton>
              <LinkButton
                href="#problem"
                variant="secondary"
                size="lg"
                trailing={<ArrowDown className="h-4 w-4" aria-hidden="true" />}
              >
                Explore SYNAPSE
              </LinkButton>
            </div>
          </div>

          {/* ---- Topology column ------------------------------------- */}
          <div className="lg:col-span-6">
            <div className="panel relative aspect-[4/3] overflow-hidden rounded-2xl sm:aspect-[16/10]">
              <LazyThree
                enabled={desktopViewport}
                fallback={fallback}
                load={loadGraphScene}
                sceneProps={{ riskLevel, online }}
                label={TOPOLOGY_LABEL}
                className="h-full w-full"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.dot}`}
                />
                <span
                  className={`font-mono text-[11px] font-medium uppercase tracking-[0.16em] ${status.text}`}
                >
                  Topology · {status.label}
                </span>
              </span>
              <SourceBadge source="engine" />
            </div>
          </div>
        </div>

        {/* ---- Specification rail ------------------------------------ */}
        <dl className="mt-14 grid grid-cols-2 border-t border-hairline sm:grid-cols-3 lg:grid-cols-5">
          {SPECS.map((spec) => (
            <div
              key={spec.term}
              className="border-b border-hairline py-4 pr-6"
            >
              <dt className="label-mono">{spec.term}</dt>
              <dd className="mt-2 font-mono text-[12px] leading-snug text-warmgrey">
                {spec.detail}
              </dd>
            </div>
          ))}
        </dl>

        <p className="mt-6 max-w-[68ch] text-[13px] leading-relaxed text-ash-dim">
          A deterministic statistical forecaster and an uncertainty-adjusted scheduler —
          transparent arithmetic you can inspect, not a trained model.
        </p>
      </div>

      {/* ---- Tagline rail ------------------------------------------- */}
      <div className="border-t border-hairline">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <span className="label-mono">Predict. Protect. Recover.</span>
          <span className="label-mono">
            React · TypeScript · IndexedDB v2 · FastAPI
          </span>
        </div>
      </div>
    </section>
  );
}
