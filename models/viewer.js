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
  detectStaticFile,
  readSharedDisc,
  readStoredModel,
} from "../js/storage.js";

const FPS = 30;
const STATIC_MANIFEST = "../assets/wa2/manifest.json";
const TITLE = "Wild Arms 2 — 3D Explorer";
const SUBTITLE = "BATL / STGMAP / OUTMAP";
const WALLPAPER_CATEGORIES = [
  { id: "worldmap", label: "World Maps" },
  { id: "stage", label: "3D Stages" },
  { id: "character", label: "Characters & Monsters" },
  { id: "large", label: "Large / Guardians" },
  { id: "arena", label: "Battle Arenas" },
];
const ITEM_KIND_COLORS = {
  chest: 0xffc636,
  crate: 0xff8a3d,
  crest_chest: 0x55d6ff,
  duplicator_chest: 0x7dff8a,
  special_arm_chest: 0xff5e8a,
};
const ITEM_KIND_LABELS = {
  chest: "Chest",
  crate: "Crate",
  crest_chest: "Crest Chest",
  duplicator_chest: "Duplicator Chest",
  special_arm_chest: "ARM Chest",
};
const STAGE_ROOT_SCALE = 0.01;
const ITEM_MARKER_LIFT = 0.45;

const state = {
  manifest: null,
  manifestBaseUrl: "",
  sourceMode: "",
  sessionModels: new Map(),
  filteredModels: [],
  activeCategory: "all",
  searchQuery: "",
  currentModelMeta: null,
  currentRoot: null,
  mixer: null,
  clips: [],
  activeAction: null,
  activeClipIndex: 0,
  playing: true,
  loop: true,
  speed: 1.0,
  loadToken: 0,
  cameraFramed: false,
  itemMarkerGroup: null,
  connectionHitboxGroup: null,
  connectionHitboxesByTarget: new Map(),
  selectedItemIndex: -1,
  roomEncounterData: null,
};

const els = {
  explorerTitle: document.getElementById("explorerTitle"),
  explorerSubtitle: document.getElementById("explorerSubtitle"),
  explorerNote: document.getElementById("explorerNote"),
  categoryTabs: document.getElementById("categoryTabs"),
  searchInput: document.getElementById("searchInput"),
  modelList: document.getElementById("modelList"),
  prevModelBtn: document.getElementById("prevModelBtn"),
  nextModelBtn: document.getElementById("nextModelBtn"),
  navCounter: document.getElementById("navCounter"),
  viewport: document.getElementById("viewport"),
  canvas: document.getElementById("glCanvas"),
  hudTitle: document.getElementById("hudTitle"),
  hudStats: document.getElementById("hudStats"),
  loadingBanner: document.getElementById("loadingBanner"),
  playPauseBtn: document.getElementById("playPauseBtn"),
  stepBackBtn: document.getElementById("stepBackBtn"),
  stepFwdBtn: document.getElementById("stepFwdBtn"),
  scrubber: document.getElementById("scrubber"),
  frameReadout: document.getElementById("frameReadout"),
  speedSlider: document.getElementById("speedSlider"),
  speedReadout: document.getElementById("speedReadout"),
  loopToggle: document.getElementById("loopToggle"),
  animList: document.getElementById("animList"),
  itemsSection: document.getElementById("itemsSection"),
  itemsList: document.getElementById("itemsList"),
  encountersSection: document.getElementById("encountersSection"),
  encountersList: document.getElementById("encountersList"),
  connectionsSection: document.getElementById("connectionsSection"),
  connectionsList: document.getElementById("connectionsList"),
  unlitToggle: document.getElementById("unlitToggle"),
  nearestToggle: document.getElementById("nearestToggle"),
  wireframeToggle: document.getElementById("wireframeToggle"),
  doubleSidedToggle: document.getElementById("doubleSidedToggle"),
  gridToggle: document.getElementById("gridToggle"),
  itemMarkersToggle: document.getElementById("itemMarkersToggle"),
  autoRotateToggle: document.getElementById("autoRotateToggle"),
  lookToggle: document.getElementById("lookToggle"),
  keepCameraToggle: document.getElementById("keepCameraToggle"),
  bgSwatches: document.getElementById("bgSwatches"),
  resetCamBtn: document.getElementById("resetCamBtn"),
  orbitModeBtn: document.getElementById("orbitModeBtn"),
  panModeBtn: document.getElementById("panModeBtn"),
  topBtn: document.getElementById("topBtn"),
  frontBtn: document.getElementById("frontBtn"),
  fitBtn: document.getElementById("fitBtn"),
  orientGizmo: document.getElementById("orientGizmo"),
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

const scene = new THREE.Scene();
scene.background = new THREE.Color("#12151e");

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
camera.position.set(4, 3, 6);

const gridHelper = new THREE.GridHelper(20, 20, 0x3a435c, 0x242938);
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
  onReset: () => {
    if (state.currentRoot) autoFrameCamera(state.currentRoot);
  },
});
const controls = viewerControls.controls;

