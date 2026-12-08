import { useState } from 'react';

/**
 * Probes for a usable WebGL context without keeping it alive.
 *
 * Runs once on mount. Any failure — no `WebGLRenderingContext`, a blocked or
 * software-disabled driver, a throw from `getContext` — resolves to `false`
 * and the caller shows the static SVG topology instead. Detection never
 * throws, because a hero section must not be able to crash the page.
 *
 * jsdom does not expose `WebGLRenderingContext`, so the short-circuit below
 * returns `false` before touching a `<canvas>`: tests render the fallback and
 * emit no "Not implemented" noise.
 */
export function detectWebGLSupport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.WebGLRenderingContext !== 'function') return false;

  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ??
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);

    if (!gl) return false;

    // Release the context immediately — we only needed to prove it exists.
    const lose = gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * Gate B of the 3D loading pipeline (after `usePrefersReducedMotion`, before
 * the viewport and idle gates). Static so the answer cannot flap mid-session.
 */
export function useWebGLSupport(): boolean {
  const [supported] = useState<boolean>(detectWebGLSupport);
  return supported;
}
