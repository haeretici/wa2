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
import {
  ITEM_KIND_COLORS,
  buildStage,
  groupManifestStages,
  roomShortName,
} from "./data.js";
import { buildLayout, layoutGraph } from "./layout.js";
import { createGraph } from "./graph.js";
import { createPanels } from "./panels.js";

const STATIC_MANIFEST = "../assets/wa2/manifest.json";
const ROOM_ENC_URL = "../models/data/room_encounters.json";
const MONSTER_INDEX_URL = "data/monster_index.json";
const DEFAULT_STAGE = "Withered Ruins";
const LOAD_CONCURRENCY = 4;
// Stage GLBs are exported at 0.01. Raw (x, y, z) maps to world (x, -y, -z).
const SCALE = 0.01;
const ITEM_MARKER_LIFT = 0.45;
const SHELF_GAP = 3;
const VIEW_DIR = new THREE.Vector3(0.5, 1.0, 0.9).normalize();

const COLORS = {
  idle: 0x56627f,
  encounter: 0x7dff57,
  selected: 0x6aa6ff,
  highlight: 0xffd166,
  doorRoom: 0x55d6ff,
  doorWorld: 0xff7ad9,
  doorExternal: 0xb48cff,
};

const state = {
  manifest: null,
  manifestBaseUrl: "",
  sourceMode: "",
  sessionModels: new Map(),
  encData: null,
  monsterIndex: {},
  entries: [],
  byName: new Map(),
  modelById: new Map(),
  areaByModel: new Map(),
  query: "",
  filter: "all",
  current: null,
  selectedId: null,
  highlight: null,
  viewMode: "all",
  spread: 1,
  loadToken: 0,
  cameraFramed: false,
};

const $ = (id) => document.getElementById(id);
const els = {
  stageSearch: $("stageSearch"),
  stageFilters: $("stageFilters"),
  stageList: $("stageList"),
  stageCount: $("stageCount"),
  viewport: $("viewport"),
  canvas: $("glCanvas"),
  hudTitle: $("hudTitle"),
  hudStats: $("hudStats"),
  loadingBanner: $("loadingBanner"),
  viewModeSeg: $("viewModeSeg"),
  spreadSlider: $("spreadSlider"),
  spreadReadout: $("spreadReadout"),
  labelsToggle: $("labelsToggle"),
  outlinesToggle: $("outlinesToggle"),
  markersToggle: $("markersToggle"),
  doorsToggle: $("doorsToggle"),
  graphPanel: $("graphPanel"),
  graphScroll: $("graphScroll"),
  graphZoomIn: $("graphZoomIn"),
  graphZoomOut: $("graphZoomOut"),
  graphFit: $("graphFit"),
  graphToggle: $("graphToggle"),
  stageEmpty: $("stageEmpty"),
  stageInfo: $("stageInfo"),
  stageSummary: $("stageSummary"),
  roomCard: $("roomCard"),
  tabBar: $("tabBar"),
  tabBody: $("tabBody"),
  unlitToggle: $("unlitToggle"),
  nearestToggle: $("nearestToggle"),
  wireframeToggle: $("wireframeToggle"),
  doubleSidedToggle: $("doubleSidedToggle"),
  gridToggle: $("gridToggle"),
  autoRotateToggle: $("autoRotateToggle"),
  lookToggle: $("lookToggle"),
  keepCameraToggle: $("keepCameraToggle"),
  bgSwatches: $("bgSwatches"),
  resetCamBtn: $("resetCamBtn"),
  orbitModeBtn: $("orbitModeBtn"),
  panModeBtn: $("panModeBtn"),
  topBtn: $("topBtn"),
  frontBtn: $("frontBtn"),
  fitBtn: $("fitBtn"),
  orientGizmo: $("orientGizmo"),
  importModal: $("importModal"),
  discDropZone: $("discDropZone"),
  discFileInput: $("discFileInput"),
  importStatus: $("importStatus"),
  importStatusText: $("importStatusText"),
  importProgressText: $("importProgressText"),
  importProgressBar: $("importProgressBar"),
  importError: $("importError"),
};

