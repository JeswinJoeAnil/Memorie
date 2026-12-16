import { quantize, applyPalette } from 'gifenc';

// GIF supports one transparent index. Reserve it only if the output needs it.
// Keep the 565 color quantizer for photographs instead of reducing to 4444.
export function indexFrame(data) {
  let transparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) {
      transparent = true;
      break;
    }
  }
  const palette = quantize(data, transparent ? 255 : 256);
  const index = applyPalette(data, palette);
  const transparentIndex = transparent ? palette.length : 0;
  if (transparent) {
    palette.push([0, 0, 0]);
    for (let i = 0; i < index.length; i++) if (data[i * 4 + 3] < 128) index[i] = transparentIndex;
  }
  return { index, palette, transparent, transparentIndex };
}
