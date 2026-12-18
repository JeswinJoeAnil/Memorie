import React, { memo } from 'react';

/* Floating stars removed: as fixed-position elements they drifted over
   section text (e.g. template names) wherever the user scrolled to. */
function AmbientLayersComponent() {
  return (
    <>
      <div className="grain-layer" />
      <div className="vhs-layer" />
      <div className="glow glow-a" />
      <div className="glow glow-b" />
    </>
  );
}

export const AmbientLayers = memo(AmbientLayersComponent);
