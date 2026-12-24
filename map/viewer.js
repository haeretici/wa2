import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createViewerControls, isTypingTarget } from "../js/viewer-controls.js";
import { createDisplayManager } from "../js/viewer-display.js";
import { createImportModal } from "../js/import-modal.js";
import { parseDiscToCache } from "../js/wa2_pipeline.js";
import {
  createCacheUpdateNotice,
  runUpdateFromCachedDisc,
} from "../js/cache-update.js";
import {
  detectStaticAssets,
  readSharedDisc,
  readStoredModels,
} from "../js/storage.js";
import {
  createFieldItemMarkers,
  fieldItemSpotFromObject,
} from "./field-items.js";
import {
  WALKS,
  defaultPinFocus,
  formationsFor,
  intersecting,
  scanWalk,
  sortPinSpots,
  walkWinners,
} from "./encounters.js";

const FOCUS_DISTANCE = { city: 10, item: 10, encounter: 10 };
const ENCOUNTER_COLOR = 0x7dff57;
const SEA_COLOR = 0x66e0ff;
const KIND_LABELS = { city: "Cities", item: "Items", encounter: "Encounters" };

// The exported GLB sits in a node scaled by 0.005 and the raw zone coordinates
// span 0..20480. Every retail zone is a multiple of 16, so the probe snaps to
// that grid by default.
const WORLD_SIZE = 20480;
const WORLD_HALF = WORLD_SIZE / 2;
const GRID_STEP = 16;
const PROBE_COLOR = 0x66e0ff;
const PIN_COLOR = 0xff7ad9;
const OUTMAP_BLOCK = 1280;
const RAYCAST_INTERVAL_MS = 45;

const state = {
  data: null,
  filter: "all",
  query: "",
  collapsed: { city: false, item: false, encounter: false },
  selectedKey: null,
  pendingFocus: false,
  modelIndex: 0,
  root: null,
  anchorNode: null,
  triangles: 0,
  focusTween: null,
  loadToken: 0,
  loading: false,
  modelSources: [],
  hasFramed: false,
  cities: [],
  freeZones: [],
  pointer: null,
  hover: null,
  pinned: null,
  rayDirty: false,
  lastRaycast: 0,
  snapGrid: true,
  pinTable: "land",
  pinWalk: "all",
  pinSub: 0,
  pinFocusKey: null,
};

const els = {
  viewport: document.getElementById("viewport"),
  canvas: document.getElementById("glCanvas"),
  modelButtons: document.getElementById("modelButtons"),
  categoryTabs: document.getElementById("categoryTabs"),
  searchInput: document.getElementById("searchInput"),
  spotList: document.getElementById("spotList"),
  cntAll: document.getElementById("cnt-all"),
  cntCity: document.getElementById("cnt-city"),
  cntItem: document.getElementById("cnt-item"),
  cntEncounter: document.getElementById("cnt-encounter"),
  hudTitle: document.getElementById("hudTitle"),
  hudSub: document.getElementById("hudSub"),
  loading: document.getElementById("loading"),
  fitBtn: document.getElementById("fitBtn"),
  orbitModeBtn: document.getElementById("orbitModeBtn"),
  panModeBtn: document.getElementById("panModeBtn"),
  topBtn: document.getElementById("topBtn"),
  frontBtn: document.getElementById("frontBtn"),
  orientGizmo: document.getElementById("orientGizmo"),
  probe: document.getElementById("probe"),
  probeLabel: document.getElementById("probeLabel"),
  probeMode: document.getElementById("probeMode"),
  probeCoords: document.getElementById("probeCoords"),
  probeBlock: document.getElementById("probeBlock"),
  probeNear: document.getElementById("probeNear"),
  probeZone: document.getElementById("probeZone"),
  probePinBtn: document.getElementById("probePinBtn"),
  probeGridBtn: document.getElementById("probeGridBtn"),
  probeCopyBtn: document.getElementById("probeCopyBtn"),
  probeHexBtn: document.getElementById("probeHexBtn"),
  resetCamBtn: document.getElementById("resetCamBtn"),
  unlitToggle: document.getElementById("unlitToggle"),
  nearestToggle: document.getElementById("nearestToggle"),
  wireframeToggle: document.getElementById("wireframeToggle"),
  doubleSidedToggle: document.getElementById("doubleSidedToggle"),
  gridToggle: document.getElementById("gridToggle"),
  autoRotateToggle: document.getElementById("autoRotateToggle"),
  lookToggle: document.getElementById("lookToggle"),
  keepCameraToggle: document.getElementById("keepCameraToggle"),
  bgSwatches: document.getElementById("bgSwatches"),
  pinEncounters: document.getElementById("pinEncounters"),
  pinEncounterBody: document.getElementById("pinEncounterBody"),
  importModal: document.getElementById("importModal"),
  discDropZone: document.getElementById("discDropZone"),
  discFileInput: document.getElementById("discFileInput"),
  importStatus: document.getElementById("importStatus"),
  importStatusText: document.getElementById("importStatusText"),
  importProgressText: document.getElementById("importProgressText"),
  importProgressBar: document.getElementById("importProgressBar"),
  importError: document.getElementById("importError"),
};

const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#12151e");

const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
camera.position.set(40, 40, 55);

const gridHelper = new THREE.GridHelper(140, 35, 0x3a435c, 0x242938);
gridHelper.position.y = -0.18;
scene.add(gridHelper);

const viewerControls = createViewerControls({
  camera,
  canvas: els.canvas,
  viewport: els.viewport,
  gizmoCanvas: els.orientGizmo,
  orbitButton: els.orbitModeBtn,
  panButton: els.panModeBtn,
  topButton: els.topBtn,
  frontButton: els.frontBtn,
  fitButton: els.fitBtn,
  onReset: () => frameWholeMap(false),
  onViewStart: () => {
    state.focusTween = null;
  },
  zoomSpeed: 0.9,
  minDistance: 0.02,
  maxDistance: 500,
  minPolarAngle: 0.02,
  maxPolarAngle: Math.PI / 2 - 0.03,
});
const controls = viewerControls.controls;
controls.addEventListener("change", () => {
  if (state.pointer && !state.pinned) {
    state.rayDirty = true;
  }
});

const displayManager = createDisplayManager({
  scene,
  controls,
  gridHelper,
  viewerControls,
});
displayManager.bindUI(els);
els.resetCamBtn.addEventListener("click", () => frameWholeMap(false));

const gltfLoader = new GLTFLoader();

