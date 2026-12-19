// IndexedDB persistence for character builds and workspace preferences.
// The character builder uses its own database so it never touches the shared
// disc/model cache in wa2_shared.

const DB_NAME = "wa2_characters";
const DB_VERSION = 1;
const PROFILE_STORE = "profiles";
const META_STORE = "meta";

const memory = {
  profiles: new Map(),
  meta: new Map(),
};

let dbPromise = null;
let memoryOnly = typeof indexedDB === "undefined";

function openDb() {
  if (memoryOnly) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROFILE_STORE)) {
        const store = db.createObjectStore(PROFILE_STORE, { keyPath: "id" });
        store.createIndex("charId", "charId", { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open IndexedDB."));
  }).catch((err) => {
    console.warn("Character IndexedDB unavailable; using in-memory storage.", err);
    memoryOnly = true;
    return null;
  });
  return dbPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed."));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted."));
  });
}

export function isMemoryOnly() {
  return memoryOnly;
}

export async function loadAllProfiles() {
  const db = await openDb();
  if (!db) return [...memory.profiles.values()];
  try {
    const tx = db.transaction(PROFILE_STORE, "readonly");
    const rows = await requestResult(tx.objectStore(PROFILE_STORE).getAll());
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.warn("Could not read character profiles from IndexedDB.", err);
    return [...memory.profiles.values()];
  }
}

export async function saveProfile(profile) {
  memory.profiles.set(profile.id, profile);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(PROFILE_STORE, "readwrite");
    tx.objectStore(PROFILE_STORE).put(profile);
    await txDone(tx);
  } catch (err) {
    console.warn("Could not save character profile to IndexedDB.", err);
  }
}

export async function deleteProfile(id) {
  memory.profiles.delete(id);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(PROFILE_STORE, "readwrite");
    tx.objectStore(PROFILE_STORE).delete(id);
    await txDone(tx);
  } catch (err) {
    console.warn("Could not delete character profile from IndexedDB.", err);
  }
}

export async function loadMeta(key, fallback = null) {
  const db = await openDb();
  if (!db) return memory.meta.has(key) ? memory.meta.get(key) : fallback;
  try {
    const tx = db.transaction(META_STORE, "readonly");
    const value = await requestResult(tx.objectStore(META_STORE).get(key));
    return value === undefined ? fallback : value;
  } catch (err) {
    console.warn("Could not read character builder metadata.", err);
    return fallback;
  }
}

export async function saveMeta(key, value) {
  memory.meta.set(key, value);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(META_STORE, "readwrite");
    tx.objectStore(META_STORE).put(value, key);
    await txDone(tx);
  } catch (err) {
    console.warn("Could not save character builder metadata.", err);
  }
}
