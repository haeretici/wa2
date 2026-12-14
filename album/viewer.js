import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createViewerControls, isTypingTarget } from "../js/viewer-controls.js";
import { createDisplayManager } from "../js/viewer-display.js";
import { createImportModal } from "../js/import-modal.js";
import { extractWa2Models } from "../js/wa2_models.js";
import {
  detectStaticFile,
  readSharedDisc,
  readStoredManifest,
  readStoredModel,
  readStoredModelKeys,
  saveSharedDisc,
  saveStoredModels,
  saveStoredManifest,
} from "../js/storage.js";

const FPS = 30;
const STATIC_MANIFEST = "../assets/wa2/manifest.json";
const MONSTER_DATA_URL = "data/monsters.json";

const STAT_NAMES = ["STR", "VIT", "SOR", "RES", "ATP", "DFP", "MGR", "EVA", "LCK"];
const PROB_VALUES = [0, 5, 10, 25, 50, 70, 90, 100];
const TARGET_MODES = {
  0: "random",
  1: "lowest HP",
  2: "random (2)",
  5: "ally",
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
  statGrid: document.getElementById("statGrid"),
  rewardDropItem: document.getElementById("rewardDropItem"),
  rewardDropRate: document.getElementById("rewardDropRate"),
  rewardStealItem: document.getElementById("rewardStealItem"),
  elementTable: document.getElementById("elementTable"),
  skillSlots: document.getElementById("skillSlots"),
  aiTable: document.getElementById("aiTable"),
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
    els.monsterList.innerHTML = state.filtered.map((monster) => `
      <button type="button" class="monster-item${monster.monster_id === state.selectedId ? " active" : ""}"
        data-monster="${monster.monster_id}">
        <div class="row">
          <span class="name">${escapeHtml(monster.name)}</span>
          <span class="mono">#${monster.monster_id}</span>
        </div>
        <div class="meta">Lv ${monster.level} · ${formatNumber(monster.hp)} HP · Album row ${monster.album_id}</div>
      </button>
    `).join("");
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
}

function skillById(monster) {
  return new Map((monster.skills || []).map((skill) => [skill.slot, skill]));
}

function describeDamage(skill) {
  const damage = skill.action?.damage;
  if (!damage) return { label: "—", title: "" };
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
  if (kind === "none" || kind === "support" || kind === "dispel") {
    return { label: "No damage", title: damage.note || kind };
  }
  return { label: "No damage formula", title: damage.note || kind || "" };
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
    const damage = describeDamage(skill);
    const tags = [];
    if (skill.skill_class) tags.push(`<span class="skill-tag">${escapeHtml(skill.skill_class)}</span>`);
    const elements = action.elements || [];
    if (elements.length) {
      tags.push(`<span class="skill-tag">${escapeHtml(elements.join(", "))}</span>`);
    }
    if (action.hit_rate) {
      tags.push(`<span class="skill-tag">${escapeHtml(action.hit_rate)}</span>`);
    }
    const titleParts = [];
    if (action.summary) titleParts.push(action.summary);
    if (damage.title) titleParts.push(damage.title);
    if (action.statuses && action.statuses.length) {
      titleParts.push(
        `Statuses: ${action.statuses.map((s) => `${s.name} ${s.chance_pct}%`).join(", ")}`
      );
    }
    const description = skill.description
      ? `<div class="skill-desc">${escapeHtml(skill.description)}</div>`
      : "";
    html += `
      <div class="skill-card" title="${escapeHtml(titleParts.join(" · "))}">
        <div class="skill-head">
          <span class="slot-label">Slot ${slot}</span>
          <span class="skill-name">${escapeHtml(skill.name)}</span>
          <span class="skill-id mono">#${skill.id}</span>
        </div>
        <div class="skill-meta">
          <span class="skill-damage" title="${escapeHtml(damage.title)}">${escapeHtml(damage.label)}</span>
          ${tags.join("")}
        </div>
        ${description}
      </div>`;
  }
  els.skillSlots.innerHTML = html;
}

function renderAI(monster) {
  const rows = monster.ai?.rows || [];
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
      const targetLabel = TARGET_MODES[targetMode] || `mode ${targetMode}`;
      const titleParts = [];
      if (entry?.targeting) titleParts.push(entry.targeting);
      if (entry?.effective_chance_pct != null) {
        titleParts.push(`effective ${formatPct(entry.effective_chance_pct)} after row fallthrough`);
      }
      slotsHtml += `
        <div class="ai-slot" title="${escapeHtml(titleParts.join(" · "))}">
          <span class="ai-skill">S${slot}: ${escapeHtml(skillName)}</span>
          <div class="ai-tags">
            <span class="ai-prob">${escapeHtml(formatPct(chance))}</span>
            <span class="ai-target">${escapeHtml(targetLabel)}</span>
          </div>
        </div>`;
    }

    html += `
      <div class="${rowClass}">
        <div class="ai-row-head">
          <span class="row-index">Row ${rowNumber}</span>
          <span class="ai-condition"><span class="cond-id mono">${escapeHtml(condHex)}</span>${escapeHtml(row.condition || "")}</span>
        </div>
        <div class="ai-slots">${slotsHtml}</div>
      </div>`;
  }
  els.aiTable.innerHTML = html;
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

let fieldItemSpotsPromise = null;

function loadFieldItemSpots() {
  if (!fieldItemSpotsPromise) {
    fieldItemSpotsPromise = fetch("../map/data/worldmap.json", {
      cache: "no-store",
    })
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
  const name = sourceName || file.name || "Wild Arms 2 disc image";
  importModal.setProgress(
    storeDisc
      ? `Saving ${name} in IndexedDB…`
      : `Rebuilding models from cached ${name}…`,
    0.01
  );
  if (storeDisc) {
    try {
      await saveSharedDisc(file, name);
    } catch (err) {
      console.warn("Could not cache the disc image in IndexedDB.", err);
    }
  }

  state.sessionModels.clear();
  const fieldItemSpots = await loadFieldItemSpots();
  const pending = [];
  const flush = async () => {
    if (!pending.length) return;
    const batch = pending.splice(0);
    try {
      await saveStoredModels(batch, name);
    } catch (err) {
      console.warn("Could not cache extracted models in IndexedDB.", err);
      for (const model of batch) {
        state.sessionModels.set(model.id, model.bytes);
      }
    }
  };

  const manifest = await extractWa2Models(file, {
    fieldItemSpots,
    onProgress: (message, ratio) =>
      importModal.setProgress(
        message,
        0.04 + Math.min(1, Math.max(0, ratio || 0)) * 0.90
      ),
    onModel: async (result) => {
      pending.push(result);
      if (pending.length >= 16) await flush();
    },
  });
  await flush();

  importModal.setProgress("Saving model manifest in IndexedDB…", 0.97);
  try {
    await saveStoredManifest(manifest, name);
  } catch (err) {
    console.warn("Could not cache the model manifest in IndexedDB.", err);
  }

  importModal.setProgress("Ready", 1);
  importModal.hide();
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

function setUploadPrompt() {
  els.hudTitle.textContent = "Load a Wild Arms 2 disc";
  els.hudStats.textContent =
    "Drop or choose a game .bin file to extract the Wild Arms 2 models in your browser.";
  importModal.show();
}

async function initModelSource() {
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

  const storedManifest = await readStoredManifest();
  const storedKeys = await readStoredModelKeys();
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
    els.hudTitle.textContent = "Preparing models…";
    els.hudStats.textContent =
      "Rebuilding the Wild Arms 2 models from the disc image saved in this browser.";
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