const marker = new THREE.Group();
const markerRing = new THREE.Mesh(
  new THREE.RingGeometry(0.16, 0.26, 48),
  new THREE.MeshBasicMaterial({
    color: 0x6aa6ff,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  })
);
markerRing.rotation.x = -Math.PI / 2;
markerRing.renderOrder = 20;
marker.add(markerRing);

const markerBeam = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.7, 0),
  ]),
  new THREE.LineBasicMaterial({
    color: 0x6aa6ff,
    transparent: true,
    opacity: 0.55,
    depthTest: false,
    depthWrite: false,
  })
);
markerBeam.renderOrder = 20;
marker.add(markerBeam);
marker.visible = false;
scene.add(marker);

function createProbeMarker(color) {
  const group = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.11, 0.18, 40),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 21;
  const cross = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.24, 0, 0),
      new THREE.Vector3(0.24, 0, 0),
      new THREE.Vector3(0, 0, -0.24),
      new THREE.Vector3(0, 0, 0.24),
    ]),
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
    })
  );
  cross.renderOrder = 21;
  const beam = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.55, 0),
    ]),
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      depthTest: false,
      depthWrite: false,
    })
  );
  beam.renderOrder = 21;
  group.add(ring, cross, beam);
  group.visible = false;
  scene.add(group);
  return { group, ring };
}

const cursorMarker = createProbeMarker(PROBE_COLOR);
const pinMarker = createProbeMarker(PIN_COLOR);

const regionOverlay = new THREE.Group();
const regionGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const regionFillMaterial = new THREE.MeshBasicMaterial({
  color: ENCOUNTER_COLOR,
  transparent: true,
  opacity: 0.16,
  side: THREE.DoubleSide,
  depthTest: false,
  depthWrite: false,
});
const regionEdgeMaterial = new THREE.LineBasicMaterial({
  color: ENCOUNTER_COLOR,
  transparent: true,
  opacity: 0.9,
  depthTest: false,
  depthWrite: false,
});
const regionFill = new THREE.Mesh(regionGeometry, regionFillMaterial);
regionFill.renderOrder = 12;
const regionEdges = new THREE.LineSegments(
  new THREE.EdgesGeometry(regionGeometry),
  regionEdgeMaterial
);
regionEdges.renderOrder = 13;
regionOverlay.add(regionFill, regionEdges);
regionOverlay.visible = false;

const outlineGroup = new THREE.Group();
const outlinePool = [];

function tableColor(table) {
  return table === "sea" ? SEA_COLOR : ENCOUNTER_COLOR;
}

function outlineSlot(index) {
  const existing = outlinePool[index];
  if (existing) return existing;
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(regionGeometry),
    new THREE.LineBasicMaterial({
      color: ENCOUNTER_COLOR,
      transparent: true,
      opacity: 0.7,
      depthTest: false,
      depthWrite: false,
    })
  );
  edges.renderOrder = 11;
  const group = new THREE.Group();
  group.add(edges);
  group.visible = false;
  outlineGroup.add(group);
  const slot = { group, edges };
  outlinePool[index] = slot;
  return slot;
}

function hideOutlines() {
  outlineGroup.visible = false;
  for (const slot of outlinePool) slot.group.visible = false;
}

function detachRegionOverlay() {
  if (regionOverlay.parent) {
    regionOverlay.parent.remove(regionOverlay);
  }
  regionOverlay.visible = false;
}

function updateRegionOverlay(spot, allowFull = false) {
  // A pin skips the full-map fallback: filling 0..20480 hides every other box.
  // Choosing that row from the list still draws it.
  if (!spot || spot.kind !== "encounter" || !state.anchorNode || (spot.full_map && !allowFull)) {
    detachRegionOverlay();
    return;
  }
  if (regionOverlay.parent !== state.anchorNode) {
    detachRegionOverlay();
    state.anchorNode.add(regionOverlay);
  }
  const color = tableColor(spot.table);
  regionFillMaterial.color.setHex(color);
  regionEdgeMaterial.color.setHex(color);
  // The GLB root carries the map rotation and the 0.005 scale, so the raw
  // world box is applied in the same local space as the spot coordinates.
  regionOverlay.position.set(spot.glb_x, 0, spot.glb_z);
  regionOverlay.scale.set(
    spot.glb_x1 - spot.glb_x0,
    1,
    spot.glb_z1 - spot.glb_z0
  );
  regionOverlay.visible = true;
}

function sameGround(a, b) {
  return a.x0 === b.x0 && a.z0 === b.z0 && a.x1 === b.x1 && a.z1 === b.z1;
}

function showOutlines(spots) {
  if (!state.anchorNode) return;
  if (outlineGroup.parent !== state.anchorNode) {
    if (outlineGroup.parent) outlineGroup.parent.remove(outlineGroup);
    state.anchorNode.add(outlineGroup);
  }
  const seen = new Set();
  let count = 0;
  for (const spot of spots) {
    const key = `${spot.x0}:${spot.z0}:${spot.x1}:${spot.z1}`;
    if (seen.has(key) || spot.full_map) continue;
    seen.add(key);
    const slot = outlineSlot(count);
    count += 1;
    slot.edges.material.color.setHex(tableColor(spot.table));
    slot.group.position.set(spot.glb_x, 0, spot.glb_z);
    slot.group.scale.set(spot.glb_x1 - spot.glb_x0, 1, spot.glb_z1 - spot.glb_z0);
    slot.group.visible = true;
  }
  for (let i = count; i < outlinePool.length; i++) {
    outlinePool[i].group.visible = false;
  }
  outlineGroup.visible = count > 0;
}

function resizeRenderer() {
  const w = els.viewport.clientWidth || 1;
  const h = els.viewport.clientHeight || 1;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resizeRenderer).observe(els.viewport);
resizeRenderer();

function spotByKey(key) {
  return state.data ? state.data.spots.find((spot) => spot.key === key) : null;
}

function spotWorld(spot) {
  if (!state.root || !state.anchorNode) return null;
  state.root.updateMatrixWorld(true);
  // The GLB node carries the world-map rotation and the 0.005 scale, so the
  // raw CSV coordinates become scene coordinates through that node.
  return state.anchorNode.localToWorld(
    new THREE.Vector3(spot.glb_x, spot.y, spot.glb_z)
  );
}

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();

function nearestCity(x, z) {
  let best = null;
  let bestSq = Infinity;
  for (const city of state.cities) {
    const dx = city.x - x;
    const dz = city.z - z;
    const d = dx * dx + dz * dz;
    if (d < bestSq) {
      bestSq = d;
      best = city;
    }
  }
  return best ? { city: best, distance: Math.sqrt(bestSq) } : null;
}

