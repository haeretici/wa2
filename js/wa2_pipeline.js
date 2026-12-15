// Unified Wild Arms 2 browser extraction pipeline: parses a disc image once
// (world maps, stages, and battle models), caches every GLB, and writes the
// manifest plus the parser version into IndexedDB.

import { extractWa2Models } from "./wa2_models.js";
import {
  saveSharedDisc,
  saveStoredManifest,
  saveStoredModels,
} from "./storage.js";

let fieldItemSpotsPromise = null;
let roomItemTablesPromise = null;

function loadRoomItemTables() {
  if (!roomItemTablesPromise) {
    roomItemTablesPromise = fetch(
      new URL("../models/data/room_items.json", import.meta.url),
      { cache: "no-store" }
    )
      .then((resp) => (resp.ok ? resp.json() : null))
      .catch(() => null);
  }
  return roomItemTablesPromise;
}

function loadFieldItemSpots() {
  if (!fieldItemSpotsPromise) {
    fieldItemSpotsPromise = fetch(
      new URL("../map/data/worldmap.json", import.meta.url),
      { cache: "no-store" }
    )
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) =>
        (data?.spots || [])
          .filter((spot) => spot.kind === "item")
          .map((spot) => ({ x: spot.x, y: spot.y, z: spot.z }))
      )
      .catch(() => []);
  }
  return fieldItemSpotsPromise;
}

export async function parseDiscToCache(
  file,
  { storeDisc = false, sourceName, onProgress = () => {}, onModel = null } = {}
) {
  const name = sourceName || file.name || "Wild Arms 2 disc image";
  onProgress(
    storeDisc
      ? `Saving ${name} in IndexedDB…`
      : `Rebuilding from cached ${name}…`,
    0.01
  );
  if (storeDisc) {
    try {
      await saveSharedDisc(file, name);
    } catch (err) {
      console.warn("Could not cache the disc image in IndexedDB.", err);
    }
  }

  const fieldItemSpots = await loadFieldItemSpots();
  const itemTables = await loadRoomItemTables();
  const pending = [];
  const sessionModels = new Map();
  const flush = async () => {
    if (!pending.length) return;
    const batch = pending.splice(0);
    try {
      await saveStoredModels(batch, name);
    } catch (err) {
      console.warn("Could not cache extracted models in IndexedDB.", err);
      for (const model of batch) {
        sessionModels.set(model.id, model.bytes);
      }
    }
  };

  const manifest = await extractWa2Models(file, {
    fieldItemSpots,
    itemTables,
    onProgress: (message, ratio) =>
      onProgress(message, 0.04 + Math.min(1, Math.max(0, ratio || 0)) * 0.90),
    onModel: async (result) => {
      pending.push(result);
      if (pending.length >= 16) await flush();
      if (onModel) await onModel(result);
    },
  });
  await flush();

  onProgress("Saving model manifest in IndexedDB…", 0.97);
  try {
    await saveStoredManifest(manifest, name);
  } catch (err) {
    console.warn("Could not cache the model manifest in IndexedDB.", err);
  }
  onProgress("Ready", 1);
  return { manifest, sourceName: name, sessionModels };
}
