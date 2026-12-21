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
const MONSTER_DATA_URL = "data/monsters.json";

const STAT_NAMES = ["STR", "VIT", "SOR", "RES", "ATP", "DFP", "MGR", "EVA", "LCK"];
const PROB_VALUES = [0, 5, 10, 25, 50, 70, 90, 100];
const TARGET_MODES = {
  0: "random alive party member",
  1: "lowest current HP",
  2: "random alive party member (mode 2 shares the mode 0 handler)",
  3: "random alive party member (mode 3 shares the mode 0 handler)",
  4: "random alive party member (mode 4 shares the mode 0 handler)",
  5: "another alive ally",
};
const CONDITION_NOTES = {
  8: "Condition 0x08 depends on encounter type 2 and battle flag 37: encounter type 2 suppresses it unless battle flag 37 is set; 0x08 and 0x09 can both be false.",
  17: "Condition 0x11 checks positive status flags (0x02EFF000) and positive stat buff deltas; an Up Param. flush also triggers it.",
};
const ELEMENT_ROWS = [
  { key: "element_attack_mask", label: "Attack" },
  { key: "element_halved", label: "Halved" },
  { key: "element_resistant", label: "Resistant" },
  { key: "element_absorbed", label: "Absorbed" },
  { key: "element_weakness", label: "Weakness" },
];
const ELEMENTS = [
  { bit: 0x01, name: "Earth" },
  { bit: 0x02, name: "Water" },
  { bit: 0x04, name: "Fire" },
  { bit: 0x08, name: "Wind" },
  { bit: 0x10, name: "Lightning" },
  { bit: 0x20, name: "Ice" },
  { bit: 0x40, name: "Light" },
  { bit: 0x80, name: "Darkness" },
];

const state = {
  data: null,
  monsters: [],
  monsterById: new Map(),
  filtered: [],
  selectedId: null,
  manifest: null,
  manifestBaseUrl: "",
  sourceMode: "",
  modelByToc: new Map(),
  sessionModels: new Map(),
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
};

const els = {
  monsterSearch: document.getElementById("monsterSearch"),
  monsterList: document.getElementById("monsterList"),
  monsterCount: document.getElementById("monsterCount"),
  monsterTitle: document.getElementById("monsterTitle"),
  monsterSubtitle: document.getElementById("monsterSubtitle"),
  identityName: document.getElementById("identityName"),
  identityId: document.getElementById("identityId"),
  identityAlbum: document.getElementById("identityAlbum"),
  identityLevel: document.getElementById("identityLevel"),
  identityHp: document.getElementById("identityHp"),
  identityGella: document.getElementById("identityGella"),
  identityExp: document.getElementById("identityExp"),
  identityCounter: document.getElementById("identityCounter"),
  identityToc: document.getElementById("identityToc"),
  identityHint: document.getElementById("identityHint"),
  identityPack: document.getElementById("identityPack"),
  statGrid: document.getElementById("statGrid"),
  statsInstaDeath: document.getElementById("statsInstaDeath"),
  rewardDropItem: document.getElementById("rewardDropItem"),
  rewardDropRate: document.getElementById("rewardDropRate"),
  rewardStealItem: document.getElementById("rewardStealItem"),
  elementTable: document.getElementById("elementTable"),
  elementReactions: document.getElementById("elementReactions"),
  skillSlots: document.getElementById("skillSlots"),
  aiTable: document.getElementById("aiTable"),
  redPowerCard: document.getElementById("redPowerCard"),
  redPowerList: document.getElementById("redPowerList"),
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
  unlitToggle: document.getElementById("unlitToggle"),
  nearestToggle: document.getElementById("nearestToggle"),
  wireframeToggle: document.getElementById("wireframeToggle"),
  doubleSidedToggle: document.getElementById("doubleSidedToggle"),
  gridToggle: document.getElementById("gridToggle"),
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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
}

function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value ?? "—");
  return number.toLocaleString();
}

function formatPct(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${Number.isInteger(number) ? number : number.toFixed(2)}%`;
}

function formatItem(id, name) {
  if (id == null || Number(id) === 65535 || !name) return "— none —";
  return `${name} (#${id})`;
}

function currentMonster() {
  if (state.selectedId === null) return null;
  return state.monsterById.get(state.selectedId) || null;
}

function elementMask(monster, row) {
  if (row.key === "element_attack_mask") {
    const raw = monster.element_attack_mask;
    if (typeof raw === "number") return raw & 0xff;
    const parsed = Number.parseInt(String(raw || "0"), 16);
    return Number.isFinite(parsed) ? parsed & 0xff : 0;
  }
  const names = Array.isArray(monster[row.key]) ? monster[row.key] : [];
  let mask = 0;
  for (const element of ELEMENTS) {
    if (names.includes(element.name)) mask |= element.bit;
  }
  return mask;
}

// ---------- 3D viewer ----------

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

  if (state.currentRoot) {
    scene.remove(state.currentRoot);
    state.currentRoot.traverse((obj) => {
      if (obj.isMesh && obj.geometry) obj.geometry.dispose();
    });
    displayManager.detachRoot();
    state.currentRoot = null;
  }
}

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
  const dir = new THREE.Vector3(0.65, 0.45, 1.0).normalize();
  frameCamera(object, dir);
}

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
    btn.innerHTML = `<span>${escapeHtml(a.name)}</span><span class="mono">${a.frames}f</span>`;
    btn.addEventListener("click", () => {
      state.playing = true;
      selectAnimation(i);
    });
    els.animList.appendChild(btn);
  });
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