function nearestFreeZone(x, z) {
  let best = null;
  let bestSq = Infinity;
  for (const zone of state.freeZones) {
    const dx = zone.x - x;
    const dz = zone.z - z;
    const d = dx * dx + dz * dz;
    if (d < bestSq) {
      bestSq = d;
      best = zone;
    }
  }
  return best ? { zone: best, distance: Math.sqrt(bestSq) } : null;
}

function makeProbe(raw) {
  const step = state.snapGrid ? GRID_STEP : 1;
  const limit = WORLD_SIZE - GRID_STEP;
  const x = THREE.MathUtils.clamp(Math.round(raw.x / step) * step, 0, limit);
  const z = THREE.MathUtils.clamp(Math.round(raw.z / step) * step, 0, limit);
  const y = Math.round(raw.y / step) * step;
  return {
    world: raw.world,
    raw,
    x,
    y,
    z,
    city: nearestCity(x, z),
    zone: nearestFreeZone(x, z),
  };
}

function pointerHits(clientX, clientY) {
  if (!state.root || !state.anchorNode) return [];
  const rect = els.canvas.getBoundingClientRect();
  pointerNdc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(pointerNdc, camera);
  state.root.updateMatrixWorld(true);
  return raycaster.intersectObject(state.root, true);
}

function probeFromHit(hit) {
  const world = hit.point.clone();
  const local = state.anchorNode.worldToLocal(world.clone());
  return makeProbe({
    world,
    x: local.x + WORLD_HALF,
    y: local.y,
    z: local.z + WORLD_HALF,
  });
}

function raycastProbe(clientX, clientY) {
  const hit = pointerHits(clientX, clientY).find(
    (entry) => !fieldItemSpotFromObject(entry.object)
  );
  return hit ? probeFromHit(hit) : null;
}

function showCursor(probe) {
  if (!probe) {
    cursorMarker.group.visible = false;
    return;
  }
  cursorMarker.group.position.copy(probe.world);
  cursorMarker.group.position.y += 0.02;
  cursorMarker.group.visible = true;
}

function formatUnits(distance) {
  return distance >= 1000
    ? `${(distance / 1000).toFixed(1)}k u`
    : `${Math.round(distance)} u`;
}

function probeOffsetsText(zone) {
  const { record_size: size, stages } = state.data.zone_list;
  return stages
    .map((stage) => `0x${(stage.offset + zone.zone * size).toString(16)}`)
    .join(" / ");
}

function updateProbePanel() {
  const probe = state.pinned || state.hover;
  if (!probe) {
    els.probe.classList.add("hidden");
    return;
  }
  const pinned = Boolean(state.pinned);
  els.probe.classList.remove("hidden");
  els.probe.classList.toggle("pinned", pinned);
  els.probeLabel.textContent = pinned ? "Pinned point" : "Cursor";
  els.probeMode.textContent = pinned ? "locked" : "hover";
  els.probePinBtn.textContent = pinned ? "Unpin" : "Pin";
  els.probeCoords.innerHTML =
    `x <b>${probe.x}</b> · y <b>${probe.y}</b> · z <b>${probe.z}</b>`;

  const col = Math.floor(probe.x / OUTMAP_BLOCK);
  const row = Math.floor(probe.z / OUTMAP_BLOCK);
  els.probeBlock.textContent =
    `OUTMAP block ${col * 16 + row} · col ${col} · row ${row}`;

  if (probe.city) {
    els.probeNear.textContent =
      `Nearest ${probe.city.city.name} · y ${probe.city.city.y} · ` +
      `object ${probe.city.city.object} · ${formatUnits(probe.city.distance)}`;
  } else {
    els.probeNear.textContent = "No named spot loaded.";
  }

  if (probe.zone && state.data.zone_list) {
    const { zone, distance } = probe.zone;
    const offsets = probeOffsetsText(zone);
    els.probeZone.textContent =
      `Free zone ${zone.zone} · ${formatUnits(distance)} · slot3 ${offsets}`;
    els.probeZone.title =
      `Zone ${zone.zone} is at x=${zone.x} y=${zone.y} z=${zone.z}. ` +
      `STGMAP Slot 3 offsets, stage 0 / stage 5 (retail layout): ${offsets}`;
  } else {
    els.probeZone.textContent = "No free zone in the table.";
    els.probeZone.title = "";
  }
}

function refreshHover() {
  if (!state.pointer || state.pinned) return;
  state.hover = raycastProbe(state.pointer.x, state.pointer.y);
  showCursor(state.hover);
  updateProbePanel();
}

function pinProbe(probe) {
  state.pinned = probe;
  state.pinFocusKey = null;
  pinMarker.group.position.copy(probe.world);
  pinMarker.group.position.y += 0.02;
  pinMarker.group.visible = true;
  cursorMarker.group.visible = false;
  updateProbePanel();
  renderPinPanel();
  applyPinOverlay();
}

function unpinProbe() {
  state.pinned = null;
  pinMarker.group.visible = false;
  hideOutlines();
  if (state.pointer) {
    state.rayDirty = true;
    refreshHover();
  } else {
    state.hover = null;
    showCursor(null);
    updateProbePanel();
  }
  const spot = spotByKey(state.selectedKey);
  updateRegionOverlay(spot && spot.kind === "encounter" ? spot : null, true);
  renderPinPanel();
}

function flashButton(button, text) {
  if (!button.dataset.label) {
    button.dataset.label = button.textContent;
  }
  button.textContent = text;
  clearTimeout(button.flashTimer);
  button.flashTimer = setTimeout(() => {
    button.textContent = button.dataset.label;
  }, 1200);
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    flashButton(button, "Copied");
    return;
  } catch {
    // Clipboard API needs a secure context; fall back for plain http hosts.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  flashButton(button, ok ? "Copied" : "Copy failed");
}

function activeProbe() {
  return state.pinned || state.hover;
}

function probeXyzText(probe) {
  return `x=${probe.x} y=${probe.y} z=${probe.z}`;
}

function le16(value) {
  const word = value & 0xffff;
  return (
    (word & 0xff).toString(16).padStart(2, "0") +
    ((word >> 8) & 0xff).toString(16).padStart(2, "0")
  );
}

function probeHexText(probe) {
  return le16(probe.x) + le16(probe.y) + le16(probe.z);
}