const displayManager = createDisplayManager({
  scene,
  controls,
  gridHelper,
  viewerControls,
});
displayManager.bindUI(els);
els.resetCamBtn.addEventListener("click", () => {
  if (state.currentRoot) autoFrameCamera(state.currentRoot);
});

const hemiLight = new THREE.HemisphereLight(0xffffff, 0x3b4258, 1.35);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
dirLight.position.set(8, 14, 10);
scene.add(dirLight);
const backLight = new THREE.DirectionalLight(0xaec8ff, 0.55);
backLight.position.set(-8, 6, -10);
scene.add(backLight);

const gltfLoader = new GLTFLoader();
const clock = new THREE.Clock();
let roomEncounterDataPromise = null;

function loadRoomEncounterData() {
  if (!roomEncounterDataPromise) {
    roomEncounterDataPromise = fetch(
      new URL("../models/data/room_encounters.json", import.meta.url),
      { cache: "no-store" }
    )
      .then((resp) => (resp.ok ? resp.json() : null))
      .catch(() => null);
  }
  return roomEncounterDataPromise;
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

function stageWorldPosition(xyz) {
  const [x, y, z] = xyz || [0, 0, 0];
  return new THREE.Vector3(
    x * STAGE_ROOT_SCALE,
    -y * STAGE_ROOT_SCALE,
    -z * STAGE_ROOT_SCALE
  );
}

function itemWorldPosition(item) {
  return stageWorldPosition(item.xyz);
}

function itemDisplayName(item) {
  if (item.arm_name) return item.arm_name;
  if (item.item_name) return item.item_name;
  if (item.item_id != null) return `Item #${item.item_id}`;
  return "Reward";
}

function disposeConnectionHitboxes() {
  if (!state.connectionHitboxGroup) return;
  scene.remove(state.connectionHitboxGroup);
  state.connectionHitboxGroup.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const materials = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const mat of materials) mat.dispose();
  });
  state.connectionHitboxGroup = null;
  state.connectionHitboxesByTarget = new Map();
}

// Slot 2 hitboxes use 255 as a full 256-unit tiled boundary wall.
function hitboxExtent(value) {
  return value === 255 ? 256 : value;
}

function makeHitboxBox(size) {
  const [sx, sy, sz] = size;
  const geometry = new THREE.BoxGeometry(
    hitboxExtent(sx) * STAGE_ROOT_SCALE,
    hitboxExtent(sy) * STAGE_ROOT_SCALE,
    hitboxExtent(sz) * STAGE_ROOT_SCALE
  );
  const fill = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.18,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  fill.renderOrder = 20;
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry),
    new THREE.LineBasicMaterial({
      color: 0xffd166,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    })
  );
  edges.renderOrder = 21;
  const box = new THREE.Group();
  box.add(fill, edges);
  return box;
}

function renderConnectionHitboxes(meta) {
  disposeConnectionHitboxes();
  const connections = (meta.room_connections && meta.room_connections.outgoing_connections) || [];
  const group = new THREE.Group();
  group.name = "room_connection_hitboxes";
  for (const conn of connections) {
    if (!conn.source_trigger_xyz || !conn.hitbox_size_xyz) continue;
    for (const targetId of conn.dest_model_ids || []) {
      if (targetId === meta.id) continue;
      let targetGroup = state.connectionHitboxesByTarget.get(targetId);
      if (!targetGroup) {
        targetGroup = new THREE.Group();
        targetGroup.visible = false;
        state.connectionHitboxesByTarget.set(targetId, targetGroup);
        group.add(targetGroup);
      }
      const box = makeHitboxBox(conn.hitbox_size_xyz);
      box.position.copy(stageWorldPosition(conn.source_trigger_xyz));
      targetGroup.add(box);
    }
  }
  state.connectionHitboxGroup = group;
  scene.add(group);
}

function highlightConnectionHitboxes(targetId) {
  for (const [id, targetGroup] of state.connectionHitboxesByTarget) {
    targetGroup.visible = id === targetId;
  }
}

function disposeItemMarkers() {
  if (!state.itemMarkerGroup) return;
  scene.remove(state.itemMarkerGroup);
  state.itemMarkerGroup.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const materials = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const mat of materials) mat.dispose();
  });
  state.itemMarkerGroup = null;
  state.selectedItemIndex = -1;
}

function setSelectedItem(index) {
  state.selectedItemIndex = index;
  if (state.itemMarkerGroup) {
    for (const child of state.itemMarkerGroup.children) {
      if (child.userData.itemIndex == null) continue;
      const selected = child.userData.itemIndex === index;
      child.scale.setScalar(selected ? 1.4 : 1);
    }
  }
  for (const btn of els.itemsList.querySelectorAll(".item-btn")) {
    btn.classList.toggle("active", Number(btn.dataset.itemIndex) === index);
  }
}

function focusItem(index, items) {
  const item = items[index];
  if (!item) return;
  setSelectedItem(index);
  const world = itemWorldPosition(item);
  world.y += ITEM_MARKER_LIFT;
  const offset = camera.position.clone().sub(controls.target);
  if (offset.lengthSq() < 1e-8) offset.set(0.65, 0.45, 1.0);
  offset.normalize().multiplyScalar(2.4);
  controls.target.copy(world);
  camera.position.copy(world).add(offset);
  controls.update();
}

