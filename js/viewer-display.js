// Shared right-panel Display controls for the Wild Arms 2 viewers. Pairs each
// glTF material with an unlit PSX-style MeshBasicMaterial and applies the
// unlit/nearest/wireframe/double-sided/grid/auto-rotate/look settings to the
// current model. Both map and models use the same DOM ids.

import * as THREE from "three";

const DISPLAY_KEYS = [
  ["unlit", "unlitToggle"],
  ["nearest", "nearestToggle"],
  ["wireframe", "wireframeToggle"],
  ["doubleSided", "doubleSidedToggle"],
  ["grid", "gridToggle"],
  ["autoRotate", "autoRotateToggle"],
  ["look", "lookToggle"],
  ["keepCamera", "keepCameraToggle"],
];

export function createDisplayManager({
  scene,
  controls,
  gridHelper,
  viewerControls,
  initial = {},
}) {
  const display = {
    unlit: true,
    nearest: true,
    wireframe: false,
    doubleSided: true,
    grid: true,
    autoRotate: false,
    look: false,
    keepCamera: false,
    ...initial,
  };
  let root = null;
  const materialCache = new Map();
  const textures = new Set();

  function clearRoot() {
    for (const entry of materialCache.values()) {
      for (const pair of entry.pairs) {
        pair.lit.dispose();
        pair.unlit.dispose();
      }
    }
    materialCache.clear();
    for (const tex of textures) tex.dispose();
    textures.clear();
    root = null;
  }

  function attachRoot(nextRoot) {
    clearRoot();
    root = nextRoot;
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const orig = obj.material;
      if (!orig) return;
      const list = Array.isArray(orig) ? orig : [orig];
      const pairs = list.map((lit) => {
        const unlit = new THREE.MeshBasicMaterial({
          color: lit.color ? lit.color.clone() : new THREE.Color(1, 1, 1),
          map: lit.map || null,
          vertexColors: Boolean(lit.vertexColors),
          transparent: Boolean(lit.transparent),
          alphaTest: lit.alphaTest || 0,
          opacity: lit.opacity !== undefined ? lit.opacity : 1.0,
          side: lit.side,
          wireframe: lit.wireframe,
        });
        if (lit.map) textures.add(lit.map);
        return { lit, unlit };
      });
      materialCache.set(obj.uuid, {
        pairs,
        isArray: Array.isArray(orig),
      });
    });
    apply();
  }

  function detachRoot() {
    clearRoot();
  }

  function apply() {
    if (root) {
      const side = display.doubleSided
        ? THREE.DoubleSide
        : THREE.FrontSide;
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        const entry = materialCache.get(obj.uuid);
        if (!entry) return;
        const targets = entry.pairs.map((pair) => {
          const target = display.unlit ? pair.unlit : pair.lit;
          target.wireframe = display.wireframe;
          target.side = side;
          target.needsUpdate = true;
          return target;
        });
        obj.material = entry.isArray ? targets : targets[0];
      });

      const filter = display.nearest
        ? THREE.NearestFilter
        : THREE.LinearFilter;
      for (const tex of textures) {
        if (tex.magFilter !== filter || tex.minFilter !== filter) {
          tex.magFilter = filter;
          tex.minFilter = filter;
          tex.needsUpdate = true;
        }
      }
    }

    if (gridHelper) gridHelper.visible = display.grid;
    if (controls) controls.autoRotate = display.autoRotate;
    if (viewerControls) viewerControls.setLookMode(display.look);
  }

  function bindUI(els) {
    for (const [key, id] of DISPLAY_KEYS) {
      const input = els[id];
      if (!input) continue;
      input.addEventListener("change", () => {
        display[key] = input.checked;
        apply();
      });
    }
    if (els.bgSwatches) {
      els.bgSwatches.addEventListener("click", (event) => {
        const sw = event.target.closest(".swatch");
        if (!sw) return;
        for (const button of els.bgSwatches.querySelectorAll(".swatch")) {
          button.classList.toggle("active", button === sw);
        }
        scene.background = new THREE.Color(sw.dataset.bg);
      });
    }
  }

  // Reload restores checkbox state without firing "change", so pull the DOM
  // values into state before the first frame.
  function syncFromDOM(els) {
    for (const [key, id] of DISPLAY_KEYS) {
      const input = els[id];
      if (input) display[key] = input.checked;
    }
    const activeSwatch = els.bgSwatches?.querySelector(".swatch.active");
    if (activeSwatch) {
      scene.background = new THREE.Color(activeSwatch.dataset.bg);
    }
    apply();
    return display;
  }

  return {
    display,
    attachRoot,
    detachRoot,
    apply,
    bindUI,
    syncFromDOM,
  };
}
