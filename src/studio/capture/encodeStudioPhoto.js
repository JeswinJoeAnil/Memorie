// Keep the group shot binary. Only a user-selected shared backdrop needs
// a string representation for the existing reliable data channel protocol.
export async function encodeStudioPhoto(canvas, quality = 0.94) {
  if (!canvas.width || !canvas.height) throw new Error('Empty photo');
  if (!canvas.toBlob) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (!url.startsWith('data:image/jpeg')) throw new Error('Photo encoding unavailable');
    return (await fetch(url)).blob();
  }
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Photo encoding failed'));
    const timer = setTimeout(fail, 15000);
    try {
      canvas.toBlob(blob => {
        clearTimeout(timer);
        if (!blob?.size || blob.type !== 'image/jpeg') return fail();
        resolve(blob);
      }, 'image/jpeg', quality);
    } catch (error) { clearTimeout(timer); reject(error); }
  });
}

export async function encodeStudioBackground(canvas, quality) {
  const blob = await encodeStudioPhoto(canvas, quality);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reader.onabort = () => reject(new Error('Background encoding failed'));
    reader.readAsDataURL(blob);
  });
}