function renderItemMarkers(meta) {
  disposeItemMarkers();
  const items = (meta.room_connections && meta.room_connections.items) || [];
  if (!items.length) return;
  const group = new THREE.Group();
  group.name = "room_item_markers";
  items.forEach((item, index) => {
    const kind = item.container_kind || "chest";
    const color = ITEM_KIND_COLORS[kind] ?? ITEM_KIND_COLORS.chest;
    const marker = new THREE.Group();
    marker.position.copy(itemWorldPosition(item));
    marker.userData.itemIndex = index;

    const diamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.13, 0),
      new THREE.MeshBasicMaterial({ color })
    );
    diamond.position.y = ITEM_MARKER_LIFT;
    diamond.scale.y = 1.35;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.018, 6, 20),
      new THREE.MeshBasicMaterial({ color })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02;
    marker.add(diamond, ring);
    group.add(marker);
  });
  if (els.itemMarkersToggle) group.visible = els.itemMarkersToggle.checked;
  state.itemMarkerGroup = group;
  scene.add(group);
}

function renderItemsList(meta) {
  if (!els.itemsSection || !els.itemsList) return;
  const items = (meta.room_connections && meta.room_connections.items) || [];
  els.itemsList.innerHTML = "";
  if (!items.length) {
    els.itemsSection.classList.add("hidden");
    return;
  }
  els.itemsSection.classList.remove("hidden");
  items.forEach((item, index) => {
    const kind = item.container_kind || "chest";
    const label = ITEM_KIND_LABELS[kind] || kind;
    const xyz = item.xyz || [0, 0, 0];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "anim-btn item-btn";
    btn.dataset.itemIndex = String(index);
    if (index === state.selectedItemIndex) btn.classList.add("active");
    btn.title =
      `${label} · zone ${item.zone_index} · ` +
      `x ${xyz[0]} y ${xyz[1]} z ${xyz[2]}` +
      (item.arm_owner ? ` · ${item.arm_owner}` : "");
    const dot = document.createElement("span");
    dot.className = "item-dot";
    const color = ITEM_KIND_COLORS[kind] ?? ITEM_KIND_COLORS.chest;
    dot.style.background = `#${color.toString(16).padStart(6, "0")}`;
    const name = document.createElement("span");
    name.className = "item-name";
    name.textContent = itemDisplayName(item);
    const metaSpan = document.createElement("span");
    metaSpan.className = "mono item-kind";
    metaSpan.textContent = `${label} · z${item.zone_index}`;
    btn.append(dot, name, metaSpan);
    btn.addEventListener("click", () => focusItem(index, items));
    els.itemsList.appendChild(btn);
  });
}

function formatChance(value) {
  const digits = value < 1 ? 2 : 1;
  return `${Number(value.toFixed(digits))}%`;
}

function collectEncounterTables(meta) {
  const rc = meta.room_connections || {};
  let tables = [];
  if (rc.encounter_tables && rc.encounter_tables.length) {
    tables = rc.encounter_tables;
  } else if (state.roomEncounterData && state.roomEncounterData.stages) {
    const tocs = [meta.toc_index, ...(meta.duplicate_tocs || [])];
    for (const toc of tocs) {
      const stage = state.roomEncounterData.stages[String(toc)];
      for (const rec of stage?.records || []) {
        tables.push({ stage_toc: toc, ...rec });
      }
    }
  }
  const unique = [];
  const seen = new Set();
  for (const rec of tables) {
    const sig = JSON.stringify([rec.gate, rec.meter, rec.slots]);
    if (seen.has(sig)) continue;
    seen.add(sig);
    unique.push(rec);
  }
  return unique;
}