// ---------- three.js scene ----------

const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#12151e");

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
camera.position.set(8, 10, 14);

const gridHelper = new THREE.GridHelper(160, 160, 0x3a435c, 0x242938);
scene.add(gridHelper);

const roomsRoot = new THREE.Group();
const overlayRoot = new THREE.Group();
scene.add(roomsRoot, overlayRoot);

scene.add(new THREE.HemisphereLight(0xffffff, 0x3b4258, 1.35));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
dirLight.position.set(8, 14, 10);
scene.add(dirLight);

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
  onReset: () => frameVisibleRooms(),
});
const controls = viewerControls.controls;

const displayManager = createDisplayManager({
  scene,
  controls,
  gridHelper,
  viewerControls,
});
displayManager.bindUI(els);
els.resetCamBtn.addEventListener("click", () => frameVisibleRooms());

const gltfLoader = new GLTFLoader();
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();

function resizeRenderer() {
  const w = els.viewport.clientWidth || 1;
  const h = els.viewport.clientHeight || 1;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resizeRenderer).observe(els.viewport);
resizeRenderer();

function rawToWorld(xyz) {
  return new THREE.Vector3(xyz[0] * SCALE, -xyz[1] * SCALE, -xyz[2] * SCALE);
}

function disposeObject(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const mats = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const mat of mats) {
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  });
}

function makeLabel(text, { scale = 1, color = "#e6e9f2" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(15, 17, 23, 0.82)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(3, 3, 250, 66, 14);
  else ctx.rect(3, 3, 250, 66);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = "bold 34px ui-monospace, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 38);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })
  );
  sprite.scale.set(1.9 * scale, 0.53 * scale, 1);
  sprite.renderOrder = 40;
  return sprite;
}

// ---------- stage loading ----------

async function loadGltf(meta) {
  if (state.sourceMode === "assets") {
    return gltfLoader.loadAsync(new URL(meta.file, state.manifestBaseUrl).href);
  }
  let buffer = state.sessionModels.get(meta.id) || null;
  if (!buffer) {
    const record = await readStoredModel(meta.id);
    if (!record) throw new Error(`Cached model ${meta.id} was not found in IndexedDB.`);
    buffer = record.bytes;
  }
  return gltfLoader.parseAsync(buffer, "");
}

function setLoading(text) {
  els.loadingBanner.textContent = text || "";
  els.loadingBanner.classList.toggle("hidden", !text);
}

function disposeStage() {
  for (const child of [...roomsRoot.children]) {
    roomsRoot.remove(child);
    disposeObject(child);
  }
  for (const child of [...overlayRoot.children]) {
    overlayRoot.remove(child);
    disposeObject(child);
  }
  displayManager.detachRoot();
  state.current = null;
}

function createRuntimeRoom(room, clusterPos) {
  const anchor = new THREE.Group();
  const overlay = new THREE.Group();
  anchor.userData.roomId = room.id;
  overlay.userData.roomId = room.id;
  const base = rawToWorld(clusterPos);
  anchor.position.copy(base);
  overlay.position.copy(base);
  roomsRoot.add(anchor);
  overlayRoot.add(overlay);
  return {
    room,
    anchor,
    overlay,
    base,
    localBox: null,
    outline: null,
    fill: null,
    label: null,
    markers: null,
    doors: null,
    itemMarkers: [],
    error: null,
    visible: true,
  };
}

async function loadRoomMesh(rt, token) {
  const gltf = await loadGltf(rt.room.meta);
  if (token !== state.loadToken) {
    disposeObject(gltf.scene);
    return;
  }
  rt.anchor.position.set(0, 0, 0);
  rt.anchor.add(gltf.scene);
  const box = new THREE.Box3().setFromObject(rt.anchor);
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, -0.1, -0.5), new THREE.Vector3(0.5, 0.1, 0.5));
  rt.localBox = box;
  rt.anchor.position.copy(rt.base);
}

