import { GradedPhoto } from './GradedPhoto.jsx';
import { useNearViewport } from '../hooks/useNearViewport.js';
import React, { memo, useId, useState } from 'react';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import { filters } from '../constants/assets.js';
import { Slider } from './Slider.jsx';

function CameraEditorComponent({
  activeFilter, setActiveFilter, grain, setGrain, lightLeak, setLightLeak,
  vignette, setVignette, editorTab, setEditorTab,
}) {
  const [ref, near] = useNearViewport();
  const [expanded, setExpanded] = useState(true);
  const panelId = useId();

  return (
    <section ref={ref} className="booth-card camera-editor-card" aria-label="Live effects">
      <div className="effects-header">
        <button type="button" className="effects-toggle" aria-expanded={expanded}
          aria-controls={panelId} onClick={() => setExpanded(open => !open)}>
          <Sparkles size={16} />
          Live Effects
          <ChevronDown size={16} />
        </button>
        {expanded ? (
          <div className="effects-switch" role="group" aria-label="Live effect controls">
            <button type="button" aria-pressed={editorTab === 'filters'} onClick={() => setEditorTab('filters')}>Filters</button>
            <button type="button" aria-pressed={editorTab === 'adjust'} onClick={() => setEditorTab('adjust')}>Adjust</button>
          </div>
        ) : <span className="effects-current">{activeFilter.name}</span>}
      </div>
      <div id={panelId} className="effects-drawer" inert={!expanded}>
        <div>
          {editorTab === 'filters' ? (
            <div className="filter-grid" role="group" aria-label="Filters">
              {filters.map(f => (
                <button key={f.id} type="button" onClick={() => setActiveFilter(f)} aria-pressed={activeFilter.id === f.id}>
                  {near && <GradedPhoto src={f.preview} filter={f} previewSize={240} alt="" />}
                  <span>{f.name}</span>
                  {activeFilter.id === f.id && <Check size={15} strokeWidth={3} />}
                </button>
              ))}
            </div>
          ) : (
            <div className="slider-list">
              <Slider label="Grain" value={grain} setValue={setGrain} />
              <Slider label="Light Leak" value={lightLeak} setValue={setLightLeak} />
              <Slider label="Vignette" value={vignette} setValue={setVignette} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export const CameraEditor = memo(CameraEditorComponent);