async function loadData() {
  const resp = await fetch("data/worldmap.json", { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed to load data/worldmap.json (HTTP ${resp.status}).`);
  }
  return resp.json();
}

function setLoading(on, text = "Loading map…") {
  state.loading = on;
  els.loading.textContent = text;
  els.loading.classList.toggle("hidden", !on);
  updateModelButtons();
}

function updateModelButtons() {
  const buttons = els.modelButtons.querySelectorAll(".model-btn");
  buttons.forEach((btn, i) => {
    btn.classList.toggle("active", i === state.modelIndex);
    btn.disabled = state.loading || !state.modelSources[i];
  });
}

function renderModelButtons() {
  els.modelButtons.innerHTML = "";
  state.data.models.forEach((model, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "model-btn";
    btn.textContent = model.short;
    btn.title = model.label;
    btn.addEventListener("click", () => {
      if (!state.loading && (i !== state.modelIndex || !state.root)) {
        loadModel(i);
      }
    });
    els.modelButtons.appendChild(btn);
  });
  updateModelButtons();
}

function updateCounts() {
  els.cntAll.textContent = String(state.data.spots.length);
  els.cntCity.textContent = String(state.data.counts.city);
  els.cntItem.textContent = String(state.data.counts.item);
  els.cntEncounter.textContent = String(state.data.counts.encounter);
}

function formatChance(value) {
  const digits = value < 1 ? 2 : 1;
  return `${Number(value.toFixed(digits))}%`;
}

function formatLevel(level) {
  const n = Number(level);
  if (!Number.isFinite(n) || n <= 0) return "";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function pinView() {
  if (!state.pinned || !state.data) return null;
  const table = state.pinTable === "sea" ? "sea" : "land";
  state.pinTable = table;
  const known = new Set(["all", ...WALKS[table].map((walk) => walk.id)]);
  if (!known.has(state.pinWalk)) state.pinWalk = "all";
  const x = state.pinned.x;
  const z = state.pinned.z;
  const spots = state.data.spots;
  const hits = intersecting(spots, table, x, z);
  const wins = walkWinners(spots, table, x, z);
  let list = sortPinSpots(hits, wins, table);
  if (state.pinWalk !== "all") {
    const walk = WALKS[table].find((item) => item.id === state.pinWalk);
    const winner = walk ? scanWalk(spots, table, walk, x, z) : null;
    list = winner ? [winner] : [];
  }
  if (!list.some((spot) => spot.key === state.pinFocusKey)) {
    state.pinFocusKey = defaultPinFocus(list, wins, table);
  }
  return {
    x,
    z,
    table,
    list,
    wins,
    showBlock: table === "land" && hits.some((spot) => Array.isArray(spot.alt)),
  };
}

function showPinOutlines(exclude) {
  const view = pinView();
  if (!view) {
    hideOutlines();
    return;
  }
  showOutlines(view.list.filter((spot) => !exclude || !sameGround(spot, exclude)));
}

function applyPinOverlay() {
  const view = pinView();
  if (!view) {
    hideOutlines();
    return;
  }
  const focus = view.list.find((spot) => spot.key === state.pinFocusKey) || null;
  updateRegionOverlay(focus);
  showOutlines(view.list.filter((spot) => !focus || !sameGround(spot, focus)));
}

function setPinFilter(patch, keepFocus = false) {
  Object.assign(state, patch);
  if (!keepFocus) state.pinFocusKey = null;
  renderPinPanel();
  applyPinOverlay();
}

function monsterLink(monster) {
  const linked = monster.album_id != null;
  const node = document.createElement(linked ? "a" : "span");
  node.className = linked ? "monster-name album-link" : "monster-name";
  node.textContent = monster.name;
  if (!linked) return node;
  node.href = `../album/#monster=${monster.album_id}`;
  node.target = "_blank";
  node.rel = "noopener";
  node.title = `Open ${monster.name} in the Monster Album`;
  node.addEventListener("click", (event) => event.stopPropagation());
  return node;
}

function formationNode(entry) {
  const monsters = entry.monsters || [];
  if (!monsters.length) {
    const span = document.createElement("span");
    span.className = entry.group === 0 ? "dim-text" : "formation";
    span.textContent = entry.formation;
    return span;
  }
  const span = document.createElement("span");
  span.className = "formation";
  monsters.forEach((monster, index) => {
    if (index) {
      const plus = document.createElement("span");
      plus.className = "plus";
      plus.textContent = " + ";
      span.appendChild(plus);
    }
    span.appendChild(monsterLink(monster));
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = ` ×${monster.count}`;
    span.appendChild(count);
  });
  return span;
}

function blockChips() {
  const blocks = document.createElement("div");
  blocks.className = "enc-chip-row";
  blocks.append(
    chipButton("Block 0", state.pinSub !== 2, "Default land block. Halfword 0x800F614E is 0.", () => {
      setPinFilter({ pinSub: 0 }, true);
    }),
    chipButton("Block 2", state.pinSub === 2, "The other land block. Halfword 0x800F614E is 1.", () => {
      setPinFilter({ pinSub: 2 }, true);
    })
  );
  return blocks;
}

function chipButton(label, active, title, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "enc-chip" + (active ? " active" : "");
  button.textContent = label;
  button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

function renderSpotCard(spot, wins) {
  const active = state.pinned
    ? spot.key === state.pinFocusKey
    : spot.key === state.selectedKey;
  const card = document.createElement("article");
  card.className = "enc-card" + (active ? " active" : "");

  const head = document.createElement("button");
  head.type = "button";
  head.className = "enc-card-head";
  head.title = spot.full_map
    ? "Full-map fallback. A tighter box wins when one contains the point."
    : "Show this region on the map";
  const name = document.createElement("span");
  name.textContent = spot.name;
  const rate = document.createElement("span");
  rate.className = "enc-base";
  rate.textContent = `${formatChance(spot.chance)} base`;
  rate.title = "Base chance per encounter check";
  head.append(name, rate);
  head.addEventListener("click", () => {
    if (state.pinned) {
      state.pinFocusKey = spot.key;
      if (spot.full_map) {
        state.selectedKey = spot.key;
        renderList({ scrollSelected: true });
        updateHudSpot(spot);
        renderPinPanel();
        updateRegionOverlay(spot, true);
        showPinOutlines(spot);
        return;
      }
    }
    selectSpot(spot);
  });

  const badges = document.createElement("div");
  badges.className = "enc-badges";
  const parts = [];
  const walks = wins ? wins.get(spot.key) : null;
  if (walks && walks.length) {
    parts.push(walks.map((walk) => walk.label).join(" · "));
  } else if (spot.full_map) {
    parts.push("Fallback");
  } else if (wins) {
    parts.push("Earlier region wins");
  }
  if (spot.nearest) parts.push(`near ${spot.nearest}`);
  if (spot.same_box && spot.same_box.length) {
    parts.push(`same ground as region ${spot.same_box.join(", ")}`);
  }
  badges.textContent = parts.join(" · ");

  const rows = document.createElement("div");
  const formations = formationsFor(spot, state.pinSub);
  for (const entry of formations) {
    const row = document.createElement("div");
    row.className = "formation-row" + (entry.group === 0 ? " none" : "");
    const share = document.createElement("span");
    share.className = "mono share";
    share.textContent = formatChance(entry.share);
    const level = formatLevel(entry.level);
    share.title = [
      `${Number(entry.share).toFixed(2)}% of rolls`,
      `group ${entry.group}`,
      level ? `level ${level}` : "",
    ].filter(Boolean).join(" · ");
    row.append(formationNode(entry), share);
    rows.appendChild(row);
  }

  card.append(head, badges, rows);
  if (state.pinned && state.pinSub === 2 && spot.table === "land" && !Array.isArray(spot.alt)) {
    const same = document.createElement("p");
    same.className = "pin-hint";
    same.textContent = "Block 2 matches block 0.";
    card.appendChild(same);
  }
  return card;
}

function renderPinPanel() {
  const root = els.pinEncounterBody;
  if (!root || !els.pinEncounters) return;
  root.replaceChildren();
  const view = pinView();
  if (view) {
    els.pinEncounters.classList.toggle("sea", view.table === "sea");
    const coords = document.createElement("p");
    coords.className = "pin-coords mono";
    coords.textContent = `x ${view.x} · z ${view.z}`;

    const filters = document.createElement("div");
    filters.className = "enc-filters";
    const tables = document.createElement("div");
    tables.className = "enc-chip-row";
    const landCount = intersecting(state.data.spots, "land", view.x, view.z)
      .filter((spot) => !spot.full_map).length;
    const seaCount = intersecting(state.data.spots, "sea", view.x, view.z)
      .filter((spot) => !spot.full_map).length;
    tables.append(
      chipButton(`Land ${landCount}`, view.table === "land", "Slot 16. Used unless the map kind is 2.", () => {
        setPinFilter({ pinTable: "land" });
      }),
      chipButton(`Sea ${seaCount}`, view.table === "sea", "Slot 15. The field tick uses this only when map kind is 2.", () => {
        setPinFilter({ pinTable: "sea" });
      })
    );
    const walks = document.createElement("div");
    walks.className = "enc-chip-row";
    walks.append(chipButton(
      "Every box",
      state.pinWalk === "all",
      "Every exported region whose box contains the pin.",
      () => setPinFilter({ pinWalk: "all" })
    ));
    for (const walk of WALKS[view.table]) {
      walks.append(chipButton(
        walk.label,
        state.pinWalk === walk.id,
        walk.title,
        () => setPinFilter({ pinWalk: walk.id })
      ));
    }
    filters.append(tables, walks);
    if (view.showBlock) filters.appendChild(blockChips());
    const note = document.createElement("p");
    note.className = "pin-hint";
    note.textContent = view.table === "sea"
      ? "Sea is its own scan. Boxes are half-open: the far edge belongs to the next region."
      : "Land is its own scan. Boxes are half-open: the far edge belongs to the next region.";

    const list = document.createElement("div");
    if (!view.list.length) {
      const empty = document.createElement("p");
      empty.className = "pin-hint";
      empty.textContent = "No exported region contains this point.";
      list.appendChild(empty);
    } else {
      for (const spot of view.list) list.appendChild(renderSpotCard(spot, view.wins));
    }
    root.append(coords, filters, note, list);
    return;
  }

  const selected = spotByKey(state.selectedKey);
  if (selected && selected.kind === "encounter") {
    els.pinEncounters.classList.toggle("sea", selected.table === "sea");
    const note = document.createElement("p");
    note.className = "pin-hint";
    note.textContent = "Click the map to list every box that contains the pin.";
    const parts = [note];
    if (selected.table === "land" && Array.isArray(selected.alt)) parts.push(blockChips());
    parts.push(renderSpotCard(selected, null));
    root.append(...parts);
    return;
  }
  els.pinEncounters.classList.remove("sea");
  const hint = document.createElement("p");
  hint.className = "pin-hint";
  hint.textContent = "Click the map to list the encounter boxes that contain that point.";
  root.appendChild(hint);
}

function formationList(spot) {
  return spot.encounters
    .map((entry) => `${entry.formation} (${formatChance(entry.share)})`)
    .join(", ");
}

function metaFor(spot) {
  if (spot.kind === "city") {
    return `Zone ${spot.zone}`;
  }
  if (spot.kind === "encounter") {
    const place = spot.nearest ? `near ${spot.nearest}` : "open world";
    const shared = spot.same_box?.length
      ? ` · same box as region ${spot.same_box.join(", ")}`
      : "";
    return `${spot.table_label} · ${place}${shared}`;
  }
  return spot.nearest ? `Near ${spot.nearest}` : `Zone ${spot.zone}`;
}

function titleFor(spot) {
  if (spot.kind === "item" && spot.description) {
    return `${spot.name} — ${spot.description}`;
  }
  if (spot.kind === "encounter") {
    const shared = spot.same_box?.length
      ? ` — shares this box with region ${spot.same_box.join(", ")}; ` +
        "only one of the two tables applies on a given scan"
      : "";
    return `${spot.name} — ${formatChance(spot.chance)} base — ${formationList(spot)}${shared}`;
  }
  return spot.name;
}

function spotHaystack(spot) {
  const parts = [spot.name];
  if (spot.kind === "city") {
    parts.push("city", "location", `zone ${spot.zone}`);
  } else if (spot.kind === "encounter") {
    parts.push(
      "encounter",
      "region",
      spot.table_label,
      formatChance(spot.chance),
      spot.nearest || "",
      ...spot.encounters.flatMap((entry) => [
        entry.formation,
        `${entry.share}%`,
        `group ${entry.group}`,
      ])
    );
  } else {
    parts.push(
      "item",
      spot.nearest || "",
      spot.description || "",
      spot.category || "",
      `zone ${spot.zone}`
    );
  }
  return parts.join(" ").toLowerCase();
}

function filteredSpots() {
  const q = state.query;
  return state.data.spots.filter((spot) => {
    if (state.filter !== "all" && spot.kind !== state.filter) return false;
    return !q || spotHaystack(spot).includes(q);
  });
}

function renderList({ scrollSelected = false, preserveScroll = false } = {}) {
  if (!state.data) return;
  const visible = filteredSpots();
  const scrollTop = preserveScroll ? els.spotList.scrollTop : 0;
  const collapsible = state.filter === "all";
  const groups = collapsible
    ? [
        { kind: "city", label: "Cities" },
        { kind: "item", label: "Items" },
        { kind: "encounter", label: "Encounters" },
      ]
    : [{ kind: state.filter, label: KIND_LABELS[state.filter] }];

  els.spotList.innerHTML = "";
  const frag = document.createDocumentFragment();

  for (const group of groups) {
    const spots = visible.filter((spot) => spot.kind === group.kind);
    if (!spots.length) continue;

    const collapsed = collapsible && state.collapsed[group.kind];
    const header = document.createElement(collapsible ? "button" : "div");
    header.className = "list-section";
    if (collapsible) {
      header.type = "button";
      header.setAttribute("aria-expanded", String(!collapsed));
      header.title = collapsed
        ? `Expand ${group.label}`
        : `Collapse ${group.label}`;
      header.addEventListener("click", () => {
        state.collapsed[group.kind] = !state.collapsed[group.kind];
        renderList({ preserveScroll: true });
      });
    }

    const title = document.createElement("span");
    title.className = "section-title";
    if (collapsible) {
      const chevron = document.createElement("span");
      chevron.className = "section-chevron";
      chevron.textContent = collapsed ? "▸" : "▾";
      title.appendChild(chevron);
    }
    const label = document.createElement("span");
    label.textContent = group.label;
    title.appendChild(label);

    const count = document.createElement("span");
    count.className = "count mono";
    count.textContent = String(spots.length);
    header.append(title, count);
    frag.appendChild(header);

    if (collapsed) continue;

    for (const spot of spots) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `spot-item kind-${spot.kind}`;
      if (spot.key === state.selectedKey) {
        btn.classList.add("active");
      }
      btn.dataset.key = spot.key;
      btn.title = titleFor(spot);

      const dot = document.createElement("span");
      dot.className = "spot-dot";

      const copy = document.createElement("span");
      copy.className = "spot-copy";
      const title = document.createElement("span");
      title.className = "item-title";
      title.textContent = spot.name;
      if (spot.kind === "encounter") {
        const rate = document.createElement("span");
        rate.className = "region-rate mono";
        rate.textContent = ` (${formatChance(spot.chance)})`;
        rate.title = "Base chance per encounter check";
        title.appendChild(rate);
      }
      const meta = document.createElement("span");
      meta.className = "item-meta mono";
      meta.textContent = metaFor(spot);
      copy.append(title, meta);

      if (spot.kind === "encounter") {
        const formation = document.createElement("span");
        formation.className = "item-monsters";
        formation.textContent = formationList(spot);
        copy.appendChild(formation);

        const chance = document.createElement("span");
        chance.className = "spot-side mono";
        chance.textContent = `${spot.species_count} species`;
        chance.title = `${spot.species_count} unique monsters: ${spot.species.join(", ")}`;
        btn.append(dot, copy, chance);
      } else {
        btn.append(dot, copy);
      }
      btn.addEventListener("click", () => selectSpot(spot));
      frag.appendChild(btn);
    }
  }

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = state.query
      ? `No names match “${state.query}”.`
      : "No entries.";
    frag.appendChild(empty);
  }

  els.spotList.appendChild(frag);
  if (preserveScroll) {
    els.spotList.scrollTop = scrollTop;
  }

  if (scrollSelected && state.selectedKey) {
    const active = [...els.spotList.querySelectorAll(".spot-item")]
      .find((btn) => btn.dataset.key === state.selectedKey);
    if (active) {
      active.scrollIntoView({ block: "nearest" });
    }
  }
}

function updateHudMap() {
  const model = state.data.models[state.modelIndex];
  els.hudTitle.textContent = model.label;
  els.hudSub.textContent =
    `${state.data.counts.city} locations · ${state.data.counts.item} items · ` +
    `${state.data.counts.encounter} encounters` +
    (state.triangles ? ` · ${state.triangles.toLocaleString()} tris` : "");
}

function updateHudSpot(spot) {
  els.hudTitle.textContent = spot.name;
  if (spot.kind === "city") {
    els.hudSub.textContent = `Location · zone ${spot.zone} · x ${spot.x} z ${spot.z}`;
  } else if (spot.kind === "encounter") {
    const place = spot.nearest ? ` · near ${spot.nearest}` : " · open world";
    const shared = spot.same_box?.length
      ? ` · same box as region ${spot.same_box.join(", ")}`
      : "";
    els.hudSub.textContent =
      `${spot.table_label} encounter · ${formatChance(spot.chance)} base` +
      `${place}${shared} · ${formationList(spot)}`;
  } else {
    const near = spot.nearest ? ` · near ${spot.nearest}` : "";
    const desc = spot.description ? ` · ${spot.description}` : "";
    els.hudSub.textContent = `Item · zone ${spot.zone}${near}${desc}`;
  }
}

function startTween(toPos, toTarget, duration = 0.65) {
  state.focusTween = {
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPos,
    toTarget,
    t: 0,
    duration,
  };
}

function applyFocusTween(dt) {
  const tween = state.focusTween;
  if (!tween) return;
  tween.t = Math.min(1, tween.t + dt / tween.duration);
  const k = tween.t;
  const s = k * k * (3 - 2 * k);
  camera.position.lerpVectors(tween.fromPos, tween.toPos, s);
  controls.target.lerpVectors(tween.fromTarget, tween.toTarget, s);
  if (k >= 1) {
    state.focusTween = null;
  }
}

function setCameraRange(near, far, minDistance, maxDistance) {
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
}

function placeMarker(spot) {
  const world = spotWorld(spot);
  if (!world) return null;
  const color = spot.kind === "item"
    ? 0xffd166
    : spot.kind === "encounter"
      ? tableColor(spot.table)
      : 0x6aa6ff;
  markerRing.material.color.setHex(color);
  markerBeam.material.color.setHex(color);
  marker.position.copy(world);
  marker.position.y += 0.02;
  marker.visible = true;
  updateRegionOverlay(spot);
  return world;
}

function encounterDistance(spot, world) {
  if (!state.anchorNode) return FOCUS_DISTANCE.encounter;
  const corner = state.anchorNode.localToWorld(
    new THREE.Vector3(spot.glb_x1, 0, spot.glb_z1)
  );
  return Math.max(FOCUS_DISTANCE.encounter, world.distanceTo(corner) * 2.4);
}

function focusSpot(spot, instant = false) {
  const world = placeMarker(spot);
  if (!world) return;
  viewerControls.cancelSnap();

  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) {
    dir.set(0.55, 0.75, 0.85);
  }
  dir.normalize();

  const dist = spot.kind === "encounter"
    ? encounterDistance(spot, world)
    : (FOCUS_DISTANCE[spot.kind] || 2);
  const toPos = world.clone().addScaledVector(dir, dist);
  setCameraRange(
    Math.max(0.005, dist * 0.001),
    Math.max(2000, dist * 50),
    0.02,
    400
  );

  if (instant) {
    state.focusTween = null;
    camera.position.copy(toPos);
    controls.target.copy(world);
    controls.update();
  } else {
    startTween(toPos, world);
  }
}

