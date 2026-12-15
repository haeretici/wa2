// Shared IndexedDB cache for Wild Arms 2 browser apps, plus the static-assets
// check used before falling back to the disc import flow.
//
// Apps on the same origin share the "wa2_shared" database:
//   models    — extracted GLBs keyed by model id
//   manifests — extracted model manifests keyed by SHARED_KEY
//   disc      — the latest uploaded Wild Arms 2 disc image, keyed by SHARED_KEY
//   meta      — parser version of the cached extraction, keyed by SHARED_KEY
//
// Any app can read the stored disc image and extract its own assets without
// asking the user to upload the .bin again.

export const SHARED_DB_NAME = "wa2_shared";
const SHARED_DB_VERSION = 3;
const MODEL_STORE = "models";
const MANIFEST_STORE = "manifests";
const DISC_STORE = "disc";
const META_STORE = "meta";
const SHARED_KEY = "wildarms2";

function openSharedDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }
    const request = indexedDB.open(SHARED_DB_NAME, SHARED_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MODEL_STORE)) {
        db.createObjectStore(MODEL_STORE);
      }
      if (!db.objectStoreNames.contains(MANIFEST_STORE)) {
        db.createObjectStore(MANIFEST_STORE);
      }
      if (!db.objectStoreNames.contains(DISC_STORE)) {
        db.createObjectStore(DISC_STORE);
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("Could not open the shared asset cache."));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("IndexedDB request failed."));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error("IndexedDB transaction failed."));
    transaction.onabort = () =>
      reject(transaction.error || new Error("IndexedDB transaction aborted."));
  });
}

function normalizeBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  if (ArrayBuffer.isView(bytes)) {
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    );
  }
  return null;
}

export async function readStoredModel(modelId) {
  let db;
  try {
    db = await openSharedDb();
  } catch (err) {
    console.warn("IndexedDB unavailable; skipping cached model.", err);
    return null;
  }
  try {
    const transaction = db.transaction(MODEL_STORE, "readonly");
    const record = await requestResult(
      transaction.objectStore(MODEL_STORE).get(modelId)
    );
    if (!record) return null;
    const buffer = normalizeBuffer(record.bytes);
    if (!buffer || buffer.byteLength === 0) return null;
    return {
      id: record.id || modelId,
      label: record.label || modelId,
      bytes: buffer,
      sourceName: record.sourceName || "Disc image",
      updatedAt: record.updatedAt || 0,
      stats: record.stats || null,
    };
  } catch (err) {
    console.warn("Could not read cached model from IndexedDB.", err);
    return null;
  } finally {
    db.close();
  }
}

export async function readStoredModels(modelIds) {
  let db;
  try {
    db = await openSharedDb();
  } catch (err) {
    console.warn("IndexedDB unavailable; skipping cached maps.", err);
    return null;
  }
  try {
    const transaction = db.transaction(MODEL_STORE, "readonly");
    const store = transaction.objectStore(MODEL_STORE);
    const records = await Promise.all(
      modelIds.map((id) => requestResult(store.get(id)))
    );
    const stored = new Map();
    for (let i = 0; i < modelIds.length; i++) {
      const record = records[i];
      const buffer = record ? normalizeBuffer(record.bytes) : null;
      if (!record || !buffer || buffer.byteLength === 0) {
        return null;
      }
      stored.set(modelIds[i], {
        bytes: buffer,
        sourceName: record.sourceName || "Disc image",
        updatedAt: record.updatedAt || 0,
      });
    }
    return stored;
  } catch (err) {
    console.warn("Could not read cached maps from IndexedDB.", err);
    return null;
  } finally {
    db.close();
  }
}