function buildEncounterFormations(rec) {
  const slots = rec.slots || [];
  const totalWeight = slots.reduce((sum, slot) => sum + (slot.weight || 0), 0);
  if (!totalWeight) return { totalWeight: 0, formations: [] };
  const totals = new Map();
  for (const slot of slots) {
    const counts = new Map();
    for (const id of slot.ids || []) {
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    for (const [id, count] of counts) {
      const share = (slot.weight / totalWeight) * (count / 11) * 100;
      totals.set(id, (totals.get(id) || 0) + share);
    }
  }
  const groups = state.roomEncounterData?.groups || {};
  const formations = [...totals.entries()]
    .map(([group, share]) => ({
      group,
      share,
      formation:
        group === 0
          ? "no encounter"
          : groups[String(group)]?.formation || `Group ${group}`,
    }))
    .sort((a, b) => b.share - a.share || a.group - b.group);
  return { totalWeight, formations };
}

function renderEncountersList(meta) {
  if (!els.encountersSection || !els.encountersList) return;
  const tables = collectEncounterTables(meta);
  els.encountersList.innerHTML = "";
  if (!tables.length) {
    els.encountersSection.classList.add("hidden");
    return;
  }
  els.encountersSection.classList.remove("hidden");
  const tocCounts = new Map();
  for (const rec of tables) {
    tocCounts.set(rec.stage_toc, (tocCounts.get(rec.stage_toc) || 0) + 1);
  }
  const showLabels = tables.length > 1;
  for (const rec of tables) {
    const block = document.createElement("div");
    block.className = "encounter-block";

    const head = document.createElement("div");
    head.className = "encounter-head";
    const label = document.createElement("span");
    label.className = "encounter-label";
    if (showLabels) {
      const suffix =
        (tocCounts.get(rec.stage_toc) || 0) > 1
          ? ` · record ${rec.record_index}`
          : "";
      label.textContent = `TOC #${rec.stage_toc}${suffix}`;
    }
    head.appendChild(label);

    const { totalWeight, formations } = buildEncounterFormations(rec);
    const gate = rec.gate ?? 0;
    const chance = rec.chance_percent ?? (rec.meter || 0) * 0.5;
    if (totalWeight > 0 && gate >= 0) {
      const base = document.createElement("span");
      base.className = "mono encounter-base";
      base.textContent = `${formatChance(chance)} base`;
      base.title = `Base chance per encounter check (meter byte ${rec.meter} * 5 / 10)`;
      head.appendChild(base);
      block.appendChild(head);
      for (const entry of formations) {
        const row = document.createElement("div");
        row.className = "encounter-row";
        const name = document.createElement("span");
        name.className = "encounter-name";
        name.textContent = entry.formation;
        const share = document.createElement("span");
        share.className = "mono encounter-share";
        share.textContent = formatChance(entry.share);
        share.title = `${entry.share.toFixed(2)}% of encounter rolls · group ${entry.group}`;
        row.append(name, share);
        block.appendChild(row);
      }
    } else {
      block.appendChild(head);
      const note = document.createElement("div");
      note.className = "encounter-note";
      note.textContent =
        totalWeight > 0 && gate < 0
          ? "No random encounters (gate -1)"
          : "No random encounters";
      block.appendChild(note);
    }
    els.encountersList.appendChild(block);
  }
}

function disposeCurrentModel() {
  if (state.mixer) {
    state.mixer.stopAllAction();
    if (state.currentRoot) {
      state.mixer.uncacheRoot(state.currentRoot);
    }
    state.mixer = null;
  }
  state.activeAction = null;
  state.clips = [];
  disposeConnectionHitboxes();
  disposeItemMarkers();

  if (state.currentRoot) {
    scene.remove(state.currentRoot);
    state.currentRoot.traverse((obj) => {
      if (obj.isMesh && obj.geometry) obj.geometry.dispose();
    });
    displayManager.detachRoot();
    state.currentRoot = null;
  }
}

// Recenter the orbit target on the model and place the eye along dir at the
// distance that fits the bounds in view. A missing box still needs a usable
// target, so fall back to the origin at the default eye distance.
function frameCamera(object, dir) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) {
    controls.target.set(0, 0, 0);
    camera.position.copy(controls.target).addScaledVector(dir, 8);
    controls.update();
    return;
  }
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  const maxDim = Math.max(size.x, size.y, size.z, 0.25);
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.6;

  camera.near = Math.max(0.01, dist * 0.005);
  camera.far = Math.max(2000, dist * 30);
  camera.updateProjectionMatrix();

  controls.minDistance = maxDim * 0.015;
  controls.maxDistance = dist * 8;

  camera.position.copy(center).addScaledVector(dir, dist);
  controls.target.copy(center);
  controls.update();
}

function autoFrameCamera(object) {
  const isWorldmap = state.currentModelMeta?.category === "worldmap";
  const dir = (
    isWorldmap ? new THREE.Vector3(0.55, 0.75, 0.85) : new THREE.Vector3(0.65, 0.45, 1.0)
  ).normalize();
  frameCamera(object, dir);
}

// Model swaps recenter and refit the new bounds like the default framing, but
// reuse the current eye direction so the view angle stays put for comparison.
function keepCameraView(object) {
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) {
    dir.set(0.65, 0.45, 1.0);
  }
  frameCamera(object, dir.normalize());
}

