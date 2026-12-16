// The worker does not depend on the page's idle periods. The bitmap contains
// already composed pixels, including the booth's mirror transform.
self.onmessage = async ({ data: { bitmap, type, quality } }) => {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('bitmaprenderer');
    if (!ctx) throw new Error('Bitmap renderer unavailable');
    ctx.transferFromImageBitmap(bitmap);
    const blob = await canvas.convertToBlob({ type, quality });
    self.postMessage(blob);
  } catch {
    self.postMessage(null);
  } finally {
    bitmap.close();
  }
};