export async function saveStoredModels(models, sourceName) {
  const db = await openSharedDb();
  try {
    const transaction = db.transaction(MODEL_STORE, "readwrite");
    const store = transaction.objectStore(MODEL_STORE);
    const updatedAt = Date.now();
    for (const model of models) {
      store.put(
        {
          id: model.id,
          label: model.label,
          bytes: model.bytes,
          sourceName,
          updatedAt,
          stats: model.stats || null,
        },
        model.id
      );
    }
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

// Single read for the cached manifest, parser version, and model keys so apps
// can validate the cache and decide whether an update notice is needed.
export async function readStoredCache() {
  let db;
  try {
    db = await openSharedDb();
  } catch (err) {
    console.warn("IndexedDB unavailable; skipping cached data.", err);
    return null;
  }
  try {
    const transaction = db.transaction(
      [MODEL_STORE, MANIFEST_STORE, META_STORE],
      "readonly"
    );
    const manifestRequest = transaction
      .objectStore(MANIFEST_STORE)
      .get(SHARED_KEY);
    const metaRequest = transaction.objectStore(META_STORE).get(SHARED_KEY);
    const keysRequest = transaction.objectStore(MODEL_STORE).getAllKeys();
    const [manifestRecord, metaRecord, keys] = await Promise.all([
      requestResult(manifestRequest),
      requestResult(metaRequest),
      requestResult(keysRequest),
    ]);
    const manifest =
      manifestRecord &&
      manifestRecord.manifest &&
      Array.isArray(manifestRecord.manifest.models)
        ? manifestRecord.manifest
        : null;
    let parserVersion = null;
    if (metaRecord && typeof metaRecord.parserVersion === "number") {
      parserVersion = metaRecord.parserVersion;
    } else if (
      manifestRecord &&
      typeof manifestRecord.parserVersion === "number"
    ) {
      parserVersion = manifestRecord.parserVersion;
    } else if (manifest && typeof manifest.parser_version === "number") {
      parserVersion = manifest.parser_version;
    }
    return {
      manifest,
      parserVersion,
      modelKeys: new Set(keys.map(String)),
    };
  } catch (err) {
    console.warn("Could not read cached data from IndexedDB.", err);
    return null;
  } finally {
    db.close();
  }
}

export async function saveStoredManifest(manifest, sourceName) {
  const db = await openSharedDb();
  try {
    const transaction = db.transaction(
      [MANIFEST_STORE, META_STORE],
      "readwrite"
    );
    const updatedAt = Date.now();
    const parserVersion =
      typeof manifest.parser_version === "number"
        ? manifest.parser_version
        : null;
    transaction.objectStore(MANIFEST_STORE).put(
      {
        id: SHARED_KEY,
        manifest,
        parserVersion,
        sourceName: sourceName || "Disc image",
        updatedAt,
      },
      SHARED_KEY
    );
    if (parserVersion !== null) {
      transaction.objectStore(META_STORE).put(
        { id: SHARED_KEY, parserVersion, updatedAt },
        SHARED_KEY
      );
    }
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

// Store the uploaded disc as a Blob so the browser can keep it off the JS heap
// and the parser can still read sectors with Blob.slice(...).arrayBuffer().
export async function saveSharedDisc(file, sourceName) {
  const blob =
    file instanceof Blob
      ? file.slice(0, file.size, file.type || "application/octet-stream")
      : new Blob([file], { type: "application/octet-stream" });
  const name = sourceName || file.name || "Wild Arms 2 disc image";
  const db = await openSharedDb();
  try {
    const transaction = db.transaction(DISC_STORE, "readwrite");
    transaction.objectStore(DISC_STORE).put(
      {
        id: SHARED_KEY,
        name,
        size: blob.size,
        type: blob.type,
        bytes: blob,
        updatedAt: Date.now(),
      },
      SHARED_KEY
    );
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function readSharedDisc() {
  let db;
  try {
    db = await openSharedDb();
  } catch (err) {
    console.warn("IndexedDB unavailable; skipping cached disc image.", err);
    return null;
  }
  try {
    const transaction = db.transaction(DISC_STORE, "readonly");
    const record = await requestResult(
      transaction.objectStore(DISC_STORE).get(SHARED_KEY)
    );
    if (!record || !record.bytes) return null;
    let bytes = record.bytes;
    if (!(bytes instanceof Blob)) {
      const buffer = normalizeBuffer(bytes);
      if (!buffer || buffer.byteLength === 0) return null;
      bytes = new Blob([buffer], {
        type: record.type || "application/octet-stream",
      });
    }
    if (bytes.size === 0) return null;
    return {
      bytes,
      name: record.name || "Wild Arms 2 disc image",
      size: bytes.size,
      updatedAt: record.updatedAt || 0,
    };
  } catch (err) {
    console.warn("Could not read the cached disc image from IndexedDB.", err);
    return null;
  } finally {
    db.close();
  }
}

export async function assetAvailable(url) {
  try {
    const head = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (head.ok) return true;
    if (head.status === 403 || head.status === 405 || head.status === 501) {
      const response = await fetch(url, {
        headers: { Range: "bytes=0-0" },
        cache: "no-store",
      });
      if (response.body && response.body.cancel) {
        await response.body.cancel().catch(() => {});
      }
      return response.ok || response.status === 206;
    }
  } catch {
    // Missing static files or file:// origin both fall through to upload flow.
  }
  return false;
}

export async function detectStaticFile(url) {
  const resolved = new URL(url, window.location.href).href;
  return assetAvailable(resolved);
}

export async function detectStaticAssets(models) {
  if (!models || !models.length) return null;
  const urls = await Promise.all(
    models.map(async (model) => {
      const url = new URL(model.file, window.location.href).href;
      return (await assetAvailable(url)) ? url : null;
    })
  );
  return urls.every(Boolean) ? urls : null;
}