function frameWholeMap(instant = false) {
  if (!state.root) return;
  viewerControls.cancelSnap();
  state.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(state.root);
  if (box.isEmpty()) return;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.5);
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.15;
  const dir = new THREE.Vector3(0.55, 0.75, 0.85).normalize();
  const toPos = center.clone().addScaledVector(dir, dist);

  setCameraRange(
    Math.max(0.01, dist * 0.001),
    Math.max(2000, dist * 20),
    maxDim * 0.0004,
    dist * 4
  );

  if (instant) {
    state.focusTween = null;
    camera.position.copy(toPos);
    controls.target.copy(center);
    controls.update();
  } else {
    startTween(toPos, center);
  }
}

function selectSpot(spot) {
  state.selectedKey = spot.key;
  state.pendingFocus = !state.root;
  renderList({ scrollSelected: true });
  updateHudSpot(spot);
  if (state.root) {
    focusSpot(spot);
  }
  if (state.pinned && spot.kind === "encounter") {
    const inside = spot.x0 <= state.pinned.x && state.pinned.x < spot.x1
      && spot.z0 <= state.pinned.z && state.pinned.z < spot.z1;
    if (inside) {
      state.pinTable = spot.table === "sea" ? "sea" : "land";
      state.pinWalk = "all";
      state.pinFocusKey = spot.key;
    }
  }
  renderPinPanel();
  if (spot.kind === "encounter") updateRegionOverlay(spot, true);
  if (state.pinned) showPinOutlines(spot.kind === "encounter" ? spot : null);
}

