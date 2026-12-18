import { customTemplates, frames } from '../constants/assets.js';

// Prioritize contrasting artwork before variations on the same layout.
const highlights = [
  'cherry-vinyl', 'out-of-orbit', 'feedback', 'memori-orchid',
  'prism', 'garden-band', 'flashback', 'peekaboo-poppies',
  'gingham-wave', 'memori-fetch', 'on-repeat',
].map(name => 'custom-' + name);

const retroIds = new Set([
  'memori-cabaret', 'memorie-plus', 'out-of-orbit', 'cherry-vinyl',
  'on-repeat', 'flashback', 'memori-press', 'memori-night-train',
].map(name => 'custom-' + name));

export function templatesFor(mode) {
  const custom = customTemplates.filter(item => item.slots === mode);
  const priority = item => {
    const index = highlights.indexOf(item.id);
    return index === -1 ? highlights.length : index;
  };
  custom.sort((a, b) => priority(a) - priority(b));
  const all = [...custom, ...frames];
  return {
    Featured: [...custom.slice(0, 5), ...frames].slice(0, 6),
    Retro: custom.filter(item => retroIds.has(item.id)),
    Playful: custom.filter(item => !retroIds.has(item.id)),
    Classic: frames,
    All: all,
  };
}

// Avoid bouncing straight back to the previous design when there is a third option.
export function surpriseTemplate(mode, current, previous, collection) {
  const choices = collection?.filter(item => item !== current);
  const pool = choices?.length ? choices : templatesFor(mode).All.filter(item => item !== current);
  const fresh = pool.length > 1 ? pool.filter(item => item !== previous) : pool;
  return fresh[Math.floor(Math.random() * fresh.length)];
}