async function loadRooms(cur, token) {
  const queue = [...cur.rooms.values()];
  let next = 0;
  let done = 0;
  const total = queue.length;
  setLoading(`Loading rooms 0/${total}…`);
  const worker = async () => {
    while (next < queue.length) {
      const rt = queue[next++];
      try {
        await loadRoomMesh(rt, token);
      } catch (err) {
        rt.error = err;
        console.warn(`Room ${rt.room.id} failed to load.`, err);
      }
      if (token !== state.loadToken) return;
      done++;
      setLoading(`Loading rooms ${done}/${total}…`);
    }
  };
  await Promise.all(Array.from({ length: LOAD_CONCURRENCY }, worker));
}

function clusterBox(cur, cluster) {
  const box = new THREE.Box3();
  for (const id of cluster.ids) {
    const rt = cur.rooms.get(id);
    if (!rt?.localBox) continue;
    box.union(rt.localBox.clone().translate(rt.base));
  }
  return box;
}

// Rooms that no reliable doorway reaches go on a shelf east of the assembled
// stage, in rows, so they never overlap it.
function placeShelf(cur) {
  const [main, ...rest] = cur.layout.clusters;
  const mainBox = clusterBox(cur, main);
  if (mainBox.isEmpty()) mainBox.set(new THREE.Vector3(), new THREE.Vector3());
  cur.spreadCenter = mainBox.getCenter(new THREE.Vector3());
  cur.shelf = null;
  if (!rest.length) return;

  const startX = mainBox.max.x + SHELF_GAP * 1.5;
  const limitX = startX + Math.max(mainBox.max.x - mainBox.min.x, 24) * 0.8;
  let cursorX = startX;
  let cursorZ = mainBox.min.z;
  let rowDepth = 0;
  cur.shelf = { x: startX, z: cursorZ, y: mainBox.min.y };
  for (const cluster of rest) {
    const box = clusterBox(cur, cluster);
    if (box.isEmpty()) continue;
    const w = box.max.x - box.min.x;
    const d = box.max.z - box.min.z;
    if (cursorX > startX && cursorX + w > limitX) {
      cursorX = startX;
      cursorZ += rowDepth + SHELF_GAP;
      rowDepth = 0;
    }
    const shift = new THREE.Vector3(
      cursorX - box.min.x,
      mainBox.min.y - box.min.y,
      cursorZ - box.min.z
    );
    for (const id of cluster.ids) cur.rooms.get(id).base.add(shift);
    cursorX += w + SHELF_GAP;
    rowDepth = Math.max(rowDepth, d);
  }
}

function applyPositions(cur) {
  const center = cur.spreadCenter || new THREE.Vector3();
  for (const rt of cur.rooms.values()) {
    const pos = rt.base.clone().sub(center).multiplyScalar(state.spread).add(center);
    rt.anchor.position.copy(pos);
    rt.overlay.position.copy(pos);
  }
}

function worldBox(rt) {
  return rt.localBox.clone().translate(rt.anchor.position);
}