function selectAnimation(clipIdx) {
  state.activeClipIndex = clipIdx;
  if (state.mixer) {
    state.mixer.stopAllAction();
  }
  state.activeAction = null;

  if (clipIdx >= 0 && state.mixer && state.clips[clipIdx]) {
    const clip = state.clips[clipIdx];
    const action = state.mixer.clipAction(clip);
    action.setLoop(state.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = !state.loop;
    action.reset();
    action.play();
    action.paused = !state.playing;
    state.activeAction = action;
  } else if (state.currentRoot) {
    // Apply rest pose by letting clip 0 frame 0 stand when no action runs.
    if (state.mixer && state.clips.length > 0) {
      const action = state.mixer.clipAction(state.clips[0]);
      action.reset();
      action.play();
      action.time = 0;
      state.mixer.update(0);
      action.paused = true;
      state.activeAction = action;
    }
  }

  renderAnimList();
  updateTimelineUI();
}

function renderAnimList() {
  const meta = state.currentModelMeta;
  const anims = (meta && meta.animations) || [];
  els.animList.innerHTML = "";

  const restBtn = document.createElement("button");
  restBtn.className = "anim-btn" + (state.activeClipIndex === -1 ? " active" : "");
  restBtn.innerHTML = `<span>Rest Pose (Frame 0)</span><span class="mono">static</span>`;
  restBtn.addEventListener("click", () => {
    state.playing = false;
    selectAnimation(-1);
  });
  els.animList.appendChild(restBtn);

  anims.forEach((a, i) => {
    const btn = document.createElement("button");
    btn.className = "anim-btn" + (state.activeClipIndex === i ? " active" : "");
    btn.innerHTML = `<span>${a.name}</span><span class="mono">${a.frames}f</span>`;
    btn.addEventListener("click", () => {
      state.playing = true;
      selectAnimation(i);
    });
    els.animList.appendChild(btn);
  });
}

function renderConnectionsList() {
  if (!els.connectionsSection || !els.connectionsList) return;
  const meta = state.currentModelMeta;
  const rc = meta && meta.room_connections;
  els.connectionsList.innerHTML = "";
  if (!rc || !state.manifest) {
    els.connectionsSection.classList.add("hidden");
    return;
  }

  const byId = new Map((state.manifest.models || []).map((m) => [m.id, m]));
  const modeByDest = new Map();
  for (const c of rc.outgoing_connections || []) {
    for (const did of c.dest_model_ids || []) {
      if (!modeByDest.has(did)) modeByDest.set(did, c.trigger_mode || "warp");
    }
  }

  const outIds = (rc.connected_models && rc.connected_models.outgoing) || [];
  const inIds = (rc.connected_models && rc.connected_models.incoming) || [];
  const allIds = [...new Set([...outIds, ...inIds])].filter(
    (id) => id !== meta.id && byId.has(id)
  );
  if (!allIds.length) {
    els.connectionsSection.classList.add("hidden");
    return;
  }

  els.connectionsSection.classList.remove("hidden");
  for (const targetId of allIds) {
    const targetMeta = byId.get(targetId);
    const isOut = outIds.includes(targetId);
    const isIn = inIds.includes(targetId);
    const arrow = isOut && isIn ? "↔" : isOut ? "→" : "←";
    const mode = modeByDest.get(targetId) || (isIn ? "in" : "warp");
    const btn = document.createElement("button");
    btn.className = "anim-btn";
    const titleSpan = document.createElement("span");
    titleSpan.textContent = `${arrow} ${targetMeta.label}`;
    const modeSpan = document.createElement("span");
    modeSpan.className = "mono";
    modeSpan.textContent = mode;
    btn.append(titleSpan, modeSpan);
    const highlight = () => highlightConnectionHitboxes(targetId);
    const clearHighlight = () => highlightConnectionHitboxes(null);
    btn.addEventListener("mouseenter", highlight);
    btn.addEventListener("mouseleave", clearHighlight);
    btn.addEventListener("focus", highlight);
    btn.addEventListener("blur", clearHighlight);
    btn.addEventListener("click", () => loadModel(targetMeta));
    els.connectionsList.appendChild(btn);
  }
}

function updateTimelineUI() {
  const hasClips = state.clips.length > 0 && state.activeClipIndex >= 0;
  els.playPauseBtn.disabled = !hasClips;
  els.stepBackBtn.disabled = !hasClips;
  els.stepFwdBtn.disabled = !hasClips;
  els.scrubber.disabled = !hasClips;
  els.playPauseBtn.innerHTML = state.playing && hasClips ? "&#10074;&#10074;" : "&#9654;";

  if (!hasClips || !state.activeAction) {
    els.scrubber.value = "0";
    els.frameReadout.textContent = "0 / 0";
    return;
  }

  const clip = state.activeAction.getClip();
  const metaAnim = state.currentModelMeta?.animations[state.activeClipIndex];
  const totalFrames = metaAnim ? metaAnim.frames : Math.max(1, Math.round(clip.duration * FPS));
  const dur = Math.max(clip.duration, 1 / FPS);
  const frac = Math.min(1, Math.max(0, state.activeAction.time / dur));
  const curFrame = Math.min(totalFrames - 1, Math.floor(state.activeAction.time * FPS + 1e-4));

  els.scrubber.value = frac.toFixed(4);
  els.frameReadout.textContent = `${curFrame + 1} / ${totalFrames}`;
}

async function loadModel(meta) {
  const token = ++state.loadToken;
  state.currentModelMeta = meta;
  window.location.hash = `model=${encodeURIComponent(meta.id)}`;

  renderModelList();
  els.loadingBanner.classList.remove("hidden");

  try {
    let gltf;
    if (state.sourceMode === "assets") {
      const modelUrl = new URL(meta.file, state.manifestBaseUrl).href;
      gltf = await gltfLoader.loadAsync(modelUrl);
    } else {
      let buffer = state.sessionModels.get(meta.id) || null;
      if (!buffer) {
        const record = await readStoredModel(meta.id);
        if (!record) {
          throw new Error(`Cached model ${meta.id} was not found in IndexedDB.`);
        }
        buffer = record.bytes;
      }
      gltf = await gltfLoader.parseAsync(buffer, "");
    }
    if (token !== state.loadToken) {
      disposeStaleScene(gltf.scene);
      return;
    }

    disposeCurrentModel();
    state.currentRoot = gltf.scene;
    scene.add(state.currentRoot);
    displayManager.attachRoot(state.currentRoot);

    state.clips = gltf.animations || [];
    if (state.clips.length > 0) {
      state.mixer = new THREE.AnimationMixer(state.currentRoot);
      state.playing = true;
      selectAnimation(0);
      state.mixer.update(0);
    } else {
      state.activeClipIndex = -1;
      state.playing = false;
      renderAnimList();
      updateTimelineUI();
    }
    renderConnectionHitboxes(meta);
    renderConnectionsList();
    renderEncountersList(meta);
    renderItemMarkers(meta);
    renderItemsList(meta);

    if (displayManager.display.keepCamera && state.cameraFramed) {
      keepCameraView(state.currentRoot);
    } else {
      autoFrameCamera(state.currentRoot);
      state.cameraFramed = true;
    }

    els.hudTitle.textContent = `${meta.label} (${meta.id})`;
    const kb = ((meta.size_bytes || 0) / 1024).toFixed(1);
    const extraParts = [];
    if (meta.source) extraParts.push(meta.source);
    if (meta.texture_file) extraParts.push(meta.texture_file);
    if (meta.grid) extraParts.push(meta.grid);
    if (meta.source_discs && meta.source_discs.length) {
      extraParts.push(`discs: ${meta.source_discs.join("+")}`);
    }
    if (meta.alias_names && meta.alias_names.length) {
      extraParts.push(`also: ${meta.alias_names.join(", ")}`);
    }
    if (meta.duplicate_tocs && meta.duplicate_tocs.length) {
      extraParts.push(`also #${meta.duplicate_tocs.join(", ")}`);
    }
    const rc = meta.room_connections;
    if (rc) {
      if (rc.event_images && rc.event_images.length) {
        extraParts.push(`evt: #${rc.event_images.join(", #")}`);
      }
      const bgmTracks = (rc.soundtrack && rc.soundtrack.bgm_tracks) || [];
      const bgmTocs = (rc.soundtrack && rc.soundtrack.bgm_tocs) || [];
      if (bgmTracks.length) {
        const stems = [...new Set(bgmTracks.map((t) => t.extracted_stem))];
        extraParts.push(`BGM: ${stems.join(", ")}`);
      } else if (bgmTocs.length) {
        extraParts.push(`BGM TOC: #${bgmTocs.join(", #")}`);
      }
      if (rc.items && rc.items.length) {
        const itemNames = rc.items
          .map((it) => it.arm_name || it.item_name)
          .filter(Boolean);
        if (itemNames.length) extraParts.push(`items: ${itemNames.join(", ")}`);
      }
    }
    const head = [];
    if (meta.toc_index != null && !meta.source) head.push(`TOC #${meta.toc_index}`);
    else if (meta.toc_index != null) head.push(`#${meta.toc_index}`);
    if (meta.category) head.push(meta.category);
    const anims = meta.animations || [];
    els.hudStats.textContent =
      `${head.join(" | ")} | ${meta.parts} parts | ` +
      `${(meta.triangles || 0).toLocaleString()} tris | ${meta.textures || 0} tex | ` +
      `${anims.length} anims | ${kb} KB` +
      (extraParts.length ? ` | ${extraParts.join(" | ")}` : "");
  } catch (err) {
    if (token === state.loadToken) {
      els.hudTitle.textContent = `Error loading ${meta.id}`;
      els.hudStats.textContent = err.message;
    }
  } finally {
    if (token === state.loadToken) {
      els.loadingBanner.classList.add("hidden");
    }
  }
}

function applyFilter() {
  if (!state.manifest) return;
  const q = state.searchQuery.trim().toLowerCase();
  state.filteredModels = (state.manifest.models || []).filter((m) => {
    if (state.activeCategory !== "all" && m.category !== state.activeCategory) {
      return false;
    }
    if (!q) return true;
    return (
      m.id.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      (m.area_name && m.area_name.toLowerCase().includes(q)) ||
      String(m.toc_index).includes(q) ||
      (m.monster_id != null && String(m.monster_id).includes(q)) ||
      (m.alias_names || []).some((n) => n.toLowerCase().includes(q)) ||
      (m.room_connections?.items || []).some((it) =>
        (it.arm_name || it.item_name || "").toLowerCase().includes(q)
      )
    );
  });
  renderModelList();
}

function renderModelList() {
  els.modelList.innerHTML = "";
  const curId = state.currentModelMeta?.id;
  let activeIdx = -1;
  let activeBtn = null;
  const frag = document.createDocumentFragment();

  state.filteredModels.forEach((m, idx) => {
    const isActive = m.id === curId;
    if (isActive) activeIdx = idx;
    const btn = document.createElement("button");
    btn.className = "model-item" + (isActive ? " active" : "");
    const animCount = (m.animations || []).length;
    const metaText = animCount
      ? `${m.parts}p / ${animCount}a`
      : `${(m.triangles || 0).toLocaleString()} tris`;
    btn.innerHTML =
      `<span class="item-title">${m.label}</span>` +
      `<span class="item-meta mono">${metaText}</span>`;
    btn.addEventListener("click", () => loadModel(m));
    frag.appendChild(btn);
    if (isActive) activeBtn = btn;
  });
  els.modelList.appendChild(frag);
  if (activeBtn) {
    activeBtn.scrollIntoView({ block: "nearest" });
  }

  const total = state.filteredModels.length;
  els.navCounter.textContent = total ? `${activeIdx >= 0 ? activeIdx + 1 : 0} / ${total}` : "0 / 0";
  els.prevModelBtn.disabled = activeIdx <= 0;
  els.nextModelBtn.disabled = activeIdx < 0 || activeIdx >= total - 1;
}

function stepCurrentModel(delta) {
  const total = state.filteredModels.length;
  if (!total) return;
  const idx = state.filteredModels.findIndex((m) => m.id === state.currentModelMeta?.id);
  const next = idx < 0 ? 0 : Math.min(total - 1, Math.max(0, idx + delta));
  loadModel(state.filteredModels[next]);
}

function stepAnimationFrame(delta) {
  if (!state.activeAction || !state.mixer) return;
  state.playing = false;
  state.activeAction.paused = true;
  const clip = state.activeAction.getClip();
  const dur = Math.max(clip.duration, 1 / FPS);
  let nextTime = state.activeAction.time + delta / FPS;
  if (nextTime < 0) nextTime = Math.max(0, dur - 1 / FPS);
  if (nextTime >= dur) nextTime = 0;
  state.activeAction.time = nextTime;
  state.mixer.update(0);
  updateTimelineUI();
}

function renderCategoryTabs(data) {
  const defined = data.categories?.length ? data.categories : WALLPAPER_CATEGORIES;
  const cats = [{ id: "all", label: "All" }].concat(
    defined.filter((cat) => (data.counts?.[cat.id] ?? 0) > 0)
  );
  els.categoryTabs.innerHTML = "";
  for (const cat of cats) {
    const btn = document.createElement("button");
    btn.className = "tab-btn" + (state.activeCategory === cat.id ? " active" : "");
    btn.dataset.cat = cat.id;
    const count = cat.id === "all"
      ? (data.total_models ?? data.models.length)
      : (data.counts?.[cat.id] ?? 0);
    btn.append(document.createTextNode(`${cat.label} `));
    const badge = document.createElement("span");
    badge.className = "count";
    badge.textContent = String(count);
    btn.append(badge);
    els.categoryTabs.appendChild(btn);
  }
}

function applyManifestChrome(data) {
  const title = data.title || TITLE;
  const subtitle = data.subtitle || SUBTITLE;
  document.title = title;
  els.explorerTitle.textContent = title;
  els.explorerSubtitle.textContent = subtitle;
  els.explorerNote.textContent = data.note || "";
  els.explorerNote.classList.toggle("hidden", !data.note);
}

// UI event bindings
els.categoryTabs.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-btn");
  if (!btn) return;
  for (const b of els.categoryTabs.querySelectorAll(".tab-btn")) {
    b.classList.toggle("active", b === btn);
  }
  state.activeCategory = btn.dataset.cat;
  applyFilter();
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  applyFilter();
});

