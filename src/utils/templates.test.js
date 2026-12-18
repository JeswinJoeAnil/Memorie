import { describe, expect, it } from 'vitest';
import { customTemplates, frames } from '../constants/assets.js';
import { surpriseTemplate, templatesFor } from './templates.js';

describe.each([1, 2, 3, 4, 6])('%i-photo gallery', mode => {
  const groups = templatesFor(mode);

  it('features artwork first and keeps every compatible template accessible', () => {
    expect(groups.Featured).toHaveLength(6);
    expect(groups.Featured[0].type).toBe('custom');
    expect(groups.All).toHaveLength(new Set(groups.All).size);
    expect(new Set(groups.All)).toEqual(new Set([
      ...frames, ...customTemplates.filter(item => item.slots === mode),
    ]));
    expect(groups.All).toEqual(expect.arrayContaining(groups.Featured));
  });

  it('shuffles within a collection and falls back when the only option is selected', () => {
    for (const items of Object.values(groups)) {
      const [current, previous] = items;
      const next = surpriseTemplate(mode, current, previous, items);
      expect(items.length > 1 ? items : groups.All).toContain(next);
      expect(next).not.toBe(current);
      if (items.length > 2) expect(next).not.toBe(previous);
    }
  });
});
