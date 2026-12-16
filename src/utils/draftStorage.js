import { photoSource, photoUrl } from './photoSources.js';

const DB_NAME = 'memorie-db';
const STORE = 'draft';
const KEY = 'v1';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    const timeout = setTimeout(() => {
      req.onsuccess = () => req.result.close();
      reject(new Error('Timed out opening draft storage'));
    }, 8000);
    req.onsuccess = () => { clearTimeout(timeout); resolve(req.result); };
    req.onerror = () => { clearTimeout(timeout); reject(req.error || new Error('DB open failed')); };
  });
}

// Stable IDs let ordinary edits update only the manifest. Never store a blob:
// string, which would break as soon as the document closes.
let identifiers = new Map();
let writes = Promise.resolve();
let useBytes = false;

async function persist({ captured = [], ...edits }, snapshot) {
  const ids = new Map();
  const blobs = new Map();
  for (const photo of captured) {
    if (ids.has(photo)) continue;
    const source = snapshot.get(photo);
    const known = source?.id || identifiers.get(photo);
    const id = known || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    if (source) {
      source.id = id;
      blobs.set(id, source.blob);
    } else if (typeof photo !== 'string' || !photo.startsWith('data:image/')) {
      throw new Error('Missing local photo');
    } else if (!known) {
      blobs.set(id, await (await fetch(photo)).blob());
    }
    ids.set(photo, id);
  }
  const photoIds = captured.map(photo => ids.get(photo));
  const db = await openDB();
  try {
    // Some WebKit ports expose Blob but abort the transaction when a Blob
    // reaches IndexedDB. Retry only new photo records as exact binary data.
    // Metadata-only edits should never need to read the original bytes.
    async function pack(id) {
      const blob = blobs.get(id);
      blobs.set(id, { bytes: await blob.arrayBuffer(), type: blob.type });
    }
    if (useBytes) {
      for (const [photo, id] of ids) {
        if (identifiers.get(photo) !== id && blobs.has(id)) await pack(id);
      }
    }
    let writingBlob = false;
    function commit() {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        let error;
        tx.oncomplete = resolve;
        tx.onabort = () => reject(error || tx.error || new Error('Draft save failed'));
        const store = tx.objectStore(STORE);
        const previous = store.get(KEY);
        previous.onsuccess = () => {
          try {
            const old = new Set(previous.result?.photoIds || []);
            const keep = new Set(photoIds);
            for (const [photo, id] of ids) {
              if (old.has(id)) continue;
              const data = blobs.get(id) || photo;
              if (data instanceof Blob) writingBlob = true;
              store.put(data, id);
            }
            for (const id of old) if (!keep.has(id)) store.delete(id);
            store.put({ ...edits, photoIds, savedAt: Date.now() }, KEY);
          } catch (err) {
            error = err;
            tx.abort();
          }
        };
      });
    }
    try {
      await commit();
    } catch (error) {
      if (!writingBlob || !['UnknownError', 'DataCloneError', 'DataError'].includes(error.name)) throw error;
      for (const [id, blob] of blobs) if (blob instanceof Blob) await pack(id);
      await commit();
      useBytes = true;
    }
    identifiers = ids;
  } finally { db.close(); }
}

export function saveDraft(draft) {
  const snapshot = new Map((draft.captured || []).map(photo => [photo, photoSource(photo)]));
  const job = writes.then(() => persist(draft, snapshot));
  writes = job.catch(() => {});
  return job;
}

export async function loadDraft() {
  const db = await openDB();
  try {
    const loaded = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let draft;
      tx.onabort = () => reject(tx.error || new Error('Draft read failed'));
      tx.oncomplete = () => resolve(draft || null);
      request.onsuccess = () => {
        draft = request.result;
        if (!draft?.photoIds) return;
        if (!Array.isArray(draft.photoIds) || draft.photoIds.length > 6) {
          tx.abort();
          return;
        }
        draft.captured = [];
        draft.photoIds.forEach((id, i) => {
          const photo = store.get(id);
          photo.onsuccess = () => {
            const data = photo.result;
            if (data?.bytes instanceof ArrayBuffer && /^image\//.test(data.type)) {
              useBytes = true;
              draft.captured[i] = new Blob([data.bytes], { type: data.type });
            } else draft.captured[i] = data;
          };
        });
      };
    });
    if (loaded?.photoIds) {
      if (loaded.captured.some(value => !(value instanceof Blob) && !value?.startsWith?.('data:image/'))) {
        throw new Error('Draft is missing photos');
      }
      loaded.captured = loaded.captured.map((value, i) =>
        value instanceof Blob ? photoUrl(value, loaded.photoIds[i]) : value);
      identifiers = new Map(loaded.captured.map((photo, i) => [photo, loaded.photoIds[i]]));
    }
    return loaded;
  } finally { db.close(); }
}

export function clearDraft() {
  const job = writes.then(removeSavedDraft);
  writes = job.catch(() => {});
  return job;
}

async function removeSavedDraft() {
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    identifiers.clear();
  } finally { db.close(); }
}
