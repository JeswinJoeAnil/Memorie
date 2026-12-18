import React from 'react';
import '@fontsource/bodoni-moda/latin-600.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import '@fontsource/parisienne/latin-400.css';
import '@fontsource/orbitron/latin-700.css';
import '@fontsource/rajdhani/latin-700.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/pixelify-sans/latin-700.css';
import '@fontsource/bebas-neue/latin-400.css';
import '@fontsource/danfo/latin-400.css';
import '@fontsource/pacifico/latin-400.css';
import '@fontsource/permanent-marker/latin-400.css';
import '@fontsource/caveat/latin-700.css';
import '@fontsource/rubik-mono-one/latin-400.css';
import '@fontsource/bungee/latin-400.css';
import '@fontsource/modak/latin-400.css';
import '@fontsource/creepster/latin-400.css';
import '@fontsource/great-vibes/latin-400.css';
import '@fontsource/rubik-glitch/latin-400.css';
import './captions.css';

const fonts = {
  'Bodoni Moda': 600, 'Parisienne': 400, 'Cormorant Garamond': 600,
  'Modak': 400, 'Pacifico': 400, 'Orbitron': 700,
  'Pixelify Sans': 700, 'Danfo': 400, 'Permanent Marker': 400,
  'Bungee': 400, 'Great Vibes': 400, 'Rubik Glitch': 400,
  'Caveat': 700, 'Creepster': 400, 'Bebas Neue': 400,
  'Cinzel': 600, 'Rajdhani': 700, 'Rubik Mono One': 400,
};

const luxury = [
  { design: 'Noir', font: 'Cinzel', color: '#f6d694', bgColor: '#1b171a', showBg: true },
  { design: 'Muse', font: 'Parisienne', color: '#fff8eb', bgColor: '#482b42', showBg: false },
  { design: 'Pearl', font: 'Bodoni Moda', color: '#533c33', bgColor: '#fff7e9', showBg: true },
  { design: 'Velvet', font: 'Cormorant Garamond', color: '#ffe5ca', bgColor: '#66172f', showBg: true },
  { design: 'Vogue', font: 'Bodoni Moda', color: '#fffaf1', bgColor: '#191827', showBg: false },
  { design: 'Jade', font: 'Cinzel', color: '#f7e6bb', bgColor: '#103e36', showBg: true },
];

export const defaultDesign = luxury[0];

const playful = [
  { design: 'Pop', font: 'Modak', color: '#f33482', bgColor: '#ffffff', showBg: false },
  { design: 'Neon', font: 'Pacifico', color: '#fff5fa', bgColor: '#301231', showBg: true },
  { design: 'Arcade', font: 'Pixelify Sans', color: '#eaff43', bgColor: '#211948', showBg: true },
  { design: 'Tape', font: 'Permanent Marker', color: '#271829', bgColor: '#ffe3a6', showBg: true },
  { design: 'Echo', font: 'Bungee', color: '#fff3cc', bgColor: '#be224b', showBg: false },
  { design: 'Stamp', font: 'Bebas Neue', color: '#ad2138', bgColor: '#fff6e8', showBg: true },
];

function typeface(font) {
  return {
    fontFamily: font, fontWeight: fonts[font] || 900,
    fontStyle: font === 'Cormorant Garamond' ? 'italic' : 'normal',
  };
}

// The same lettering is used for the picker, draggable artwork and export.
export function Caption({ deco }) {
  return (
    <span className="caption-art" data-design={deco.design || 'Classic'} data-backed={deco.showBg !== false} style={{
      ...typeface(deco.font), color: deco.color,
      backgroundColor: deco.showBg === false ? 'transparent' : deco.bgColor,
    }}>
      {deco.content || '\u00a0'}
    </span>
  );
}

export function CaptionControls({ deco, update }) {
  return (
    <div className="caption-controls">
      <div className="caption-entry">
        <label>Caption<input autoFocus={!deco.content} value={deco.content} onChange={e => update({ content: e.target.value })}
          placeholder="Lovely day..." onFocus={e => e.target.select()} /></label>
        <label>Ink<input type="color" value={deco.color} onChange={e => update({ color: e.target.value })} /></label>
      </div>
      <div className="caption-sample">
        <Caption deco={deco.content.trim() ? deco : { ...deco, content: 'After Hours' }} />
      </div>
      {[['Luxury', luxury], ['Playful', playful]].map(([name, collection]) => (
        <fieldset key={name} className="caption-collection">
          <legend>{name}</legend>
          {collection.map(item => (
            <button key={item.design} type="button" data-look={item.design} aria-pressed={deco.design === item.design}
              onClick={() => update(item)}>
              <Caption deco={{ ...item, content: item.design }} />
            </button>
          ))}
        </fieldset>
      ))}
      <fieldset>
        <legend>Font</legend>
        {Object.keys(fonts).map(font => (
          <button key={font} type="button" aria-pressed={deco.font === font}
            onClick={() => update({ font })} style={typeface(font)}>
            {font}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
