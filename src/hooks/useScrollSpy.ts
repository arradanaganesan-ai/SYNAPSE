import { useEffect, useState } from 'react';

interface ScrollSpyOptions {
  /** Viewport offset above which a section counts as reached. */
  offset?: number;
  enabled?: boolean;
}

/**
 * Returns the id of the section currently under the reading position.
 *
 * Uses a rAF-throttled scroll listener rather than IntersectionObserver so the
 * result is deterministic at the exact offset and identical in jsdom.
 */
export function useScrollSpy(
  ids: string[],
  options: ScrollSpyOptions = {},
): string | null {
  const { offset = 140, enabled = true } = options;
  // Join to a stable key: callers pass a fresh array literal every render.
  const idsKey = ids.join(',');
  const [activeId, setActiveId] = useState<string | null>(ids[0] ?? null);

  useEffect(() => {
    if (!enabled) return;
    const list = idsKey.split(',').filter(Boolean);
    if (list.length === 0) return;

    let frame = 0;

    const compute = () => {
      frame = 0;
      const probe = window.scrollY + offset;
      let current: string | null = list[0] ?? null;

      for (const id of list) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.offsetTop <= probe) current = id;
      }

      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 6;
      if (atBottom) current = list[list.length - 1] ?? current;

      setActiveId((prev) => (prev === current ? prev : current));
    };

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [idsKey, offset, enabled]);

  return activeId;
}
