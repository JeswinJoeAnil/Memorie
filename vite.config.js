import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { basename, join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

// Keep transparency and avoid full-size PNG decodes for 150px picker cards.
function previewAssets() {
  return {
    name: 'preview-assets',
    enforce: 'pre',
    apply: 'build',
    async load(id) {
      const photo = id.endsWith('.webp?booth-preview');
      if (!photo && !id.endsWith('.png?thumbnail')) return;
      const file = id.split('?')[0];
      const source = await sharp(file)
        .resize({ width: photo ? 720 : 450, height: 930, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90, alphaQuality: 100 }).toBuffer();
      const ref = this.emitFile({ type: 'asset', name: basename(file, photo ? '.webp' : '.png') + (photo ? '-preview.webp' : '-thumb.webp'), source });
      return 'export default import.meta.ROLLUP_FILE_URL_' + ref + ';';
    },
  };
}

export default defineConfig({
  plugins: [react(), previewAssets(), {
    name: 'pages-metadata',
    async writeBundle({ dir }) {
      const base = process.env.PAGES_BASE;
      if (!base || base === '/Memorie/' || !dir) return;
      for (const name of ['robots.txt', 'sitemap.xml']) {
        const path = join(dir, name);
        const content = await readFile(path, 'utf8');
        await writeFile(path, content.replaceAll('/Memorie/', base));
      }
    },
  }],
  base: process.env.PAGES_BASE || '/Memorie/',
  build: {
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'framer-motion'],
        },
      },
    },
  },
});