function buildModelIndex(manifest) {
  const byToc = new Map();
  for (const model of manifest.models || []) {
    if (model.category !== "character") continue;
    if (!byToc.has(model.toc_index)) byToc.set(model.toc_index, model);
    for (const duplicateToc of model.duplicate_tocs || []) {
      if (!byToc.has(duplicateToc)) byToc.set(duplicateToc, model);
    }
  }
  return byToc;
}

function showNoModel(monster) {
  state.loadToken += 1;
  state.currentModelMeta = null;
  disposeCurrentModel();
  state.activeClipIndex = -1;
  state.playing = false;
  els.animList.innerHTML = "";
  updateTimelineUI();
  els.loadingBanner.classList.add("hidden");
  els.hudTitle.textContent = `${monster.name} (#${monster.monster_id})`;
  els.hudStats.textContent =
    `No matching character model for TOC #${monster.toc_index}.`;
  renderIdentityHint(monster);
}

async function loadModelForMonster(monster) {
  if (!monster) return;
  if (!state.manifest) {
    els.hudTitle.textContent = `${monster.name} (#${monster.monster_id})`;
    els.hudStats.textContent = "Waiting for the model source…";
    return;
  }
  const meta = state.modelByToc.get(monster.toc_index) || null;
  if (!meta) {
    showNoModel(monster);
    return;
  }

  const token = ++state.loadToken;
  state.currentModelMeta = meta;
  els.loadingBanner.classList.remove("hidden");
  renderIdentityHint(monster);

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

    if (displayManager.display.keepCamera && state.cameraFramed) {
      keepCameraView(state.currentRoot);
    } else {
      autoFrameCamera(state.currentRoot);
      state.cameraFramed = true;
    }

    els.hudTitle.textContent = `${monster.name} (#${monster.monster_id})`;
    const kb = ((meta.size_bytes || 0) / 1024).toFixed(1);
    const extraParts = [`model ${meta.label}`];
    if (meta.alias_names && meta.alias_names.length) {
      extraParts.push(`also: ${meta.alias_names.join(", ")}`);
    }
    if (meta.duplicate_tocs && meta.duplicate_tocs.length) {
      extraParts.push(`also #${meta.duplicate_tocs.join(", ")}`);
    }
    const anims = meta.animations || [];
    els.hudStats.textContent =
      `TOC #${meta.toc_index} | ${meta.parts} parts | ` +
      `${(meta.triangles || 0).toLocaleString()} tris | ${meta.textures || 0} tex | ` +
      `${anims.length} anims | ${kb} KB | ${extraParts.join(" | ")}`;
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

function syncPlaybackUI() {
  state.loop = els.loopToggle.checked;
  state.speed = parseFloat(els.speedSlider.value) || 1;
  els.speedReadout.textContent = `${state.speed.toFixed(1)}x`;
}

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

// ---------- Album list and record rendering ----------

function renderMonsterList() {
  if (!state.data) return;
  const query = els.monsterSearch.value.trim().toLowerCase();
  state.filtered = query
    ? state.monsters.filter((monster) => (monster.name || "").toLowerCase().includes(query))
    : state.monsters;

  if (!state.filtered.length) {
    els.monsterList.innerHTML =
      `<div class="monster-empty">${state.monsters.length ? "No monster matches that name filter." : "No monster records were found."}</div>`;
  } else {
    els.monsterList.innerHTML = state.filtered.map((monster) => {
      const immuneFlag = monster.instant_death_immune === true
        ? ` · <span class="insta-death-flag">Immune to insta-death</span>`
        : "";
      return `
      <button type="button" class="monster-item${monster.monster_id === state.selectedId ? " active" : ""}"
        data-monster="${monster.monster_id}">
        <div class="row">
          <span class="name">${escapeHtml(monster.name)}</span>
          <span class="mono">#${monster.monster_id}</span>
        </div>
        <div class="meta">Lv ${monster.level} · ${formatNumber(monster.hp)} HP · Album row ${monster.album_id}${immuneFlag}</div>
      </button>
    `;
    }).join("");
    const active = els.monsterList.querySelector(".monster-item.active");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  els.monsterCount.textContent = query
    ? `${state.filtered.length} of ${state.monsters.length} monsters`
    : `${state.monsters.length} retail monsters`;
}

function renderIdentityHint(monster) {
  if (!monster) return;
  const model = state.modelByToc.get(monster.toc_index) || null;
  let modelText;
  if (model) {
    modelText = `Model ${model.id} (${model.label}).`;
  } else if (state.manifest) {
    modelText = `No matching character model for TOC index ${monster.toc_index}.`;
  } else {
    modelText = "Model source not loaded yet.";
  }
  els.identityHint.textContent =
    `Album row ${monster.album_id}. Record slot ${monster.slot}. TOC index ${monster.toc_index}. ` +
    modelText;
}

function renderRecord(monster) {
  if (!monster) return;
  els.identityName.textContent = monster.name;
  els.identityId.textContent = String(monster.monster_id);
  els.identityAlbum.textContent = String(monster.album_id);
  els.identityLevel.textContent = String(monster.level);
  els.identityHp.textContent = formatNumber(monster.hp);
  els.identityGella.textContent = formatNumber(monster.gella);
  els.identityExp.textContent = formatNumber(monster.exp);
  els.identityCounter.textContent = String(monster.counterattack_chance_pct);
  els.identityToc.textContent = String(monster.toc_index);
  renderIdentityHint(monster);

  els.statGrid.innerHTML = STAT_NAMES.map((name) => `
    <div class="field">
      <span>${name}</span>
      <div class="value mono">${formatNumber(monster.stats?.[name] ?? 0)}</div>
    </div>
  `).join("");
  if (typeof monster.instant_death_immune === "boolean") {
    els.statsInstaDeath.innerHTML = monster.instant_death_immune
      ? `<span class="insta-death-badge immune">Immune</span>`
      : `<span class="insta-death-badge vulnerable">Vulnerable</span>`;
  } else {
    els.statsInstaDeath.textContent = "—";
  }

  els.rewardDropItem.textContent = formatItem(monster.drop_item_id, monster.drop_item);
  els.rewardDropRate.textContent = String(monster.drop_rate_pct ?? 0);
  els.rewardStealItem.textContent = formatItem(monster.steal_item_id, monster.steal_item);

  els.elementTable.innerHTML = ELEMENT_ROWS.map((row) => {
    const mask = elementMask(monster, row);
    const cells = ELEMENTS.map((element) => {
      const on = (mask & element.bit) !== 0;
      return `<span class="element-cell${on ? " on" : ""}" title="${row.label}: ${element.name}">${element.name}</span>`;
    }).join("");
    return `<div class="element-row"><span class="label">${row.label}</span>${cells}</div>`;
  }).join("");

  renderSkills(monster);
  renderAI(monster);
  renderRedPower(monster);
  renderElementReactions(monster);
  renderPackIndicator(monster);
}

function skillById(monster) {
  return new Map((monster.skills || []).map((skill) => [skill.slot, skill]));
}

function describeDamageRange(skill) {
  const damage = skill.action?.damage;
  if (!damage) return null;
  const kind = damage.kind;
  const fmt = formatNumber;
  if (kind === "physical" || kind === "magic") {
    const defLabel = damage.defense_stat === "MGR" || kind === "magic" ? "MGR" : "DEF";
    const raw = damage.raw_power;
    const max = damage.defense_0_max;
    const range =
      raw != null && max != null && raw !== max
        ? `${fmt(raw)}–${fmt(max)}`
        : fmt(max ?? raw ?? 0);
    return {
      label: `${defLabel} 0: ${range}`,
      title: damage.note || "",
    };
  }
  if (kind === "hp_scaled_magic") {
    return {
      label:
        `MGR 0: ${fmt(damage.raw_power_at_full_hp)}–${fmt(damage.defense_0_max_at_full_hp)} (100% HP) · ` +
        `${fmt(damage.raw_power_at_50pct_hp)}–${fmt(damage.defense_0_max_at_50pct_hp)} (50% HP)`,
      title: damage.note || "",
    };
  }
  if (kind === "heal") {
    return {
      label: `Heal: +${fmt(damage.heal_amount ?? damage.raw_power ?? 0)} HP`,
      title: damage.note || "",
    };
  }
  return null;
}

function formatLevelRange(row) {
  const min = row.min == null ? null : Number(row.min);
  const max = row.max == null ? null : Number(row.max);
  if (min == null && max != null) return `<= ${max}`;
  if (max == null && min != null) return `>= +${min}`;
  if (min != null && max != null) {
    const minLabel = min > 0 ? `+${min}` : `${min}`;
    const maxLabel = max > 0 ? `+${max}` : `${max}`;
    return `${minLabel}..${maxLabel}`;
  }
  return "any";
}

function hitIndexLabel(value, signed) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return number > 0 && signed ? `+${number}` : String(number);
}

function renderHitTableCells(table, startIndex, signed) {
  if (!Array.isArray(table)) return "";
  return table.map((pct, index) => {
    const label = Number(startIndex) + index;
    return `
      <span class="hit-cell">
        <span class="mono">${escapeHtml(hitIndexLabel(label, signed))}</span> → ${escapeHtml(formatPct(pct))}
      </span>`;
  }).join("");
}

function renderHitDetail(action, monsterLevel) {
  const spec = action.hit_rate_spec;
  const handler = spec?.handler ?? action.hit_formula_id;
  const label = action.hit_rate ||
    (action.hit_rate_pct != null ? formatPct(action.hit_rate_pct) : "");
  if (!spec) {
    return label ? `<div class="skill-hit-detail">Hit: ${escapeHtml(label)}</div>` : "";
  }
  if (spec.kind === "flat") return "";
  if (spec.kind === "level_diff") {
    const rows = Array.isArray(spec.rows) ? spec.rows : [];
    const cells = rows.map((row) => `
      <span class="hit-cell">
        <span class="mono">${escapeHtml(formatLevelRange(row))}</span> → ${escapeHtml(formatPct(row.pct))}
      </span>`).join("");
    if (Number(action.hit_formula_id) === 9 || Number(spec.handler) === 9) {
      return `
        <div class="hit-block hit-level9">
          <div class="hit-block-title">Slowdown / Speed Down hit table (formula 9): attacker level − target level</div>
          <div class="hit-grid">${cells}</div>
          <div class="hit-note">Monster level ${escapeHtml(String(monsterLevel))} (attacker level). LCK and Lucky Word do not affect this table.</div>
        </div>`;
    }
    return `
      <div class="hit-block">
        <div class="hit-block-title">Level-difference hit table (formula ${escapeHtml(String(handler))}): attacker level − target level</div>
        <div class="hit-grid">${cells}</div>
      </div>`;
  }
  if (spec.kind === "lck_diff" || spec.kind === "special") {
    const table = Array.isArray(spec.table) ? spec.table : [];
    const minIndex = Number.isFinite(Number(spec.min_index)) ? Number(spec.min_index) : -4;
    const cells = renderHitTableCells(table, minIndex, spec.kind === "lck_diff");
    const title = spec.kind === "lck_diff"
      ? `LCK difference hit table (formula ${escapeHtml(String(handler))}): index ${escapeHtml(spec.index || "target LCK - attacker LCK + 4")}`
      : `Special hit formula ${escapeHtml(String(handler))}`;
    const parts = [`<div class="hit-block-title">${title}</div>`];
    if (spec.kind === "special" && spec.formula) {
      parts.push(`<div class="hit-note">${escapeHtml(spec.formula)}</div>`);
    }
    if (cells) parts.push(`<div class="hit-grid">${cells}</div>`);
    if (spec.kind === "special" && spec.index) {
      parts.push(`<div class="hit-note">Index: ${escapeHtml(spec.index)}</div>`);
    }
    if (spec.kind === "special" && spec.exception) {
      const ids = Array.isArray(spec.exception.monster_ids)
        ? spec.exception.monster_ids.join(", ")
        : "";
      parts.push(`<div class="hit-note">Exception: ${escapeHtml(formatPct(spec.exception.pct))} for target monster ids ${escapeHtml(ids)}.</div>`);
    }
    return `<div class="hit-block">${parts.join("")}</div>`;
  }
  if (spec.kind === "lck_self") {
    const table = Array.isArray(spec.table) ? spec.table : [];
    const minIndex = Number.isFinite(Number(spec.min_index)) ? Number(spec.min_index) : 0;
    const cells = renderHitTableCells(table, minIndex, false);
    return `
      <div class="hit-block">
        <div class="hit-block-title">Attacker LCK hit table (formula ${escapeHtml(String(handler))}): index ${escapeHtml(spec.index || "attacker LCK")}</div>
        <div class="hit-grid">${cells}</div>
      </div>`;
  }
  if (spec.kind === "arm") {
    const detail = [spec.formula, spec.note].filter(Boolean).join(" · ");
    return detail
      ? `<div class="skill-hit-detail">Hit formula ${escapeHtml(String(handler))}: ${escapeHtml(detail)}</div>`
      : "";
  }
  if (spec.kind === "eva") {
    const formula = spec.formula ||
      (spec.mode ? String(spec.mode).replace(/_/g, " ") : label);
    return formula
      ? `<div class="skill-hit-detail">Hit formula ${escapeHtml(String(handler))}: ${escapeHtml(formula)}</div>`
      : "";
  }
  const detail = [spec.formula, spec.note].filter(Boolean).join(" · ");
  if (detail) {
    return `<div class="skill-hit-detail">Hit formula ${escapeHtml(String(handler))}: ${escapeHtml(detail)}</div>`;
  }
  return label ? `<div class="skill-hit-detail">Hit: ${escapeHtml(label)}</div>` : "";
}

function statusCategoryInfo(category) {
  if (category === "ailment") return { cls: "ailment", label: "Ailment" };
  if (category === "action_flag") return { cls: "action-flag", label: "Action flag" };
  if (category === "status_flag") return { cls: "status-flag", label: "Status flag" };
  if (!category) return { cls: "status-other", label: "Status" };
  return { cls: "status-other", label: String(category) };
}

function renderStatusBadges(action) {
  const statuses = Array.isArray(action.statuses) ? action.statuses : [];
  if (!statuses.length) return "";
  const badges = statuses.map((status) => {
    const info = statusCategoryInfo(status.category);
    const chance = formatPct(status.chance_pct ?? action.status_chance_pct ?? 0);
    const titleParts = [
      `${status.name || "Status"}${status.bit ? ` (${status.bit})` : ""}`,
      info.label,
      `${chance} per bit`,
    ];
    if (status.ps_resist_skill) titleParts.push(`PS resist: ${status.ps_resist_skill}`);
    if (status.affected_by_ps_rank != null) {
      titleParts.push(`Affected by PS rank: ${status.affected_by_ps_rank ? "yes" : "no"}`);
    }
    if (status.note) titleParts.push(status.note);
    return `
      <span class="status-badge ${info.cls}" title="${escapeHtml(titleParts.join(" · "))}">
        <span class="status-name">${escapeHtml(status.name || "Status")}</span>
        <span class="status-chance">${escapeHtml(chance)}</span>
        <span class="status-cat">${escapeHtml(info.label)}</span>
      </span>`;
  }).join("");
  const notes = statuses.filter((status) => status.note).map((status) => `
    <div class="status-note"><span class="mono">${escapeHtml(status.bit || "")}</span> ${escapeHtml(status.name || "")}: ${escapeHtml(status.note)}</div>
  `).join("");
  return `
    <div class="skill-statuses">
      <div class="skill-status-badges">${badges}</div>
      ${notes ? `<div class="skill-status-notes">${notes}</div>` : ""}
    </div>`;
}

function renderDefendBadge(skill, action) {
  const rawFlags = String(skill.skill_flags ?? "");
  const flags = Number.parseInt(rawFlags, 16);
  if (!Number.isFinite(flags)) return "";
  const klass = flags & 3;
  const category = Number(action?.subtype ?? 0) & 0x0f;
  if (klass === 0) {
    const title =
      "Up P Defend (PS 15) applies: Physical/ARM class (flags & 3 == 0), " +
      "party target, battle flag 14 clear. Rank 1..3 subtracts 5/10/15 from s1.";
    return `<span class="skill-tag skill-defend skill-defend-p" title="${escapeHtml(title)}">Up P Defend</span>`;
  }
  if (klass === 1 && (category === 0 || category === 1 || category === 8)) {
    const title =
      "Up M Defend (PS 16) applies: Crest Sorcery (flags & 3 == 1), " +
      `action category ${category} (allowed 0/1/8), party target, battle flag 14 clear. ` +
      "Rank 1..3 subtracts 5/10/15 from s1.";
    return `<span class="skill-tag skill-defend skill-defend-m" title="${escapeHtml(title)}">Up M Defend</span>`;
  }
  return "";
}

function renderSkills(monster) {
  const bySlot = skillById(monster);
  let html = "";
  for (let slot = 0; slot < 8; slot++) {
    const skill = bySlot.get(slot);
    if (!skill || skill.id === 65535) {
      html += `
        <div class="skill-card empty">
          <div class="skill-head">
            <span class="slot-label">Slot ${slot}</span>
            <span class="skill-name">— empty —</span>
          </div>
        </div>`;
      continue;
    }
    const action = skill.action || {};
    const effect = action.effect || {};
    const formulaUnlifted = action.formula_supported === false || effect.supported === false;
    const range = formulaUnlifted ? null : describeDamageRange(skill);
    const tags = [];
    if (skill.skill_class) tags.push(`<span class="skill-tag">${escapeHtml(skill.skill_class)}</span>`);
    const defendBadge = renderDefendBadge(skill, action);
    if (defendBadge) tags.push(defendBadge);
    const elements = action.elements || [];
    if (elements.length) {
      tags.push(`<span class="skill-tag">${escapeHtml(elements.join(", "))}</span>`);
    }
    const hitLabel = action.hit_rate ||
      (action.hit_rate_pct != null ? formatPct(action.hit_rate_pct) : "");
    if (hitLabel) {
      tags.push(`<span class="skill-tag skill-hit" title="Hit formula ${escapeHtml(String(action.hit_formula_id ?? "—"))}">Hit: ${escapeHtml(hitLabel)}</span>`);
    }
    if (action.scope) {
      tags.push(`<span class="skill-tag skill-scope" title="Scope id ${escapeHtml(String(action.scope_id ?? "—"))}">Scope: ${escapeHtml(action.scope)}</span>`);
    }
    const titleParts = [];
    if (action.summary) titleParts.push(action.summary);
    if (effect.summary) titleParts.push(effect.summary);
    if (effect.notes) titleParts.push(effect.notes);
    if (range?.title) titleParts.push(range.title);
    if (skill.skill_flags) titleParts.push(`Flags ${skill.skill_flags}`);
    const description = skill.description
      ? `<div class="skill-desc">${escapeHtml(skill.description)}</div>`
      : "";
    let primaryHtml = "";
    let effectHtml = "";
    if (formulaUnlifted) {
      const slotText = effect.slot || action.formula_id || "—";
      const note = effect.notes || action.damage?.note || effect.summary ||
        "Behavior is not inferred.";
      primaryHtml = `
        <div class="skill-unlifted">
          <span class="skill-unlifted-tag">Formula slot unlifted</span>
          <span class="mono">${escapeHtml(String(slotText))}</span>
        </div>`;
      effectHtml = `<div class="skill-effect-note">${escapeHtml(note)}</div>`;
    } else if (range) {
      primaryHtml = `<span class="skill-damage" title="${escapeHtml(range.title)}">${escapeHtml(range.label)}</span>`;
    } else {
      const summary = effect.summary || action.damage?.note || action.summary || "No effect description.";
      const summaryTitle = [
        action.formula_id ? `Formula ${action.formula_id}` : "",
        action.formula || "",
      ].filter(Boolean).join(" · ");
      primaryHtml = `<div class="skill-effect"${summaryTitle ? ` title="${escapeHtml(summaryTitle)}"` : ""}>${escapeHtml(summary)}</div>`;
      const note = effect.notes || action.damage?.note || "";
      if (note && note !== summary) {
        effectHtml = `<div class="skill-effect-note">${escapeHtml(note)}</div>`;
      }
    }
    const hitDetailHtml = renderHitDetail(action, monster.level);
    const statusHtml = renderStatusBadges(action);
    html += `
      <div class="skill-card" title="${escapeHtml(titleParts.join(" · "))}">
        <div class="skill-head">
          <span class="slot-label">Slot ${slot}</span>
          <span class="skill-name">${escapeHtml(skill.name)}</span>
          <span class="skill-id mono">#${escapeHtml(String(skill.id))}</span>
        </div>
        <div class="skill-meta">
          ${range ? primaryHtml : ""}
          ${tags.join("")}
        </div>
        ${range ? "" : primaryHtml}
        ${effectHtml}
        ${hitDetailHtml}
        ${statusHtml}
        ${description}
      </div>`;
  }
  els.skillSlots.innerHTML = html;
}

function formatTargeting(entry, targetMode) {
  if (!entry) return TARGET_MODES[targetMode] || `mode ${targetMode}`;
  return entry.targeting ||
    entry.target_mode_label ||
    TARGET_MODES[targetMode] ||
    `mode ${targetMode}`;
}

function renderAI(monster) {
  const ai = monster.ai || {};
  const rows = ai.rows || [];
  const rowsByNumber = new Map(rows.map((row) => [row.row, row]));
  const skills = [];
  for (const slot of monster.skill_slots || []) skills[slot.slot] = slot;

  let html = "";
  for (let rowNumber = 0; rowNumber < 8; rowNumber++) {
    const row = rowsByNumber.get(rowNumber);
    const disabled = !row || Number(row.condition_id) === 0;
    const rowClass = disabled ? "ai-row disabled" : "ai-row";
    if (disabled) {
      html += `
        <div class="${rowClass}">
          <div class="ai-row-head">
            <span class="row-index">Row ${rowNumber}</span>
            <span class="ai-condition"><span class="cond-id mono">0x00</span>Disabled</span>
          </div>
        </div>`;
      continue;
    }

    const condHex = row.condition_id_hex ||
      `0x${Number(row.condition_id).toString(16).padStart(2, "0")}`;
    const entriesBySlot = new Map((row.entries || []).map((entry) => [entry.slot, entry]));
    let slotsHtml = "";
    for (let slot = 0; slot < 8; slot++) {
      const byte = Number(row.action_bytes?.[slot] || 0);
      const entry = entriesBySlot.get(slot);
      if (!byte && !entry) {
        slotsHtml += `<div class="ai-slot empty"><span class="ai-skill">—</span></div>`;
        continue;
      }
      const slotSkill = skills[slot];
      const skillId = entry?.skill_id ?? slotSkill?.id;
      const skillName = entry?.skill ?? slotSkill?.name ?? (skillId != null ? `Skill ${skillId}` : "—");
      const probabilityIndex = (byte >> 5) & 7;
      const chance = entry?.chance_pct ?? PROB_VALUES[probabilityIndex];
      const targetMode = entry?.target_mode ?? (byte & 31);
      const targetLabel = formatTargeting(entry, targetMode);
      const targetModeLabel = entry?.target_mode_label ||
        TARGET_MODES[targetMode] ||
        `mode ${targetMode}`;
      const effectiveChance = entry?.effective_chance_pct;
      const titleParts = [];
      if (entry?.target_mode_label) titleParts.push(entry.target_mode_label);
      if (entry?.targeting) titleParts.push(entry.targeting);
      if (effectiveChance != null) {
        titleParts.push(`effective ${formatPct(effectiveChance)} after earlier slot rolls`);
      }
      slotsHtml += `
        <div class="ai-slot" title="${escapeHtml(titleParts.join(" · "))}">
          <span class="ai-skill">S${slot}: ${escapeHtml(skillName)}</span>
          <div class="ai-tags">
            <span class="ai-prob" title="raw slot chance">${escapeHtml(formatPct(chance))}</span>
            ${effectiveChance != null ? `<span class="ai-eff" title="effective chance after earlier slot rolls">eff ${escapeHtml(formatPct(effectiveChance))}</span>` : ""}
          </div>
          <div class="ai-targeting" title="target mode ${escapeHtml(String(targetMode))} · ${escapeHtml(targetModeLabel)}">${escapeHtml(targetLabel)} <span class="mono ai-mode">tm ${escapeHtml(String(targetMode))}</span></div>
        </div>`;
    }

    const actions = Array.isArray(row.actions) ? row.actions : [];
    const multiSlotActions = actions.filter(
      (action) => Array.isArray(action.slots) && action.slots.length > 1
    );
    let aggregatedHtml = "";
    if (multiSlotActions.length) {
      const items = multiSlotActions.map((action) => {
        const slotLabel = action.slots.map((slot) => `S${slot}`).join(" + ");
        const targetText = Array.isArray(action.targeting) && action.targeting.length
          ? action.targeting.join(" / ")
          : (Array.isArray(action.target_modes)
            ? action.target_modes.map((mode) => TARGET_MODES[mode] || `mode ${mode}`).join(" / ")
            : "");
        const actionName = action.skill ||
          (action.skill_id != null ? `Skill ${action.skill_id}` : "—");
        return `
          <span class="ai-aggregate-item" title="${escapeHtml(targetText)}">
            <span class="ai-agg-name">${escapeHtml(actionName)}</span>
            <span class="ai-agg-chance mono">${escapeHtml(formatPct(action.effective_chance_pct))}</span>
            <span class="ai-agg-slots mono">slots ${escapeHtml(slotLabel)}</span>
          </span>`;
      }).join("");
      aggregatedHtml = `
        <div class="ai-aggregated">
          <span class="ai-agg-label">Aggregated effective chance:</span>
          ${items}
        </div>`;
    }

    const condNote = CONDITION_NOTES[Number(row.condition_id)];
    const condNoteHtml = condNote
      ? `<div class="ai-cond-note">${escapeHtml(condNote)}</div>`
      : "";
    html += `
      <div class="${rowClass}">
        <div class="ai-row-head">
          <span class="row-index">Row ${rowNumber}</span>
          <span class="ai-condition"><span class="cond-id mono">${escapeHtml(condHex)}</span>${escapeHtml(row.condition || "")}</span>
          <span class="ai-row-chances">
            <span class="ai-commit" title="chance this row queues an action">Commit ${escapeHtml(formatPct(row.commit_chance_pct))}</span>
            <span class="ai-noaction" title="chance all slot rolls fail">No action ${escapeHtml(formatPct(row.no_action_chance_pct))}</span>
          </span>
        </div>
        <div class="ai-slots">${slotsHtml}</div>
        ${aggregatedHtml}
        ${condNoteHtml}
      </div>`;
  }

  const fallback = ai.fallback || null;
  if (fallback) {
    const skillId = fallback.skill_id;
    const hasSkill = skillId != null && Number(skillId) !== 65535 && Boolean(fallback.skill);
    const fallbackSkill = hasSkill
      ? fallback.skill
      : (skillId != null && Number(skillId) !== 65535
        ? `Skill ${skillId}`
        : "— empty slot —");
    const fallbackSlot = fallback.slot ?? 0;
    const targetMode = fallback.target_mode ?? 0;
    const fallbackTarget = fallback.targeting ||
      TARGET_MODES[targetMode] ||
      `mode ${targetMode}`;
    const fallbackNote = skillId == null || Number(skillId) === 65535
      ? `Skill slot ${fallbackSlot} is empty on this record.`
      : "";
    html += `
      <div class="ai-row ai-fallback">
        <div class="ai-row-head">
          <span class="row-index">Fallback</span>
          <span class="ai-condition"><span class="cond-id mono">${escapeHtml(fallback.trigger || "all 8 rows failed")}</span>slot ${escapeHtml(String(fallbackSlot))}, target mode ${escapeHtml(String(targetMode))}</span>
        </div>
        <div class="ai-fallback-line">
          <span class="ai-fallback-skill">Slot ${escapeHtml(String(fallbackSlot))}: ${escapeHtml(fallbackSkill)}${hasSkill ? ` <span class="mono">#${escapeHtml(String(skillId))}</span>` : ""}</span>
          <span class="ai-target">${escapeHtml(fallbackTarget)}</span>
          <span class="ai-target mono">target mode ${escapeHtml(String(targetMode))}</span>
        </div>
        ${fallbackNote ? `<div class="ai-cond-note">${escapeHtml(fallbackNote)}</div>` : ""}
      </div>`;
  }

  els.aiTable.innerHTML = html;
}

function packRoleLabel(slot) {
  const value = Number(slot);
  if (value === 34) return "parent record (slot 34)";
  if (value === 35) return "part record (slot 35)";
  if (value === 36) return "part record (slot 36)";
  return `slot ${slot}`;
}

function renderPackIndicator(monster) {
  if (!els.identityPack) return;
  const group = state.monsters
    .filter((entry) =>
      entry.toc_index === monster.toc_index &&
      [34, 35, 36].includes(Number(entry.slot))
    )
    .sort((a, b) =>
      Number(a.slot) - Number(b.slot) || a.monster_id - b.monster_id
    );
  if (group.length < 2) {
    els.identityPack.innerHTML = "";
    els.identityPack.classList.add("hidden");
    return;
  }
  const siblings = group.filter((entry) => entry.monster_id !== monster.monster_id);
  const siblingButtons = siblings.map((entry) => `
    <button type="button" class="pack-btn" data-pack-monster="${escapeHtml(String(entry.monster_id))}">
      ${escapeHtml(entry.name)} (#${escapeHtml(String(entry.monster_id))}) · ${escapeHtml(packRoleLabel(entry.slot))}
    </button>
  `).join("");
  els.identityPack.innerHTML = `
    <div class="pack-title">Multipart pack · TOC index ${escapeHtml(String(monster.toc_index))}</div>
    <div class="pack-role">Current: ${escapeHtml(packRoleLabel(monster.slot))} · monster #${escapeHtml(String(monster.monster_id))}</div>
    ${siblingButtons ? `<div class="pack-siblings">${siblingButtons}</div>` : ""}
  `;
  els.identityPack.classList.remove("hidden");
}

function renderRedPower(monster) {
  const entries = Array.isArray(monster.red_power) ? monster.red_power : [];
  if (!entries.length) {
    els.redPowerList.innerHTML = "";
    els.redPowerCard.classList.add("hidden");
    return;
  }
  els.redPowerCard.classList.remove("hidden");
  els.redPowerList.innerHTML = entries.map((entry) => {
    const name = entry.name || (entry.skill_id != null ? `Skill ${entry.skill_id}` : "Red Power");
    const skillId = entry.skill_id != null ? String(entry.skill_id) : "—";
    const slot = entry.slot != null ? String(entry.slot) : "—";
    const description = entry.description || "No description.";
    return `
      <div class="red-power-entry">
        <div class="red-power-head">
          <span class="red-power-name">${escapeHtml(name)}</span>
          <span class="red-power-meta mono">skill #${escapeHtml(skillId)}</span>
          <span class="red-power-meta mono">slot ${escapeHtml(slot)}</span>
        </div>
        <div class="red-power-desc">${escapeHtml(description)}</div>
      </div>`;
  }).join("");
}

function decodeElementMask(mask) {
  let value = 0;
  if (typeof mask === "number") {
    value = mask & 0xff;
  } else {
    const parsed = Number.parseInt(String(mask ?? "0"), 16);
    value = Number.isFinite(parsed) ? parsed & 0xff : 0;
  }
  const hex = `0x${value.toString(16).padStart(2, "0")}`;
  const names = ELEMENTS
    .filter((element) => (value & element.bit) !== 0)
    .map((element) => element.name);
  return { value, hex, names };
}

function renderElementReactions(monster) {
  const rules = Array.isArray(monster.element_reactions) ? monster.element_reactions : [];
  if (!rules.length) {
    els.elementReactions.innerHTML =
      `<div class="reaction-empty">No reactive elemental rules on this record (bytes +296..+307 are all zero).</div>`;
    return;
  }
  els.elementReactions.innerHTML = rules.map((rule) => {
    const prev = decodeElementMask(rule.prev_mask);
    const curr = decodeElementMask(rule.curr_mask);
    const stat = rule.stat || "—";
    const pctValue = Number(rule.pct ?? 0);
    const pctLabel = rule.pct != null ? formatPct(rule.pct) : "—";
    const prevNames = prev.names.length ? prev.names.join(", ") : "none";
    const currNames = curr.names.length ? curr.names.join(", ") : "none";
    const neverMatches = curr.value === 0;
    const zeroPct = pctValue === 0;
    const inert = neverMatches || zeroPct;
    let explanation;
    if (neverMatches) {
      const pctText = zeroPct
        ? ` pct is also ${pctLabel}, so a hypothetical match would still add base_${stat} * 0 / 100 = 0 to the ${stat} delta.`
        : ` A match would add base_${stat} * ${pctValue} / 100 to the ${stat} delta, but no element can match.`;
      explanation =
        `Inert rule: curr_mask is 0x00 (no element bit), so no elemental hit history can match it and it adds nothing to the ${stat} delta.` +
        pctText +
        (prev.value === 0 ? " prev_mask 0 is irrelevant while curr_mask is 0." : "");
    } else if (zeroPct) {
      const matchText = prev.value === 0
        ? `a current ${currNames} hit`
        : `a previous ${prevNames} hit followed by ${currNames}`;
      explanation =
        `Inert rule: it can match ${matchText}, but pct is ${pctLabel}, so it adds ` +
        `base_${stat} * 0 / 100 = 0 to the ${stat} delta.`;
    } else {
      const matchText = prev.value === 0
        ? `prev_mask 0 matches the current element only (${currNames})`
        : `requires a previous ${prevNames} hit followed by ${currNames}`;
      explanation =
        `After a matching elemental hit history, rule ${rule.rule ?? "—"} adds ` +
        `base_${stat} * ${pctValue} / 100 to the ${stat} delta; ${matchText}.`;
    }
    const rawTitle = Array.isArray(rule.raw)
      ? ` · raw [${rule.raw.join(", ")}]`
      : "";
    return `
      <div class="reaction-entry${inert ? " reaction-inert-entry" : ""}" title="${escapeHtml(`record rule ${rule.rule ?? "—"}${rawTitle}`)}">
        <div class="reaction-head">
          <span class="reaction-rule mono">Rule ${escapeHtml(String(rule.rule ?? "—"))}</span>
          ${inert ? `<span class="reaction-inert-badge">Inert</span>` : ""}
          <span class="reaction-mask">prev <span class="mono">${escapeHtml(prev.hex)}</span> · ${escapeHtml(prevNames)}</span>
          <span class="reaction-mask">curr <span class="mono">${escapeHtml(curr.hex)}</span> · ${escapeHtml(currNames)}</span>
          <span class="reaction-stat">${escapeHtml(stat)} <strong>${escapeHtml(pctLabel)}</strong></span>
        </div>
        <div class="reaction-desc">${escapeHtml(explanation)}</div>
      </div>`;
  }).join("");
}

function renderToolbar(monster) {
  if (!monster) return;
  els.monsterTitle.textContent = monster.name;
  els.monsterSubtitle.textContent =
    `Monster #${monster.monster_id} · Album row ${monster.album_id} · ` +
    `Lv ${monster.level} · ${formatNumber(monster.hp)} HP`;
}

function selectMonster(id, { updateHash = true } = {}) {
  const monster = state.monsterById.get(id);
  if (!monster) return;
  if (state.selectedId === id) return;
  state.selectedId = id;
  if (updateHash) {
    try {
      history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#monster=${id}`
      );
    } catch {
      window.location.hash = `monster=${id}`;
    }
  }
  renderMonsterList();
  renderToolbar(monster);
  renderRecord(monster);
  loadModelForMonster(monster).catch((err) => {
    console.error(err);
    els.hudTitle.textContent = `Error loading monster #${id}`;
    els.hudStats.textContent = err.message;
  });
}

function stepMonster(delta) {
  if (!state.filtered.length) return;
  const index = state.filtered.findIndex((monster) => monster.monster_id === state.selectedId);
  const next = index < 0 ? 0 : Math.min(state.filtered.length - 1, Math.max(0, index + delta));
  if (state.filtered[next]) selectMonster(state.filtered[next].monster_id);
}

async function loadMonsterData() {
  const response = await fetch(MONSTER_DATA_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load monster data at ${MONSTER_DATA_URL} (HTTP ${response.status}).`);
  }
  const payload = await response.json();
  state.data = payload;
  state.monsters = (payload.monsters || [])
    .slice()
    .sort((a, b) => a.monster_id - b.monster_id);
  state.monsterById = new Map(state.monsters.map((monster) => [monster.monster_id, monster]));

  const hashMatch = window.location.hash.match(/monster=(\d+)/);
  const wanted = hashMatch ? Number(hashMatch[1]) : null;
  const initial =
    (wanted != null && state.monsterById.get(wanted)) || state.monsters[0] || null;
  if (initial) {
    selectMonster(initial.monster_id, { updateHash: false });
  } else {
    els.monsterTitle.textContent = "No monsters found";
    els.monsterSubtitle.textContent = "The monster data file has no records.";
  }
}

// ---------- Shared model source / disc extraction flow ----------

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
  state.modelByToc = buildModelIndex(data);
  const monster = currentMonster();
  if (monster) {
    renderIdentityHint(monster);
    await loadModelForMonster(monster);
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

async function initModelSource() {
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
    setUploadPrompt();
    return;
  }

  setUploadPrompt();
}

// ---------- Events / init ----------

els.monsterSearch.addEventListener("input", renderMonsterList);
els.monsterList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-monster]");
  if (!button) return;
  selectMonster(Number(button.dataset.monster));
});
els.identityPack.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-pack-monster]");
  if (!button) return;
  selectMonster(Number(button.dataset.packMonster));
});

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  if (e.repeat) return;
  if (e.code === "Space") {
    e.preventDefault();
    els.playPauseBtn.click();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    stepMonster(-1);
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    stepMonster(1);
  } else if (e.key === ",") {
    stepAnimationFrame(-1);
  } else if (e.key === ".") {
    stepAnimationFrame(1);
  }
});

window.addEventListener("hashchange", () => {
  const match = window.location.hash.match(/monster=(\d+)/);
  if (!match) return;
  const id = Number(match[1]);
  if (id !== state.selectedId && state.monsterById.has(id)) {
    selectMonster(id, { updateHash: false });
  }
});

async function init() {
  displayManager.syncFromDOM(els);
  syncPlaybackUI();
  animate();

  try {
    await loadMonsterData();
  } catch (err) {
    console.error(err);
    els.hudTitle.textContent = "Monster data load error";
    els.hudStats.textContent = err.message;
    els.monsterTitle.textContent = "Monster Album";
    els.monsterSubtitle.textContent = err.message;
    return;
  }

  try {
    await initModelSource();
  } catch (err) {
    console.error(err);
    els.hudTitle.textContent = "Model source load error";
    els.hudStats.textContent = err.message;
  }
}

init();

window.addEventListener("pageshow", () => {
  displayManager.syncFromDOM(els);
  syncPlaybackUI();
});
