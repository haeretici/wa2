// Shared IndexedDB parser-version notice. Shows an Update button in the corner
// when cached data was built by an older parser version and reruns extraction
// from the saved disc image (or asks for a disc when none is cached).

import { PARSER_VERSION } from "./wa2_models.js";
import { readSharedDisc, readStoredCache } from "./storage.js";

export function createCacheUpdateNotice({ onUpdate }) {
  const root = document.createElement("div");
  root.className = "cache-update hidden";
  root.setAttribute("role", "status");
  const text = document.createElement("span");
  text.className = "cache-update-text";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cache-update-btn";
  button.textContent = "Update";
  root.append(text, button);
  document.body.appendChild(root);

  let busy = false;
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      await onUpdate();
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  async function refresh(cache = null) {
    const state = cache || (await readStoredCache());
    if (!state) {
      root.classList.add("hidden");
      return null;
    }
    const hasData = Boolean(state.manifest) || state.modelKeys.size > 0;
    if (!hasData || state.parserVersion === PARSER_VERSION) {
      root.classList.add("hidden");
      return state;
    }
    text.textContent =
      state.parserVersion == null
        ? `Cached data is outdated (parser v${PARSER_VERSION})`
        : `Cached data v${state.parserVersion} is outdated (parser v${PARSER_VERSION})`;
    root.classList.remove("hidden");
    return state;
  }

  function hide() {
    root.classList.add("hidden");
  }

  return { refresh, hide };
}

export async function runUpdateFromCachedDisc(importModal, handleDiscSource) {
  const storedDisc = await readSharedDisc();
  if (!storedDisc) {
    importModal.show();
    importModal.setError(
      "No cached disc image found. Drop a Wild Arms 2 disc image to rebuild the cached data."
    );
    return;
  }
  importModal.show();
  await importModal.run(() =>
    handleDiscSource(storedDisc.bytes, { sourceName: storedDisc.name })
  );
}
