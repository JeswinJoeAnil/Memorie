import { startTransition, useEffect, useRef, useState } from 'react';

// Observe once. Keep controls mounted for keyboard navigation and deep links.
export function useNearViewport(visible = false) {
  const ref = useRef(null);
  const [near, setNear] = useState(() => visible || typeof IntersectionObserver !== 'function');
  useEffect(() => {
    if (near || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        startTransition(() => setNear(true));
      }
    }, { rootMargin: navigator.connection?.saveData ? '0px' : '240px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [near]);
  return [ref, near];
}