function clearSelection() {
  state.selectedKey = null;
  state.pendingFocus = false;
  marker.visible = false;
  detachRegionOverlay();
  if (!state.data) return;
  renderList();
  updateHudMap();
  renderPinPanel();
  if (state.pinned) applyPinOverlay();
}

function countTriangles(root) {
  let tris = 0;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const geometry = obj.geometry;
    const count = geometry.index ? geometry.index.count : geometry.attributes.position.count;
    tris += count / 3;
  });
  return Math.round(tris);
}

function disposeRoot(root) {
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      obj.geometry.dispose();
    }
  });
  displayManager.detachRoot();
}

function disposeModel() {
  detachRegionOverlay();
  if (state.root) {
    scene.remove(state.root);
    disposeRoot(state.root);
    state.root = null;
  }
  state.anchorNode = null;
  state.triangles = 0;
}

function disposeStaleScene(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry) obj.geometry.dispose();
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      if (!mat) continue;
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  });
}

async function loadModel(index, { initial = false } = {}) {
  const previousIndex = state.modelIndex;
  const hadRoot = Boolean(state.root);
  const token = ++state.loadToken;
  const model = state.data.models[index];
  state.modelIndex = index;
  updateModelButtons();
  setLoading(true, initial ? "Loading world map…" : `Loading ${model.short}…`);

  const source = state.modelSources[index];
  if (!source) {
    setLoading(false);
    return;
  }
  try {
    const gltf =
      source.type === "buffer"
        ? await gltfLoader.parseAsync(source.buffer, "")
        : await gltfLoader.loadAsync(source.url);
    if (token !== state.loadToken) {
      disposeStaleScene(gltf.scene);
      return;
    }

    disposeModel();
    state.root = gltf.scene;
    scene.add(state.root);
    state.root.updateMatrixWorld(true);

    state.anchorNode = state.root.getObjectByName(model.id) ||
      state.root.children[0] ||
      state.root;
    const itemSpots = state.data.spots.filter((spot) => spot.kind === "item");
    state.anchorNode.add(createFieldItemMarkers(itemSpots).group);
    displayManager.attachRoot(state.root);
    state.triangles = countTriangles(state.root);
    if (state.pointer && !state.pinned) state.rayDirty = true;

    const firstFrame = !state.hasFramed;
    state.hasFramed = true;
    const keepView = displayManager.display.keepCamera && !firstFrame;

    const spot = state.selectedKey ? spotByKey(state.selectedKey) : null;
    if (spot) {
      if (!keepView || state.pendingFocus) {
        focusSpot(spot, true);
      } else {
        placeMarker(spot);
      }
      updateHudSpot(spot);
    } else if (!keepView) {
      frameWholeMap(true);
      updateHudMap();
    } else {
      updateHudMap();
    }
    state.pendingFocus = false;
    if (state.pinned) applyPinOverlay();
  } catch (err) {
    if (token === state.loadToken) {
      console.error(err);
      if (hadRoot) {
        state.modelIndex = previousIndex;
      }
      els.hudTitle.textContent = "Could not load world map";
      els.hudSub.textContent = err.message;
    }
  } finally {
    if (token === state.loadToken) {
      setLoading(false);
      updateModelButtons();
    }
  }
}