function buildOverlay(cur, rt) {
  const { room } = rt;
  const size = rt.localBox.getSize(new THREE.Vector3());
  const center = rt.localBox.getCenter(new THREE.Vector3());
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);

  rt.outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ transparent: true, depthTest: false })
  );
  rt.outline.position.copy(center);
  rt.outline.renderOrder = 10;

  rt.fill = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: COLORS.highlight,
      transparent: true,
      opacity: 0.16,
      depthTest: false,
      depthWrite: false,
    })
  );
  rt.fill.position.copy(center);
  rt.fill.renderOrder = 9;
  rt.fill.visible = false;

  const parts = [roomShortName(room)];
  if (room.items.length) parts.push(`◆${room.items.length}`);
  if (room.hasRandomEncounters) parts.push("⚔");
  rt.label = makeLabel(parts.join(" "));
  rt.label.position.set(center.x, rt.localBox.max.y + 0.7, center.z);

  rt.markers = new THREE.Group();
  room.items.forEach((item, index) => {
    const color = ITEM_KIND_COLORS[item.container_kind] ?? ITEM_KIND_COLORS.chest;
    const marker = new THREE.Group();
    marker.position.copy(rawToWorld(item.xyz || [0, 0, 0]));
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
    // Larger invisible target so small markers are easy to click.
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 8, 6),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.y = ITEM_MARKER_LIFT;
    marker.add(diamond, ring, hit);
    rt.markers.add(marker);
    rt.itemMarkers[index] = marker;
  });

  rt.doors = new THREE.Group();
  const seenZones = new Set();
  for (const c of room.conns) {
    if (!c.source_trigger_xyz || !c.hitbox_size_xyz) continue;
    const key = `${c.source_zone_index}`;
    if (seenZones.has(key)) continue;
    seenZones.add(key);
    const [sx, sy, sz] = c.hitbox_size_xyz.map((v) => (v === 255 ? 256 : v));
    const color =
      c.dest_kind === "world_map"
        ? COLORS.doorWorld
        : cur.stage.byId.has(c.dest_model_id)
          ? COLORS.doorRoom
          : COLORS.doorExternal;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(sx * SCALE, Math.max(sy, 16) * SCALE, sz * SCALE),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.4,
        depthTest: false,
        depthWrite: false,
      })
    );
    box.position.copy(rawToWorld(c.source_trigger_xyz));
    box.renderOrder = 20;
    rt.doors.add(box);
  }

  rt.overlay.add(rt.fill, rt.outline, rt.label, rt.markers, rt.doors);
}

function buildShelfLabel(cur) {
  if (!cur.shelf) return;
  const label = makeLabel("Unaligned rooms", { scale: 1.8, color: "#99a2b8" });
  label.position.set(cur.shelf.x + 3.5, cur.shelf.y + 0.3, cur.shelf.z - 1);
  overlayRoot.add(label);
}

// ---------- view state ----------

function selectedNeighbours(cur, id) {
  const out = new Set([id]);
  for (const l of cur.layout.links) {
    if (l.a === id) out.add(l.b);
    if (l.b === id) out.add(l.a);
  }
  return out;
}

function visibleIds(cur) {
  if (state.viewMode === "all" || !state.selectedId) return null;
  if (state.viewMode === "room") return new Set([state.selectedId]);
  return selectedNeighbours(cur, state.selectedId);
}

function roomsForHighlight(stage, h) {
  if (!h) return null;
  if (h.kind === "monster") {
    return new Set(stage.monsters.find((m) => m.name === h.key)?.rooms || []);
  }
  if (h.kind === "pool") return new Set(stage.pools[Number(h.key)]?.rooms || []);
  return null;
}

function applyRoomStyles() {
  const cur = state.current;
  if (!cur) return;
  const vis = visibleIds(cur);
  const hl = roomsForHighlight(cur.stage, state.highlight);
  const showOutlines = els.outlinesToggle.checked;
  for (const rt of cur.rooms.values()) {
    const id = rt.room.id;
    const shown = !vis || vis.has(id);
    rt.visible = shown;
    rt.anchor.visible = shown;
    rt.overlay.visible = shown;
    if (!rt.outline) continue;

    const selected = id === state.selectedId;
    const lit = Boolean(hl && hl.has(id));
    let color = rt.room.hasRandomEncounters ? COLORS.encounter : COLORS.idle;
    let opacity = rt.room.hasRandomEncounters ? 0.55 : 0.4;
    if (hl) {
      color = lit ? COLORS.highlight : COLORS.idle;
      opacity = lit ? 1 : 0.15;
    }
    if (selected) {
      color = COLORS.selected;
      opacity = 1;
    }
    rt.outline.material.color.setHex(color);
    rt.outline.material.opacity = opacity;
    rt.outline.visible = showOutlines || selected || lit;
    rt.fill.material.color.setHex(selected && !lit ? COLORS.selected : COLORS.highlight);
    rt.fill.visible = lit || (selected && state.viewMode === "all");
    rt.fill.material.opacity = selected && !lit ? 0.1 : 0.16;
    rt.label.visible = els.labelsToggle.checked;
    rt.markers.visible = els.markersToggle.checked;
    rt.doors.visible = els.doorsToggle.checked;
  }
  applyItemSelection();
}

