import { useEffect, useState } from 'react';

/**
 * Live CSS media query match. Re-renders on resize and orientation change,
 * so layout decisions made in JS stay in sync with the stylesheet.
 */
export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia(query).matches
  ));

  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, [query]);

  return matches;
}