function scaleProbeMarker(probeMarker) {
  if (!probeMarker.group.visible) return;
  const dist = camera.position.distanceTo(probeMarker.group.position);
  probeMarker.group.scale.setScalar(
    THREE.MathUtils.clamp(dist * 0.012, 0.5, 2.2)
  );
}

function updateMarkerPulse(now) {
  const phase = Math.sin(now * 0.004);
  if (regionOverlay.visible) {
    regionFillMaterial.opacity = 0.14 + phase * 0.04;
    regionEdgeMaterial.opacity = 0.75 + phase * 0.2;
  }
  scaleProbeMarker(cursorMarker);
  scaleProbeMarker(pinMarker);
  if (cursorMarker.group.visible) {
    cursorMarker.ring.material.opacity = 0.62 + phase * 0.25;
  }
  if (!marker.visible) return;
  markerRing.scale.setScalar(1 + phase * 0.1);
  markerRing.material.opacity = 0.72 + phase * 0.18;

  const dist = camera.position.distanceTo(marker.position);
  const scale = THREE.MathUtils.clamp(dist * 0.012, 0.6, 2.5);
  marker.scale.setScalar(scale);
}

let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  applyFocusTween(dt);
  viewerControls.update(dt);
  if (
    state.rayDirty &&
    state.pointer &&
    !state.pinned &&
    now - state.lastRaycast >= RAYCAST_INTERVAL_MS
  ) {
    state.rayDirty = false;
    state.lastRaycast = now;
    refreshHover();
  }
  updateMarkerPulse(now);
  renderer.render(scene, camera);
}

