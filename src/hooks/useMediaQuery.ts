import { useEffect, useState } from 'react';

/**
 * Tracks a CSS media query from JS.
 *
 * Used to decide where a visual is *affordable* rather than merely possible —
 * the 3D topology only mounts above the tablet breakpoint, so phones get the
 * static SVG diagram and never pay for a WebGL context.
 *
 * SSR/jsdom safe: returns `defaultValue` when `matchMedia` is unavailable.
 */
export function useMediaQuery(query: string, defaultValue = false): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return defaultValue;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const handler = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);

  return matches;
}
