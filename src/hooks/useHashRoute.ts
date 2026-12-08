import { useCallback, useEffect, useState } from 'react';
import { SITE_SECTIONS } from '@/types/synapse';

/**
 * Hash-based routing.
 *
 * Hash routing is deliberate: the path never reaches the network, so deep links
 * survive a service-worker-served offline reload and need no server or
 * `vercel.json` rewrite changes.
 *
 * Two kinds of hash exist in this app and they must not be confused:
 *   `#/dashboard` — a route, changes the mounted view
 *   `#problem`    — an in-page anchor, must never unmount the current view
 * Anchors that name a site section are the exception: arriving at one from a
 * dashboard route means the user pressed Back out of the dashboard, so the site
 * is restored and the browser completes the scroll.
 */
export type AppRoute = 'site' | 'dashboard' | 'fieldkit' | 'benchmark';

export const ROUTES: Record<AppRoute, string> = {
  site: '#/',
  dashboard: '#/dashboard',
  fieldkit: '#/fieldkit',
  benchmark: '#/benchmark',
};

const PATH_TO_ROUTE: Record<string, AppRoute> = {
  '/': 'site',
  '/dashboard': 'dashboard',
  '/fieldkit': 'fieldkit',
  '/benchmark': 'benchmark',
};

const SECTION_ANCHORS: ReadonlySet<string> = new Set<string>(SITE_SECTIONS);

/** Returns the route for a `#/...` hash, or null for an in-page anchor. */
export function parseRoute(hash: string): AppRoute | null {
  if (!hash.startsWith('#/')) return null;
  return PATH_TO_ROUTE[hash.slice(1)] ?? null;
}

function readHash(): string {
  if (typeof window === 'undefined') return '#/';
  return window.location.hash || '#/';
}

export interface HashRoute {
  /** Resolved route. Unknown `#/...` values fall back to the site. */
  route: AppRoute;
  /** Raw hash, including in-page anchors. */
  hash: string;
  /** True when the hash is an in-page anchor rather than a route. */
  isAnchor: boolean;
  /** Push a new route onto the history stack so Back/Forward keep working. */
  navigate: (route: AppRoute) => void;
}

export function useHashRoute(): HashRoute {
  const [hash, setHash] = useState<string>(readHash);
  const [route, setRoute] = useState<AppRoute>(
    () => parseRoute(readHash()) ?? 'site',
  );

  useEffect(() => {
    const sync = () => {
      const next = readHash();
      setHash(next);

      const parsed = parseRoute(next);
      if (parsed) {
        setRoute((prev) => (prev === parsed ? prev : parsed));
        return;
      }

      const anchorId = next.replace(/^#/, '');
      if (SECTION_ANCHORS.has(anchorId)) {
        setRoute((prev) => (prev === 'site' ? prev : 'site'));
      }
    };

    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    if (typeof window === 'undefined') return;
    const target = ROUTES[next];
    if (window.location.hash === target) return;
    window.location.hash = target;
  }, []);

  const isAnchor = hash.startsWith('#') && !hash.startsWith('#/');

  return { route, hash, isAnchor, navigate };
}
