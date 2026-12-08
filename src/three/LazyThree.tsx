import { Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { useInView } from '@/hooks/useInView';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { useWebGLSupport } from '@/three/useWebGLSupport';
import type { GraphSceneProps } from '@/three/GraphScene';

/** The shape every scene module must expose to be lazily mountable. */
export type SceneModule = { GraphScene: ComponentType<GraphSceneProps> };
export type SceneLoader = () => Promise<SceneModule>;

interface LazyThreeProps {
  /**
   * Gate C — the viewport gate. Pass `false` below the breakpoint where the
   * 3D scene is not worth its cost (phones). Reduced motion and WebGL support
   * are evaluated internally, in that order, before this is consulted.
   */
  enabled: boolean;
  /** Always rendered underneath; becomes the permanent state if 3D never mounts. */
  fallback: ReactNode;
  /** Dynamic import of the scene chunk. Must be a stable reference. */
  load: SceneLoader;
  /** Props forwarded to the scene once it is ready. */
  sceneProps: GraphSceneProps;
  /** Accessible description of the visual. */
  label: string;
  className?: string;
}

/** Fallback for browsers without `requestIdleCallback` (Safari < 16.4). */
function whenIdle(callback: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof w.requestIdleCallback === 'function') {
    const handle = w.requestIdleCallback(callback, { timeout: 2500 });
    return () => w.cancelIdleCallback?.(handle);
  }
  const timer = window.setTimeout(callback, 1200);
  return () => window.clearTimeout(timer);
}

/**
 * The 3D loading pipeline, in the order the gates are meant to be consulted:
 *
 *   A. `prefers-reduced-motion` → static SVG, never import the chunk.
 *   B. WebGL support            → static SVG, never import the chunk.
 *   C. viewport / breakpoint    → static SVG, never import the chunk.
 *   D. in view + idle           → dynamic import, then mount.
 *
 * Until the scene is ready the fallback stays mounted underneath, so the
 * landing page is never blocked, never blank, and never shifts layout. If the
 * import or the first render fails, the boundary swaps back to the fallback
 * rather than leaving a hole.
 */
export function LazyThree({
  enabled,
  fallback,
  load,
  sceneProps,
  label,
  className = '',
}: LazyThreeProps) {
  const reducedMotion = usePrefersReducedMotion(); // A
  const webglSupported = useWebGLSupport(); // B
  const viewportOk = enabled; // C

  const active = !reducedMotion && webglSupported && viewportOk;

  const [gateRef, inView] = useInView<HTMLDivElement>({
    rootMargin: '240px 0px',
    threshold: 0.01,
    once: true,
    enabled: active,
  });

  const [idlePassed, setIdlePassed] = useState(false); // D
  const [Scene, setScene] = useState<ComponentType<GraphSceneProps> | null>(null);
  const [failed, setFailed] = useState(false);

  // D — once visible, wait for a quiet moment before pulling the chunk in.
  useEffect(() => {
    if (!active || !inView || idlePassed) return;
    return whenIdle(() => setIdlePassed(true));
  }, [active, inView, idlePassed]);

  // Import only after every gate has opened. A rejected import degrades to
  // the fallback instead of an unhandled rejection.
  useEffect(() => {
    if (!idlePassed || Scene || failed) return;
    let cancelled = false;
    load()
      .then((mod) => {
        if (!cancelled) setScene(() => mod.GraphScene);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.warn('[SYNAPSE] 3D topology unavailable — keeping static diagram.', error);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [idlePassed, Scene, failed, load]);

  const showScene = active && Scene !== null && !failed;

  return (
    <div
      className={`relative isolate overflow-hidden ${className}`.trim()}
      role="img"
      aria-label={label}
    >
      {/* Static layer — the resting state, and the permanent one on failure. */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 transition-opacity duration-700 ease-out-soft ${
          showScene ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {fallback}
      </div>

      {/* Scene layer — fades in over the fallback so the swap is not a jump. */}
      {showScene && Scene ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-100 transition-opacity duration-700 ease-out-soft"
        >
          <ErrorBoundary fallback={fallback} resetKey="three-topology">
            <Suspense fallback={null}>
              <Scene {...sceneProps} />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : null}

      {/* Intersection target. Kept in the layout, zero-size, so the observer
          has something to watch without affecting composition. */}
      <div ref={gateRef} className="pointer-events-none absolute inset-0" />
    </div>
  );
}

/**
 * Stable module-level loader. Call sites import this rather than inlining an
 * arrow function, which would change identity on every render and re-trigger
 * the import effect.
 */
export const loadGraphScene: SceneLoader = () => import('@/three/GraphScene');
