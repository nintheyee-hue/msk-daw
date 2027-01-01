// Songs and recordings on this phone (IndexedDB).
let open;
function db() {
  open ??= new Promise((ok, no) => {
    const r = indexedDB.open('infinite-mobile', 2);
    r.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) { r.result.createObjectStore('songs', { keyPath: 'id' }); r.result.createObjectStore('audio'); }
      if (oldVersion < 2) r.result.createObjectStore('mine', { keyPath: 'id' });
    };
    r.onsuccess = () => { r.result.onclose = () => { open = null; }; r.result.onversionchange = () => { r.result.close(); open = null; }; ok(r.result); };
    r.onerror = () => { open = null; no(r.error); };
    r.onblocked = () => { open = null; no(new Error('Storage is busy in another tab')); };
  });
  return open;
}
async function run(store, mode, fn) {
  const tx = (await db()).transaction(store, mode);
  return new Promise((ok, no) => {
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Storage refused the change'));
  });
}
export const allSongs = () => run('songs', 'readonly', (s) => s.getAll());
export const saveSong = (song) => run('songs', 'readwrite', (s) => s.put(song));
export const deleteSong = (id) => run('songs', 'readwrite', (s) => s.delete(id));
/** Recordings are stored as `{ pcm: Int16Array, sr }`. */
export const saveAudio = (id, audio) => run('audio', 'readwrite', (s) => s.put(audio, id));
export const loadAudio = (id) => run('audio', 'readonly', (s) => s.get(id));
export const audioIds = () => run('audio', 'readonly', (s) => s.getAllKeys());
export const deleteAudio = (ids) => (ids.length ? run('audio', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); }) : Promise.resolve());
/** My sounds and My presets: `{ id, kind: 'sound' | 'preset', name, ... }`. A sound's audio is stored under its id. */
export const allMine = () => run('mine', 'readonly', (s) => s.getAll());
export const saveMine = (item) => run('mine', 'readwrite', (s) => s.put(item));
export const deleteMine = (id) => run('mine', 'readwrite', (s) => s.delete(id));
/** Asks the browser not to clear the songs when space runs low. */
export const keep = () => navigator.storage?.persist?.().catch(() => false);
