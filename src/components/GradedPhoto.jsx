import React, { useEffect, useState } from 'react';
import { photoDimensions } from '../constants/assets.js';
import { gradePhoto, hasGrade } from '../utils/gradePhoto.js';

// Components sharing a photo and filter also share its pending render and bitmap.
const filters = new WeakMap();
function acquirePreview(src, filter, size) {
  if (!filters.has(filter)) filters.set(filter, new Map());
  const photos = filters.get(filter);
  const key = size === 640 ? src : `${size}:${src}`;
  let entry = photos.get(key);
  if (!entry) {
    const controller = new AbortController();
    const promise = gradePhoto(src, filter, size, controller.signal)
      .then(async canvas => {
        try {
          const blob = await new Promise(resolve => canvas.toBlob(resolve));
          if (!blob) throw new Error('Could not encode preview');
          return URL.createObjectURL(blob);
        } finally {
          canvas.width = 0;
        }
      });
    entry = { promise, controller, users: 0 };
    photos.set(key, entry);
  }
  entry.users++;
  return {
    promise: entry.promise,
    release() {
      if (--entry.users === 0) {
        entry.controller.abort();
        photos.delete(key);
        entry.promise.then(url => URL.revokeObjectURL(url)).catch(() => {});
      }
    },
  };
}

export function GradedPhoto({ src, filter, index, as: Element = 'img', previewSize = 640, ...props }) {
  const [preview, setPreview] = useState(null);
  const graded = hasGrade(filter);
  useEffect(() => {
    if (!graded) {
      setPreview(null);
      return;
    }
    let live = true;
    const entry = acquirePreview(src, filter, previewSize);
    entry.promise.then(url => {
      if (live) setPreview({ src, filter, url, size: previewSize });
    }).catch(err => { if (live) console.error('Photo preview failed', err); });
    return () => {
      live = false;
      entry.release();
    };
  }, [src, filter, graded, previewSize]);
  const current = graded && preview?.src === src && preview.filter === filter && preview.size === previewSize;
  const dimensions = photoDimensions.get(src);
  return <Element width={dimensions?.width} height={dimensions?.height}
    srcSet={current ? undefined : dimensions?.srcSet} sizes={dimensions ? '320px' : undefined}
    {...props} data-photo-index={index} src={current ? preview.url : src} />;
}