function applyItemSelection() {
  const cur = state.current;
  if (!cur) return;
  const h = state.highlight;
  for (const rt of cur.rooms.values()) {
    rt.itemMarkers.forEach((marker, index) => {
      const active = h?.kind === "item" && h.key === `${rt.room.id}:${index}`;
      marker.scale.setScalar(active ? 1.5 : 1);
    });
  }
}

function hudUpdate() {
  const cur = state.current;
  if (!cur) return;
  const s = cur.stage;
  els.hudTitle.textContent = s.name;
  const tris = s.rooms.reduce((n, r) => n + (r.meta.triangles || 0), 0);
  const parts = [
    `${s.rooms.length} rooms`,
    `${tris.toLocaleString()} tris`,
    `${s.items.length} items`,
  ];
  if (state.selectedId) parts.push(`selected ${roomShortName(s.byId.get(state.selectedId))}`);
  const failed = [...cur.rooms.values()].filter((r) => r.error).length;
  if (failed) parts.push(`${failed} failed to load`);
  els.hudStats.textContent = parts.join(" | ");
}

function panelContext() {
  const cur = state.current;
  return {
    stage: cur.stage,
    layout: cur.layout,
    selectedId: state.selectedId,
    highlight: state.highlight,
    highlightRooms: roomsForHighlight(cur.stage, state.highlight),
    describeModel,
    monsterIndex: state.monsterIndex,
  };
}

function refreshView() {
  if (!state.current) return;
  const ctx = panelContext();
  panels.renderInfo(ctx);
  graph.update({ selectedId: state.selectedId, highlight: ctx.highlightRooms });
  applyRoomStyles();
  hudUpdate();
}

function writeHash() {
  const cur = state.current;
  if (!cur) return;
  let hash = `#stage=${encodeURIComponent(cur.stage.name)}`;
  if (state.selectedId) hash += `&room=${encodeURIComponent(state.selectedId)}`;
  history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
}

function describeModel(id) {
  if (id.startsWith("worldmap")) return { stageName: null, shortName: "World Map" };
  const meta = state.modelById.get(id);
  const shortName = meta ? `#${String(meta.toc_index).padStart(4, "0")}` : id;
  return { stageName: state.areaByModel.get(id) || null, shortName };
}

// ---------- camera ----------

function frameBox(box, dir, multiplier = 1.6) {
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.5);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const dist = (maxDim / (2 * Math.tan(fov / 2))) * multiplier;
  camera.near = Math.max(0.01, dist * 0.004);
  camera.far = Math.max(2000, dist * 40);
  camera.updateProjectionMatrix();
  controls.minDistance = maxDim * 0.02;
  controls.maxDistance = dist * 10;
  camera.position.copy(center).addScaledVector(dir, dist);
  controls.target.copy(center);
  controls.update();
}

function currentViewDir() {
  const dir = camera.position.clone().sub(controls.target);
  return dir.lengthSq() < 1e-8 ? VIEW_DIR.clone() : dir.normalize();
}

function visibleBox(cur) {
  const box = new THREE.Box3();
  for (const rt of cur.rooms.values()) {
    if (rt.visible && rt.localBox) box.union(worldBox(rt));
  }
  return box;
}

function frameVisibleRooms({ keepDir = false } = {}) {
  const cur = state.current;
  if (!cur) return;
  frameBox(visibleBox(cur), keepDir ? currentViewDir() : VIEW_DIR);
}

function focusRoom(id) {
  const rt = state.current?.rooms.get(id);
  if (!rt?.localBox) return;
  frameBox(worldBox(rt), currentViewDir(), 1.9);
}

// ---------- selection ----------

