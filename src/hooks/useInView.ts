import { useEffect, useRef, useState, type RefObject } from 'react';

interface UseInViewOptions {
  /** Margin around the viewport root. */
  rootMargin?: string;
  threshold?: number;
  /** Stop observing after the first intersection (default). */
  once?: boolean;
  /** Disable observation entirely — renders as always in view. */
  enabled?: boolean;
}

/**
 * Observes an element's visibility.
 *
 * When `IntersectionObserver` is unavailable (older browsers, jsdom) the hook
 * reports `true` so entrance-gated content is never stuck invisible.
 */
export function useInView<T extends HTMLElement>(
  options: UseInViewOptions = {},
): [RefObject<T | null>, boolean] {
  const {
    rootMargin = '0px 0px -8% 0px',
    threshold = 0.12,
    once = true,
    enabled = true,
  } = options;

  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!enabled) {
      setInView(true);
      return;
    }
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setInView(false);
          }
        }
      },
      { rootMargin, threshold },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin, threshold, once, enabled]);

  return [ref, inView];
}
