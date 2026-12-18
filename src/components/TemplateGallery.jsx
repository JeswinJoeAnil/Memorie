import React, { memo, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Dices, Undo2 } from 'lucide-react';
import { useNearViewport } from '../hooks/useNearViewport.js';
import { GradedPhoto } from './GradedPhoto.jsx';
import { TemplateSlot } from './TemplateSlot.jsx';
import { templatesFor } from '../utils/templates.js';

// Full-resolution artwork stays in PhotoResult and the export path.
const previews = import.meta.glob('../../assets/templates/**/*.png', {
  eager: true, import: 'default', query: '?thumbnail',
});

const Print = memo(function Print({ item, photos, filter }) {
  const custom = item.type === 'custom';
  const [ready, setReady] = useState(!custom);
  const columns = item.id === 'magazine' ? 2 : 1;
  const rows = Math.ceil(photos.length / columns);
  // Classic frames stack 4:3 photos with a small header and footer.
  const ratio = custom ? item.aspectRatio : columns / (.22 + .75 * rows);
  const thumbnail = previews['../../assets/' + item.imagePath] || item.image;

  return (
    <div className="gallery-stage" aria-hidden="true">
      <div className={custom ? 'gallery-print' : 'gallery-print gallery-classic frame-' + item.id}
        data-ready={ready} style={{ '--ratio': ratio, '--columns': columns }}>
        {custom ? <>
          {item.photoSlots.map((slot, index) => (
            <TemplateSlot key={index} slot={slot}>
              {photos[index] && <GradedPhoto filter={filter} src={photos[index]} alt="" />}
            </TemplateSlot>
          ))}
          <img src={thumbnail} className="custom-template-thumb" alt="" decoding="async" onLoad={() => setReady(true)}
            onError={e => {
              if (e.currentTarget.getAttribute('src') !== item.image) e.currentTarget.src = item.image;
            }} />
        </> : photos.map((photo, i) => (
          <GradedPhoto filter={filter} key={i} src={photo} alt="" />
        ))}
      </div>
    </div>
  );
});

export function SurpriseButton({ onClick, frame }) {
  return (
    <button className="gallery-surprise" type="button" onClick={() => onClick()}>
      <Dices key={frame.id} size={20} aria-hidden="true" /> Surprise me
    </button>
  );
}

export const TemplateGallery = memo(function TemplateGallery({
  mode, photos, frame, filter, onSelect, onShuffle, onUndo, inEditor = false,
}) {
  const [ref, near] = useNearViewport(inEditor);
  const collections = useMemo(() => templatesFor(mode), [mode]);
  const [group, setGroup] = useState(() => collections.Featured.includes(frame) ? 'Featured' : 'All');
  const items = collections[group];

  useEffect(() => {
    // The separate editor wand may have selected a design outside this collection.
    setGroup(current => collections[current].includes(frame) ? current : 'All');
  }, [collections, frame]);

  function showSelection() {
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    requestAnimationFrame(() => {
      const card = ref.current?.querySelector('.template-card[aria-pressed="true"]');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      if (rect.bottom > window.innerHeight - 84 || rect.top < 100) {
        card.scrollIntoView({ block: 'center' });
      }
    });
  }

  return (
    <section id="templates" ref={ref} className="template-section gallery" aria-label="Template gallery">
      <div className="gallery-heading">
        <h2>Pick your vibe<span aria-hidden="true">✦</span></h2>
        <SurpriseButton frame={frame} onClick={() => { onShuffle(items); showSelection(); }} />
      </div>
      <div className="gallery-filters" role="group" aria-label="Filter templates">
        {Object.keys(collections).map(name => collections[name].length > 0 && (
          <button type="button" key={name} aria-pressed={group === name} onClick={() => setGroup(name)}>
            {name}
          </button>
        ))}
      </div>
      <div className="gallery-grid" role="group" aria-label="Template choices">
        {items.map((item, i) => (
          <button type="button" key={item.id} style={{ '--delay': Math.min(i, 5) * 28 + 'ms' }}
            className={item.type === 'custom' ? 'template-card template-card-custom' : 'template-card'}
            data-template={item.id} aria-label={'Use ' + item.name + ' template'}
            aria-pressed={frame === item} onClick={() => onSelect(item)}>
            <div className="gallery-tile">
              {near && <Print item={item} photos={photos} filter={filter} />}
              {frame === item && <span className="gallery-check"><Check size={16} strokeWidth={3} /></span>}
            </div>
            <span className="gallery-name">{item.name}</span>
          </button>
        ))}
      </div>
      <div className="gallery-side">
        {near && <Print key={frame.id} item={frame} photos={photos} filter={filter} />}
        <div className="gallery-selection" aria-live="polite">
          <span>{frame.name}</span>
          {onUndo && (
            <button type="button" onClick={() => { onUndo(); showSelection(); }} aria-label="Undo surprise">
              <Undo2 size={15} /> Undo
            </button>
          )}
        </div>
        <a className="gallery-next" href={inEditor ? '#strip-preview' : '#booth'}>
          {inEditor ? 'Continue editing' : 'Back to booth'} <ArrowRight size={19} />
        </a>
      </div>
    </section>
  );
});