if (els.itemMarkersToggle) {
  els.itemMarkersToggle.addEventListener("change", () => {
    if (state.itemMarkerGroup) {
      state.itemMarkerGroup.visible = els.itemMarkersToggle.checked;
    }
  });
}

els.prevModelBtn.addEventListener("click", () => stepCurrentModel(-1));
els.nextModelBtn.addEventListener("click", () => stepCurrentModel(1));

els.playPauseBtn.addEventListener("click", () => {
  if (!state.activeAction) return;
  state.playing = !state.playing;
  state.activeAction.paused = !state.playing;
  updateTimelineUI();
});
els.stepBackBtn.addEventListener("click", () => stepAnimationFrame(-1));
els.stepFwdBtn.addEventListener("click", () => stepAnimationFrame(1));
els.scrubber.addEventListener("input", () => {
  if (!state.activeAction || !state.mixer) return;
  state.playing = false;
  state.activeAction.paused = true;
  const clip = state.activeAction.getClip();
  state.activeAction.time = parseFloat(els.scrubber.value) * clip.duration;
  state.mixer.update(0);
  updateTimelineUI();
});

els.speedSlider.addEventListener("input", () => {
  state.speed = parseFloat(els.speedSlider.value);
  els.speedReadout.textContent = `${state.speed.toFixed(1)}x`;
});

