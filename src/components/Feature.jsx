import React, { useEffect, useState } from 'react';

// Load failures stay inside this feature so reconnecting doesn't cost a roll.
export function Feature({ load, label, onCancel, children }) {
  const [attempt, retry] = useState(0);
  const [feature, setFeature] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => { if (active) setFailed(true); }, 20000);
    load().then(module => {
      if (active) setFeature(module);
    }, () => {
      if (active) setFailed(true);
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); };
  }, [load, attempt]);
  if (feature) return children(feature);
  return (
    <div className="feature-loading" role="status">
      {failed ? (
        <>
          <span>Couldn’t load {label}. Check your connection and retry.</span>
          <button type="button" className="pill-button" onClick={() => { setFailed(false); retry(n => n + 1); }}>Retry</button>
        </>
      ) : <span>Loading {label}…</span>}
      <button type="button" className="pill-button" onClick={onCancel}>Back</button>
    </div>
  );
}