els.categoryTabs.addEventListener("click", (event) => {
  const btn = event.target.closest(".tab-btn");
  if (!btn) return;
  for (const other of els.categoryTabs.querySelectorAll(".tab-btn")) {
    other.classList.toggle("active", other === btn);
  }
  state.filter = btn.dataset.filter;
  renderList();
});

els.searchInput.addEventListener("input", () => {
  state.query = els.searchInput.value.trim().toLowerCase();
  // A new search should reveal its matches even if the sections were folded.
  if (state.query) {
    state.collapsed.city = false;
    state.collapsed.item = false;
    state.collapsed.encounter = false;
  }
  renderList();
});

els.searchInput.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  els.searchInput.value = "";
  state.query = "";
  renderList();
});

let pressOrigin = null;

els.canvas.addEventListener("pointerdown", (event) => {
  pressOrigin = event.button === 0
    ? { x: event.clientX, y: event.clientY }
    : null;
});

els.canvas.addEventListener("pointerup", (event) => {
  if (event.button !== 0 || !pressOrigin) return;
  const moved = Math.hypot(
    event.clientX - pressOrigin.x,
    event.clientY - pressOrigin.y
  );
  pressOrigin = null;
  // A left-drag orbits (or pans); only a click with almost no travel pins.
  if (moved > 5) return;
  const hits = pointerHits(event.clientX, event.clientY);
  if (!hits.length) return;
  const itemSpot = fieldItemSpotFromObject(hits[0].object);
  if (itemSpot) {
    selectSpot(itemSpot);
    return;
  }
  pinProbe(probeFromHit(hits[0]));
});

els.canvas.addEventListener("pointermove", (event) => {
  state.pointer = { x: event.clientX, y: event.clientY };
  if (!state.pinned) state.rayDirty = true;
});

// Listen on the viewport, not the canvas: moving onto the probe buttons must
// not wipe the readout the buttons act on.
els.viewport.addEventListener("pointerleave", () => {
  state.pointer = null;
  if (state.pinned) return;
  state.hover = null;
  showCursor(null);
  updateProbePanel();
});

els.probePinBtn.addEventListener("click", () => {
  if (state.pinned) {
    unpinProbe();
    return;
  }
  const probe = activeProbe();
  if (probe) pinProbe(probe);
});

els.probeGridBtn.addEventListener("click", () => {
  state.snapGrid = !state.snapGrid;
  els.probeGridBtn.classList.toggle("active", state.snapGrid);
  if (state.pinned) {
    pinProbe(makeProbe(state.pinned.raw));
  } else if (state.pointer) {
    state.rayDirty = true;
    refreshHover();
  }
  updateProbePanel();
});

els.probeCopyBtn.addEventListener("click", () => {
  const probe = activeProbe();
  if (probe) copyText(probeXyzText(probe), els.probeCopyBtn);
});

els.probeHexBtn.addEventListener("click", () => {
  const probe = activeProbe();
  if (probe) copyText(probeHexText(probe), els.probeHexBtn);
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (isTypingTarget(event.target)) return;
  if (state.pinned) {
    unpinProbe();
  } else {
    clearSelection();
  }
});

async function handleDiscSource(file, { storeDisc = false, sourceName } = {}) {
  const worldmaps = new Map();
  const { sessionModels, sourceName: cachedName } = await parseDiscToCache(file, {
    storeDisc,
    sourceName,
    onProgress: (message, ratio) => importModal.setProgress(message, ratio),
    onModel: async (result) => {
      if (result.meta.category === "worldmap") {
        worldmaps.set(result.id, result.bytes);
      }
    },
  });

  state.modelSources = state.data.models.map((model) => {
    const extracted = worldmaps.get(model.id) || sessionModels.get(model.id);
    return {
      type: "buffer",
      buffer: extracted || null,
      sourceName: cachedName,
    };
  });
  importModal.hide();
  await updateNotice.refresh();
  await loadModel(0, { initial: true });
}

async function handleDiscFile(file) {
  await handleDiscSource(file, { storeDisc: true });
}

const importModal = createImportModal(
  {
    modal: els.importModal,
    dropZone: els.discDropZone,
    fileInput: els.discFileInput,
    status: els.importStatus,
    statusText: els.importStatusText,
    progressText: els.importProgressText,
    progressBar: els.importProgressBar,
    error: els.importError,
  },
  { onFile: handleDiscFile }
);

const updateNotice = createCacheUpdateNotice({
  onUpdate: () => runUpdateFromCachedDisc(importModal, handleDiscSource),
});

async function init() {
  displayManager.syncFromDOM(els);
  animate(performance.now());
  try {
    state.data = await loadData();
    state.cities = state.data.spots.filter((spot) => spot.kind === "city");
    state.freeZones = (state.data.zones || []).filter((zone) => zone.flags === 0);
    document.title = state.data.title || "Wild Arms 2 — World Map";
    renderModelButtons();
    updateCounts();
    renderList();
    renderPinPanel();
    await updateNotice.refresh();

    const staticUrls = await detectStaticAssets(state.data.models);
    if (staticUrls) {
      state.modelSources = staticUrls.map((url) => ({ type: "url", url }));
      await loadModel(0, { initial: true });
      return;
    }

    const stored = await readStoredModels(
      state.data.models.map((model) => model.id)
    );
    if (stored) {
      state.modelSources = state.data.models.map((model) => {
        const record = stored.get(model.id);
        return {
          type: "buffer",
          buffer: record.bytes,
          sourceName: record.sourceName,
        };
      });
      await loadModel(0, { initial: true });
      return;
    }

    const storedDisc = await readSharedDisc();
    if (storedDisc) {
      els.hudTitle.textContent = "Preparing assets…";
      els.hudSub.textContent =
        "Rebuilding the world maps, stages, and models from the disc image saved in this browser.";
      importModal.show();
      const imported = await importModal.run(() =>
        handleDiscSource(storedDisc.bytes, {
          sourceName: storedDisc.name,
        })
      );
      if (imported) return;
      els.hudTitle.textContent = "Load a Wild Arms 2 disc";
      els.hudSub.textContent =
        "Drop or choose a game .bin file to extract both Filgaia maps in your browser.";
      updateModelButtons();
      return;
    }

    els.hudTitle.textContent = "Load a Wild Arms 2 disc";
    els.hudSub.textContent =
      "Drop or choose a game .bin file to extract both Filgaia maps in your browser.";
    updateModelButtons();
    importModal.show();
  } catch (err) {
    console.error(err);
    els.hudTitle.textContent = "Manifest load error";
    els.hudSub.textContent = err.message;
  }
}

init();
