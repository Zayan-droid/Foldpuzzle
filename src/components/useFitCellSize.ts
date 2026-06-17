import { useLayoutEffect, useRef, useState } from 'react';

interface FitOptions {
  /** Upper bound for a single cell (keeps boards from getting huge on desktop). */
  maxCell?: number;
  /** Total px reserved around the board for the fold buttons (both sides / top+bottom). */
  gutter?: number;
  /** Lower bound so huge boards (32×32) stay visible even on tiny phones. */
  minCell?: number;
}

/**
 * Size a square `n`×`n` board to the space its container actually has, so the
 * board + the fold buttons that sit just outside it always fit — on a phone, in
 * landscape, or on a desktop. Returns a ref to attach to the playfield container
 * and the computed per-cell pixel size.
 *
 * It measures the container (not the window) via a ResizeObserver, so it adapts
 * to whatever the flex layout hands the playfield after the header/stats/tray.
 */
export function useFitCellSize(n: number, opts: FitOptions = {}) {
  const { maxCell = 40, gutter = 104, minCell = 6 } = opts;
  const ref = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(maxCell);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const fit = Math.min(maxCell, Math.floor((w - gutter) / n), Math.floor((h - gutter) / n));
      setCell(Math.max(minCell, fit));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [n, maxCell, gutter, minCell]);

  return { ref, cell };
}
