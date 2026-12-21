import { useEffect, useState } from 'react';

/** How many of `total` list items to draw: `first` (what fills the screen) when
 *  the page is built, then `step` more on each following frame until all are
 *  drawn — so opening a long page costs only the first screenful. */
export function useProgressive(total: number, first: number, step = first) {
  const [n, setN] = useState(first);
  useEffect(() => {
    if (n >= total) return;
    const id = requestAnimationFrame(() => setN((x) => x + step));
    return () => cancelAnimationFrame(id);
  }, [n, total, step]);
  return Math.min(n, total);
}