els.loopToggle.addEventListener("change", () => {
  state.loop = els.loopToggle.checked;
  if (state.activeAction) {
    state.activeAction.setLoop(state.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    state.activeAction.clampWhenFinished = !state.loop;
  }
});

function syncPlaybackUI() {
  state.loop = els.loopToggle.checked;
  state.speed = parseFloat(els.speedSlider.value) || 1;
  els.speedReadout.textContent = `${state.speed.toFixed(1)}x`;
}

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  if (e.repeat) return;
  if (e.code === "Space") {
    e.preventDefault();
    els.playPauseBtn.click();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    stepCurrentModel(-1);
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    stepCurrentModel(1);
  } else if (e.key === ",") {
    stepAnimationFrame(-1);
  } else if (e.key === ".") {
    stepAnimationFrame(1);
  }
});

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (state.mixer && state.playing && state.activeClipIndex >= 0) {
    state.mixer.update(dt * state.speed);
    updateTimelineUI();
  }
  viewerControls.update(dt);
  renderer.render(scene, camera);
}

async function loadManifestAt(url) {
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed to load manifest at ${url} (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  const resolved = new URL(url, window.location.href);
  const base = resolved.href.substring(0, resolved.href.lastIndexOf("/") + 1);
  return { data, base };
}

async function activateManifest(data, base, sourceMode) {
  state.manifest = data;
  state.manifestBaseUrl = base;
  state.sourceMode = sourceMode;
  state.activeCategory = "all";
  state.currentModelMeta = null;
  state.searchQuery = "";
  els.searchInput.value = "";
  applyManifestChrome(data);
  renderCategoryTabs(data);
  applyFilter();

  const hashMatch = window.location.hash.match(/model=([^&]+)/);
  const wantedId = hashMatch ? decodeURIComponent(hashMatch[1]) : null;
  const preferred = data.default_category;
  const initial =
    (wantedId && data.models.find((m) => m.id === wantedId)) ||
    (preferred && data.models.find((m) => m.category === preferred)) ||
    data.models.find((m) => m.category === "worldmap") ||
    data.models.find((m) => m.category === "character") ||
    data.models[0];
  if (initial) {
    await loadModel(initial);
  } else {
    els.hudTitle.textContent = "No models found in manifest";
    els.hudStats.textContent = "";
  }
}

async function handleDiscSource(file, { storeDisc = false, sourceName } = {}) {
  const { manifest, sessionModels } = await parseDiscToCache(file, {
    storeDisc,
    sourceName,
    onProgress: (message, ratio) => importModal.setProgress(message, ratio),
  });
  state.sessionModels = sessionModels;
  importModal.hide();
  await updateNotice.refresh();
  await activateManifest(manifest, "", "indexeddb");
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

function setUploadPrompt() {
  els.hudTitle.textContent = "Load a Wild Arms 2 disc";
  els.hudStats.textContent =
    "Drop or choose a game .bin file to extract the Wild Arms 2 models in your browser.";
  importModal.show();
}

async function init() {
  displayManager.syncFromDOM(els);
  syncPlaybackUI();
  animate();
  state.roomEncounterData = await loadRoomEncounterData();
  try {
    const storedCache = await updateNotice.refresh();
    const params = new URLSearchParams(window.location.search);
    const explicitUrl = params.get("data");
    if (explicitUrl) {
      const { data, base } = await loadManifestAt(explicitUrl);
      await activateManifest(data, base, "assets");
      return;
    }

    if (await detectStaticFile(STATIC_MANIFEST)) {
      try {
        const { data, base } = await loadManifestAt(
          new URL(STATIC_MANIFEST, window.location.href).href
        );
        await activateManifest(data, base, "assets");
        return;
      } catch (err) {
        console.warn("Static WA2 manifest failed; trying cached data.", err);
      }
    }

    const storedManifest = storedCache?.manifest || null;
    const storedKeys = storedCache?.modelKeys || null;
    if (
      storedManifest &&
      storedKeys &&
      storedManifest.models.length > 0 &&
      storedManifest.models.every((model) => storedKeys.has(model.id))
    ) {
      await activateManifest(storedManifest, "", "indexeddb");
      return;
    }

    const storedDisc = await readSharedDisc();
    if (storedDisc) {
      els.hudTitle.textContent = "Preparing assets…";
      els.hudStats.textContent =
        "Rebuilding the world maps, stages, and models from the disc image saved in this browser.";
      importModal.show();
      const ok = await importModal.run(() =>
        handleDiscSource(storedDisc.bytes, { sourceName: storedDisc.name })
      );
      if (ok) return;
      els.hudTitle.textContent = "Load a Wild Arms 2 disc";
      els.hudStats.textContent =
        "Drop or choose a game .bin file to extract the Wild Arms 2 models in your browser.";
      return;
    }

    setUploadPrompt();
  } catch (err) {
    console.error(err);
    els.hudTitle.textContent = "Manifest Load Error";
    els.hudStats.textContent = err.message;
  }
}

init();

// Some browsers restore form state after the module has run, so re-read the
// controls once the page is shown.
window.addEventListener("pageshow", () => {
  displayManager.syncFromDOM(els);
  syncPlaybackUI();
});