function selectRoom(id, { focus = false } = {}) {
  const cur = state.current;
  if (!cur) return;
  const next = id && cur.stage.byId.has(id) ? id : null;
  state.selectedId = next;
  if (state.highlight?.kind === "item" && state.highlight.key.split(":")[0] !== next) {
    state.highlight = null;
  }
  refreshView();
  writeHash();
  if (next) graph.scrollToRoom(next);
  if (!cur.loaded) return;
  if (state.viewMode !== "all" && next) frameVisibleRooms({ keepDir: true });
  else if (next && focus) focusRoom(next);
}

function focusItem(roomId, index) {
  const cur = state.current;
  const rt = cur?.rooms.get(roomId);
  if (!rt) return;
  state.selectedId = roomId;
  state.highlight = { kind: "item", key: `${roomId}:${index}` };
  refreshView();
  writeHash();
  graph.scrollToRoom(roomId);
  if (!cur.loaded || !rt.itemMarkers[index]) return;
  const world = new THREE.Vector3();
  rt.itemMarkers[index].getWorldPosition(world);
  world.y += ITEM_MARKER_LIFT;
  const offset = currentViewDir().multiplyScalar(3.2);
  controls.target.copy(world);
  camera.position.copy(world).add(offset);
  controls.update();
}

function setHighlight(h) {
  state.highlight = h;
  refreshView();
}

function setViewMode(mode) {
  state.viewMode = mode;
  for (const btn of els.viewModeSeg.querySelectorAll("button")) {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  }
  applyRoomStyles();
  if (state.current?.loaded) frameVisibleRooms({ keepDir: true });
}

// ---------- picking ----------

function pickAt(e) {
  const cur = state.current;
  if (!cur?.loaded) return;
  const rect = els.canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);

  let roomHit = null;
  let itemHit = null;
  for (const rt of cur.rooms.values()) {
    if (!rt.visible || !rt.localBox) continue;
    const meshHit = raycaster.intersectObject(rt.anchor, true)[0];
    if (meshHit && (!roomHit || meshHit.distance < roomHit.distance)) {
      roomHit = { distance: meshHit.distance, id: rt.room.id };
    }
    if (rt.markers.visible) {
      const markerHit = raycaster.intersectObject(rt.markers, true)[0];
      if (markerHit && (!itemHit || markerHit.distance < itemHit.distance)) {
        let o = markerHit.object;
        while (o && o.userData.itemIndex === undefined) o = o.parent;
        if (o) itemHit = { distance: markerHit.distance, id: rt.room.id, index: o.userData.itemIndex };
      }
    }
  }
  if (itemHit && (!roomHit || itemHit.distance <= roomHit.distance + 0.6)) {
    focusItem(itemHit.id, itemHit.index);
  } else if (roomHit) {
    selectRoom(roomHit.id);
  }
}

let downAt = null;
els.canvas.addEventListener("pointerdown", (e) => {
  downAt = e.button === 0 ? [e.clientX, e.clientY] : null;
});
els.canvas.addEventListener("pointerup", (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved <= 4) pickAt(e);
});

// ---------- opening a stage ----------

async function openStage(name, { roomId = null } = {}) {
  const entry = state.byName.get(name);
  if (!entry) return;
  const token = ++state.loadToken;
  disposeStage();

  const stage = entry.stage;
  const layout = buildLayout(stage);
  const graphLayout = layoutGraph(stage, layout);
  const cur = {
    stage,
    layout,
    graphLayout,
    rooms: new Map(),
    loaded: false,
    spreadCenter: new THREE.Vector3(),
    shelf: null,
  };
  state.current = cur;
  state.selectedId = roomId && stage.byId.has(roomId) ? roomId : null;
  state.highlight = highlightFromQuery(stage);
  for (const cluster of layout.clusters) {
    for (const id of cluster.ids) {
      cur.rooms.set(id, createRuntimeRoom(stage.byId.get(id), cluster.pos.get(id)));
    }
  }

  els.hudTitle.textContent = stage.name;
  els.hudStats.textContent = "";
  graph.render(stage, layout, graphLayout);
  refreshStageList();
  refreshView();
  writeHash();

  await loadRooms(cur, token);
  if (token !== state.loadToken) return;

  placeShelf(cur);
  applyPositions(cur);
  for (const rt of cur.rooms.values()) {
    if (rt.localBox) buildOverlay(cur, rt);
  }
  buildShelfLabel(cur);
  displayManager.attachRoot(roomsRoot);
  cur.loaded = true;
  setLoading("");

  const all = new THREE.Box3();
  for (const rt of cur.rooms.values()) if (rt.localBox) all.union(worldBox(rt));
  if (!all.isEmpty()) gridHelper.position.y = all.min.y - 0.02;

  applyRoomStyles();
  hudUpdate();
  const keep = displayManager.display.keepCamera && state.cameraFramed;
  frameVisibleRooms({ keepDir: keep });
  state.cameraFramed = true;
  if (state.selectedId) focusRoom(state.selectedId);
}

