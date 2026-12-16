// The roll owns each URL once, even when a boomerang and its still share it.
// Save jobs snapshot the Blob before a subsequent retake can revoke the URL.
const sources = new Map();

export function photoUrl(blob, id) {
  const url = URL.createObjectURL(blob);
  sources.set(url, { blob, id });
  return url;
}

export function photoSource(url) {
  return sources.get(url);
}

export function releasePhoto(url) {
  if (sources.delete(url)) URL.revokeObjectURL(url);
}

export function rollUrls(photos, animations) {
  const urls = new Set(photos);
  for (const clip of Object.values(animations)) {
    for (const url of clip.frames) urls.add(url);
  }
  return urls;
}
