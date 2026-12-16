import { useNearViewport } from '../hooks/useNearViewport.js';
import { TemplateSlot } from './TemplateSlot.jsx';
import { GradedPhoto } from './GradedPhoto.jsx';
import React, { memo, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { frames, customTemplates, assetPhotos, asset } from '../constants/assets.js';

// Only the picker uses the smaller versions. The strip always uses the original.
const previews = import.meta.glob('../../assets/templates/*.png', {
  eager: true, import: 'default', query: '?thumbnail',
});

const MiniTemplate = memo(function MiniTemplateComponent({ frame, photos, filter, accent }) {
  return (
    <div className={`mini-template frame-${frame.id}`} style={{ '--accent': accent }}>
      {photos.slice(0, frame.id === 'magazine' ? 3 : 4).map((photo, index) => (
        <GradedPhoto filter={filter} key={index} src={photo} alt="" aria-hidden="true" />
      ))}
      <span>{frame.name}</span>
    </div>
  );
});

const CustomMiniTemplate = memo(function CustomMiniTemplateComponent({ template, photos, filter, accent }) {
  const original = template.image || asset(template.imagePath);
  const imgSrc = previews['../../assets/' + template.imagePath] || original;
  const slots = template.photoSlots || [];

  return (
    <div className="mini-template mini-template-custom" style={{ '--accent': accent }}>
      <div
        className="custom-mini-strip-frame"
        style={{ '--template-ratio': template.aspectRatio }}
      >
        {/* Photo slots behind the PNG overlay */}
        {slots.map((slot, index) => {
          const photo = photos?.[index] || assetPhotos[index % assetPhotos.length];
          return (
            <TemplateSlot key={index} slot={slot}>
              {photo && (
                <GradedPhoto filter={filter}
                  src={photo}
                  alt=""
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
              )}
            </TemplateSlot>
          );
        })}

        {/* Real PNG template overlay on top */}
        <img
          src={imgSrc}
          onError={e => {
            if (e.currentTarget.getAttribute('src') !== original) e.currentTarget.src = original;
          }}
          alt={`${template.name} template preview`}
          className="custom-template-thumb"
          loading="lazy"
          decoding="async"
        />
      </div>


    </div>
  );
});

function TemplateRailComponent({ frame, setFrame, photos, filter, accent, compact = false, mode, inEditor = false }) {
  // The editor opens on the picker. Avoid a second mount and layout during
  // the first template change, while preserving deferred landing-page work.
  const [ref, near] = useNearViewport(inEditor && !navigator.connection?.saveData);
  const filteredCustom = useMemo(() => {
    if (!mode) return customTemplates;
    return customTemplates.filter(t => t.slots === mode);
  }, [mode]);

  return (
    <section ref={ref} id="templates" className={`template-section ${compact ? 'template-section-compact' : ''}`}>
      {!compact && (
        <div className="section-heading">
          <div className="section-title"><Sparkles size={18} /><span>Choose Your Vibe</span></div>
        </div>
      )}
      <div className="template-rail" aria-label="Template choices">
        {frames.map((item, index) => (
          <motion.button
            key={item.id}
            type="button"
            className={`template-card ${frame.id === item.id ? 'active' : ''}`}
            onClick={() => setFrame(item)}
            aria-pressed={frame.id === item.id}
            aria-label={`Use ${item.name} template`}
            whileHover={{ y: -8, rotate: index % 2 ? 1.4 : -1.4 }}
            whileTap={{ scale: 0.98 }}
          >
            {near ? <MiniTemplate frame={item} photos={photos} filter={filter} accent={accent} /> : <div className="mini-template" />}
            <span>{item.name}</span>
          </motion.button>
        ))}

        {filteredCustom.length > 0 ? (
          <>
            <div className="template-rail-divider" aria-hidden="true" />
            {filteredCustom.map((template, index) => (
              <motion.button
                key={template.id}
                type="button"
                className={`template-card template-card-custom ${frame.id === template.id ? 'active' : ''}`}
                onClick={() => setFrame(template)}
                aria-pressed={frame.id === template.id}
                aria-label={`Use ${template.name} custom template`}
                whileHover={{ y: -8, rotate: index % 2 ? 1.4 : -1.4 }}
                whileTap={{ scale: 0.98 }}
              >
                {near ? <CustomMiniTemplate template={template} photos={photos} filter={filter} accent={accent} /> : <div className="mini-template mini-template-custom" />}

              </motion.button>
            ))}
          </>
        ) : (
          mode && <p role="note" style={{ fontSize: 12, color: '#655d56', padding: '8px 4px' }}>No custom templates for {mode}-photo strips — switch strip length to see more options.</p>
        )}
      </div>
    </section>
  );
}

export const TemplateRail = memo(TemplateRailComponent);