// A search that names a monster of the opened stage lights it up right away.
function highlightFromQuery(stage) {
  const q = state.query.trim().toLowerCase();
  if (!q) return null;
  const hit = stage.monsters.find((m) => m.name.toLowerCase() === q) ||
    stage.monsters.find((m) => m.name.toLowerCase().includes(q));
  return hit ? { kind: "monster", key: hit.name } : null;
}

// ---------- panels ----------

const graph = createGraph(els.graphScroll, {
  onSelect: (id) => selectRoom(id, { focus: true }),
});

const panels = createPanels(els, {
  onStage: (name, roomModelId) => {
    if (name === state.current?.stage.name) {
      if (roomModelId) selectRoom(roomModelId, { focus: true });
      return;
    }
    openStage(name, { roomId: roomModelId || null });
  },
  onRoom: (id) => selectRoom(id, { focus: true }),
  onItem: (roomId, index) => focusItem(roomId, index),
  onHighlight: (h) => setHighlight(h),
});

function matchStage(entry, query, filter) {
  const s = entry.stage;
  if (filter === "encounters" && !s.monsters.length) return null;
  if (filter === "chests" && !s.items.length) return null;
  const q = query.trim().toLowerCase();
  if (!q) return {};
  if (!s.searchText.includes(q)) return null;
  if (s.name.toLowerCase().includes(q)) return {};
  const hits = [
    ...s.monsters.map((m) => m.name),
    ...s.items.map((i) => i.item.arm_name || i.item.item_name || ""),
  ].filter((n) => n && n.toLowerCase().includes(q));
  return { hint: `Has: ${[...new Set(hits)].slice(0, 4).join(", ")}` };
}

function refreshStageList() {
  panels.renderStageList({
    stages: state.entries,
    query: state.query,
    filter: state.filter,
    currentName: state.current?.stage.name || null,
    matcher: matchStage,
  });
}

els.stageSearch.addEventListener("input", () => {
  state.query = els.stageSearch.value;
  refreshStageList();
});

els.stageFilters.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-btn");
  if (!btn) return;
  state.filter = btn.dataset.filter;
  for (const b of els.stageFilters.querySelectorAll(".tab-btn")) {
    b.classList.toggle("active", b === btn);
  }
  refreshStageList();
});

els.viewModeSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (btn) setViewMode(btn.dataset.mode);
});

els.spreadSlider.addEventListener("input", () => {
  state.spread = parseFloat(els.spreadSlider.value) || 1;
  els.spreadReadout.textContent = `${state.spread.toFixed(1)}×`;
  if (state.current?.loaded) applyPositions(state.current);
});

for (const toggle of [els.labelsToggle, els.outlinesToggle, els.markersToggle, els.doorsToggle]) {
  toggle.addEventListener("change", applyRoomStyles);
}

els.graphZoomIn.addEventListener("click", () => graph.zoomBy(1.2));
els.graphZoomOut.addEventListener("click", () => graph.zoomBy(1 / 1.2));
els.graphFit.addEventListener("click", () => graph.fit());
els.graphToggle.addEventListener("click", () => {
  const collapsed = els.graphPanel.classList.toggle("collapsed");
  els.graphToggle.textContent = collapsed ? "▴" : "▾";
  if (!collapsed) graph.fit();
});

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target) || e.repeat) return;
  if (e.code === "Escape") {
    if (state.highlight) setHighlight(null);
    else if (state.selectedId) selectRoom(null);
  } else if (e.key === "1") setViewMode("all");
  else if (e.key === "2") setViewMode("neighbors");
  else if (e.key === "3") setViewMode("room");
});

window.addEventListener("hashchange", () => {
  const { stage, room } = parseHash();
  if (!stage || !state.byName.has(stage)) return;
  if (stage === state.current?.stage.name) selectRoom(room, { focus: true });
  else openStage(stage, { roomId: room });
});

function parseHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ""));
  return { stage: params.get("stage"), room: params.get("room") };
}

function animate() {
  requestAnimationFrame(animate);
  viewerControls.update(Math.min(clock.getDelta(), 0.05));
  renderer.render(scene, camera);
}

// ---------- data sources ----------

async function fetchJson(url) {
  try {
    const resp = await fetch(new URL(url, import.meta.url), { cache: "no-store" });
    return resp.ok ? await resp.json() : null;
  } catch {
    return null;
  }
}

async function loadManifestAt(url) {
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Failed to load manifest at ${url} (HTTP ${resp.status}).`);
  const data = await resp.json();
  const resolved = new URL(url, window.location.href);
  const base = resolved.href.substring(0, resolved.href.lastIndexOf("/") + 1);
  return { data, base };
}

async function activateManifest(data, base, sourceMode) {
  state.manifest = data;
  state.manifestBaseUrl = base;
  state.sourceMode = sourceMode;
  state.modelById = new Map((data.models || []).map((m) => [m.id, m]));
  state.areaByModel = new Map();

  const groups = groupManifestStages(data);
  state.entries = [];
  state.byName = new Map();
  for (const [name, metas] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const stage = buildStage(name, metas, state.encData, state.monsterIndex);
    const entry = { stage };
    state.entries.push(entry);
    state.byName.set(name, entry);
    for (const m of metas) state.areaByModel.set(m.id, name);
  }

  disposeStage();
  refreshStageList();
  const { stage, room } = parseHash();
  const first =
    (stage && state.byName.has(stage) && stage) ||
    (state.byName.has(DEFAULT_STAGE) && DEFAULT_STAGE) ||
    state.entries[0]?.stage.name;
  if (first) await openStage(first, { roomId: stage === first ? room : null });
  else {
    els.hudTitle.textContent = "No stages found in manifest";
    panels.renderInfo(null);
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
  { onFile: (file) => handleDiscSource(file, { storeDisc: true }) }
);

const updateNotice = createCacheUpdateNotice({
  onUpdate: () => runUpdateFromCachedDisc(importModal, handleDiscSource),
});

function setUploadPrompt() {
  els.hudTitle.textContent = "Load a Wild Arms 2 disc";
  els.hudStats.textContent =
    "Drop or choose a game .bin file to extract the Wild Arms 2 stages in your browser.";
  importModal.show();
}

async function init() {
  displayManager.syncFromDOM(els);
  animate();
  panels.renderInfo(null);
  [state.encData, state.monsterIndex] = await Promise.all([
    fetchJson(ROOM_ENC_URL),
    fetchJson(MONSTER_INDEX_URL).then((d) => d?.monsters || {}),
  ]);
  try {
    const storedCache = await updateNotice.refresh();
    const explicitUrl = new URLSearchParams(location.search).get("data");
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
      storedManifest.models.every((m) => storedKeys.has(m.id))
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
    }
    setUploadPrompt();
  } catch (err) {
    console.error(err);
    els.hudTitle.textContent = "Manifest Load Error";
    els.hudStats.textContent = err.message;
  }
}

init();

window.addEventListener("pageshow", () => displayManager.syncFromDOM(els));
