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
  loadAllProfiles,
  saveProfile,
  deleteProfile,
  loadMeta,
  saveMeta,
  isMemoryOnly,
} from "./storage.js";
import {
  STAT_NAMES,
  EQUIP_CAPS,
  FINAL_CAPS,
  ELEMENTS,
  STATUS_BITS,
  PS_RESIST_ROWS,
  PS_BLOCK_CHANCE,
  WARD_GEAR,
  HIT_LEVEL_TABLES,
  LCK_DIFF_TABLES,
  LCK_SELF_TABLES,
  clamp,
  toInt,
  formatNumber,
  computeStats,
  getArmState,
  computeSkill,
  evaluateHit,
  decodeStatusMask,
  elementMaskFromNames,
  createBaseAttackSkill,
  getSkillFpCost,
} from "./rules.js";

const FPS = 30;
const KNIGHT_BLAZER_MODEL_TOC = 334;
const STATIC_MANIFEST = "../assets/wa2/manifest.json";
const DATA_URL = "data/characters.json";
const MONSTER_DATA_URL = "../album/data/monsters.json";
const SLOT_DEFS = [
  { key: "weapon", label: "Weapon", bit: 0x01 },
  { key: "gear", label: "Gear", bit: 0x02 },
  { key: "body", label: "Body", bit: 0x04 },
  { key: "head", label: "Head", bit: 0x08 },
  { key: "medium", label: "Medium", bit: 0x10 },
];

const DEFAULT_TARGET = {
  level: 99,
  dfp: 0,
  mgr: 0,
  res: 0,
  eva: 0,
  lck: 2,
  vit: 100,
  monsterId: 0,
  selectedMonsterId: null,
  monsterAffinity: { half: 0, resist: 0, absorb: 0, weak: 0 },
  byte2046: 0,
  gella: 0,
  affinity: "neutral",
  defend: false,
};

const state = {
  data: null,
  characters: [],
  charById: new Map(),
  itemsById: new Map(),
  armsById: new Map(),
  monsters: [],
  monsterById: new Map(),
  monstersError: "",
  profiles: new Map(),
  selectedCharId: null,
  currentProfileId: null,
  selectedByChar: {},
  target: { ...DEFAULT_TARGET, monsterAffinity: { ...DEFAULT_TARGET.monsterAffinity } },
  baseAttackCharges: 0,
  knightBlazer: false,
  filtered: [],
  modelByToc: new Map(),
  manifest: null,
  manifestBaseUrl: "",
  sourceMode: "",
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
  saveTimer: null,
  metaTimer: null,
  statusClearTimer: null,
};

const els = {
  characterList: document.getElementById("characterList"),
  characterCount: document.getElementById("characterCount"),
  storageNote: document.getElementById("storageNote"),
  characterTitle: document.getElementById("characterTitle"),
  characterSubtitle: document.getElementById("characterSubtitle"),
  toolbarMeta: document.getElementById("toolbarMeta"),
  profileSelect: document.getElementById("profileSelect"),
  profileName: document.getElementById("profileName"),
  levelInput: document.getElementById("levelInput"),
  levelRange: document.getElementById("levelRange"),
  newProfileBtn: document.getElementById("newProfileBtn"),
  duplicateProfileBtn: document.getElementById("duplicateProfileBtn"),
  deleteProfileBtn: document.getElementById("deleteProfileBtn"),
  profileSaved: document.getElementById("profileSaved"),
  identityName: document.getElementById("identityName"),
  identityId: document.getElementById("identityId"),
  identityClassLabel: document.getElementById("identityClassLabel"),
  identityClass: document.getElementById("identityClass"),
  identityWeaponLabel: document.getElementById("identityWeaponLabel"),
  identityWeapon: document.getElementById("identityWeapon"),
  identityPoolLabel: document.getElementById("identityPoolLabel"),
  identityPool: document.getElementById("identityPool"),
  identityToc: document.getElementById("identityToc"),
  identityHp: document.getElementById("identityHp"),
  identityHint: document.getElementById("identityHint"),
  knightBlazerToggleRow: document.getElementById("knightBlazerToggleRow"),
  knightBlazerToggle: document.getElementById("knightBlazerToggle"),
  knightBlazerState: document.getElementById("knightBlazerState"),
  knightBlazerHint: document.getElementById("knightBlazerHint"),
  equipGrid: document.getElementById("equipGrid"),
  equipTraits: document.getElementById("equipTraits"),
  armSection: document.getElementById("armSection"),
  crestModifiers: document.getElementById("crestModifiers"),
  crestS: document.getElementById("crestS"),
  crestE: document.getElementById("crestE"),
  psPAtk: document.getElementById("psPAtk"),
  psMAtk: document.getElementById("psMAtk"),
  statTable: document.getElementById("statTable"),
  targetMonsterSearch: document.getElementById("targetMonsterSearch"),
  targetMonsterSelect: document.getElementById("targetMonsterSelect"),
  targetMonsterSummary: document.getElementById("targetMonsterSummary"),
  targetLevel: document.getElementById("targetLevel"),
  targetDfp: document.getElementById("targetDfp"),
  targetMgr: document.getElementById("targetMgr"),
  targetRes: document.getElementById("targetRes"),
  targetEva: document.getElementById("targetEva"),
  targetLck: document.getElementById("targetLck"),
  targetVit: document.getElementById("targetVit"),
  targetMonsterId: document.getElementById("targetMonsterId"),
  targetByte2046: document.getElementById("targetByte2046"),
  targetGella: document.getElementById("targetGella"),
  targetAffinity: document.getElementById("targetAffinity"),
  targetDefend: document.getElementById("targetDefend"),
  baseAttackCard: document.getElementById("baseAttackCard"),
  baseAttackCharges: document.getElementById("baseAttackCharges"),
  baseAttackResult: document.getElementById("baseAttackResult"),
  profileComparison: document.getElementById("profileComparison"),
  skillsTitle: document.getElementById("skillsTitle"),
  skillList: document.getElementById("skillList"),
  knightBlazerNotesCard: document.getElementById("knightBlazerNotesCard"),
  forceList: document.getElementById("forceList"),
  personalSkillsList: document.getElementById("personalSkillsList"),
  statusReference: document.getElementById("statusReference"),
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

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatSigned(value) {
  const n = toInt(value, 0);
  if (n > 0) return `+${formatNumber(n)}`;
  return formatNumber(n);
}

function formatFp(tenths) {
  const value = toInt(tenths, 0);
  return value % 10 === 0 ? String(value / 10) : (value / 10).toFixed(1);
}

function itemOptionLabel(item) {
  const stats = Object.entries(item.stats_display || {})
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return `${item.name} (#${item.id})${stats ? ` — ${stats}` : ""}`;
}

function normalizeProfile(raw, charId) {
  const p = raw && typeof raw === "object" ? raw : {};
  const equip = { weapon: null, gear: null, body: null, head: null, medium: null };
  for (const slot of SLOT_DEFS) {
    const value = p.equip?.[slot.key];
    equip[slot.key] = value == null || value === "" ? null : Number(value);
  }
  const bonuses = {};
  for (const stat of STAT_NAMES) bonuses[stat] = toInt(p.bonuses?.[stat], 0);
  const arms = {};
  for (const [key, val] of Object.entries(p.arms || {})) {
    const a = val || {};
    arms[String(key)] = {
      power_lv: clamp(toInt(a.power_lv, 1), 1, 10),
      hit_lv: clamp(toInt(a.hit_lv, 1), 1, 10),
      bullet_lv: clamp(toInt(a.bullet_lv, 1), 1, 10),
    };
  }
  return {
    id: p.id || makeId(),
    charId: toInt(p.charId, charId),
    name: p.name || "Default",
    level: clamp(toInt(p.level, 99), 1, 99),
    baseLck: clamp(toInt(p.baseLck, 2), 0, 4),
    equip,
    bonuses,
    psRanks: {
      pAtk: clamp(toInt(p.psRanks?.pAtk, 0), 0, 3),
      mAtk: clamp(toInt(p.psRanks?.mAtk, 0), 0, 3),
    },
    crestS: Boolean(p.crestS),
    crestE: Boolean(p.crestE),
    arms,
    updatedAt: toInt(p.updatedAt, Date.now()),
  };
}

function makeDefaultProfile(charId, name = "Default") {
  return normalizeProfile(
    {
      id: makeId(),
      charId,
      name,
      level: 99,
      baseLck: 2,
      updatedAt: Date.now(),
    },
    charId
  );
}

function normalizeTarget(raw) {
  const t = raw && typeof raw === "object" ? raw : {};
  const ma = t.monsterAffinity && typeof t.monsterAffinity === "object" ? t.monsterAffinity : {};
  const selectedRaw = t.selectedMonsterId;
  return {
    level: clamp(toInt(t.level, 99), 1, 99),
    dfp: clamp(toInt(t.dfp, 0), 0, 999),
    mgr: clamp(toInt(t.mgr, 0), 0, 999),
    res: clamp(toInt(t.res, 0), 0, 999),
    eva: clamp(toInt(t.eva, 0), 0, 100),
    lck: clamp(toInt(t.lck, 2), 0, 4),
    vit: clamp(toInt(t.vit, 100), 0, 999),
    monsterId: clamp(toInt(t.monsterId, 0), 0, 9999),
    selectedMonsterId: selectedRaw == null || selectedRaw === "" ? null : clamp(toInt(selectedRaw, 0), 0, 9999),
    monsterAffinity: {
      half: toInt(ma.half, 0) & 0xff,
      resist: toInt(ma.resist, 0) & 0xff,
      absorb: toInt(ma.absorb, 0) & 0xff,
      weak: toInt(ma.weak, 0) & 0xff,
    },
    byte2046: clamp(toInt(t.byte2046, 0), 0, 255),
    gella: Math.max(0, toInt(t.gella, 0)),
    affinity: ["monster", "neutral", "weak", "half", "null", "absorb"].includes(t.affinity) ? t.affinity : "neutral",
    defend: Boolean(t.defend),
  };
}

function monsterAffinityMasks(monster) {
  const mask = (names) => elementMaskFromNames(Array.isArray(names) ? names : []);
  return {
    half: mask(monster?.element_halved),
    resist: mask(monster?.element_resistant),
    absorb: mask(monster?.element_absorbed),
    weak: mask(monster?.element_weakness),
  };
}

function selectedTargetMonster() {
  if (state.target.selectedMonsterId == null) return null;
  return state.monsterById.get(state.target.selectedMonsterId) || null;
}

function elementNamesFromMask(mask) {
  return ELEMENTS.filter((element) => (mask & element.bit) !== 0).map((element) => element.name);
}

function baseAttackSkillForProfile(charge, profile) {
  let elements = [];
  if (charge === 0) {
    const gearId = profile?.equip?.gear;
    const gear = gearId == null ? null : state.itemsById.get(Number(gearId));
    if (gear?.half_elem_mask) {
      elements = ELEMENTS.filter((element) => (gear.half_elem_mask & element.bit) !== 0).map((element) => element.name);
    }
  }
  return createBaseAttackSkill(charge, elements);
}

function currentCharacter() {
  if (state.selectedCharId == null) return null;
  return state.charById.get(state.selectedCharId) || null;
}

function currentProfile() {
  return state.profiles.get(state.currentProfileId) || null;
}

function knightBlazerRecord() {
  return state.data?.knight_blazer || null;
}

function isKnightBlazerFor(charId) {
  return charId === 0 && Boolean(state.knightBlazer) && Boolean(knightBlazerRecord()?.skills?.length);
}

function isKnightBlazerActive() {
  return isKnightBlazerFor(state.selectedCharId);
}

function activeSkillsFor(char) {
  if (char && isKnightBlazerFor(char.id)) return knightBlazerRecord().skills || [];
  return char?.skills || [];
}

function knightBlazerAccessText(char) {
  const kb = knightBlazerRecord();
  if (!kb) return "";
  const access = char?.force_skills?.find((skill) => skill.id === kb.access_force_skill_id) || null;
  const name = access?.name || "Access";
  const level = access?.force_level ?? "—";
  return `${name} (Force Lv ${level}, ${formatFp(kb.access_fp_tenths)} FP spent)`;
}

function modelTocForCharacter(char) {
  if (char && isKnightBlazerFor(char.id)) {
    return toInt(knightBlazerRecord()?.model_toc_index, KNIGHT_BLAZER_MODEL_TOC);
  }
  return char?.toc_index ?? null;
}

function characterHudTitle(char) {
  return isKnightBlazerFor(char.id)
    ? `${char.name} — Knight Blazer (#${char.id})`
    : `${char.name} (#${char.id})`;
}

function profilesForChar(charId) {
  return [...state.profiles.values()]
    .filter((p) => p.charId === charId)
    .sort((a, b) => {
      if (a.id === state.currentProfileId) return -1;
      if (b.id === state.currentProfileId) return 1;
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
}

function getStats() {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return null;
  return computeStats(char, profile, state.itemsById, { knightBlazer: isKnightBlazerActive() });
}

function scheduleProfileSave() {
  const profile = currentProfile();
  if (!profile) return;
  profile.updatedAt = Date.now();
  setSavedStatus("Saving…", "saving");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    if (!state.profiles.has(profile.id)) return;
    await saveProfile(profile);
    if (currentProfile()?.id === profile.id) {
      setSavedStatus(isMemoryOnly() ? "Saved in memory (IndexedDB unavailable)." : "Saved to IndexedDB.", "saved");
    }
  }, 180);
}

function setSavedStatus(text, cls = "") {
  if (!els.profileSaved) return;
  els.profileSaved.textContent = text;
  els.profileSaved.className = `saved-status${cls ? ` ${cls}` : ""}`;
}

function scheduleMetaSave() {
  clearTimeout(state.metaTimer);
  state.metaTimer = setTimeout(() => {
    saveMeta("workspace", {
      selectedCharId: state.selectedCharId,
      selectedByChar: state.selectedByChar,
      target: state.target,
      baseAttackCharges: state.baseAttackCharges,
      knightBlazer: state.knightBlazer,
    });
  }, 120);
}

// ---------- 3D model viewer ----------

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

function showNoModel(character) {
  state.loadToken += 1;
  state.currentModelMeta = null;
  disposeCurrentModel();
  state.activeClipIndex = -1;
  state.playing = false;
  els.animList.innerHTML = "";
  updateTimelineUI();
  els.loadingBanner.classList.add("hidden");
  els.hudTitle.textContent = characterHudTitle(character);
  els.hudStats.textContent = `No matching character model for TOC #${modelTocForCharacter(character)}.`;
}

async function loadModelForCharacter(character) {
  if (!character) return;
  if (!state.manifest) {
    els.hudTitle.textContent = characterHudTitle(character);
    els.hudStats.textContent = "Waiting for the model source…";
    return;
  }
  const modelToc = modelTocForCharacter(character);
  const meta = state.modelByToc.get(modelToc) || null;
  if (!meta) {
    showNoModel(character);
    return;
  }

  const token = ++state.loadToken;
  state.currentModelMeta = meta;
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

    if (displayManager.display.keepCamera && state.cameraFramed) {
      keepCameraView(state.currentRoot);
    } else {
      autoFrameCamera(state.currentRoot);
      state.cameraFramed = true;
    }

    els.hudTitle.textContent = characterHudTitle(character);
    const kb = ((meta.size_bytes || 0) / 1024).toFixed(1);
    const extraParts = [`model ${meta.label}`];
    if (meta.alias_names && meta.alias_names.length) {
      extraParts.push(`also: ${meta.alias_names.join(", ")}`);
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

// ---------- Rendering: sidebar, identity, equipment, stats ----------

function renderCharacterList() {
  if (!state.data) return;
  const query = "";
  state.filtered = state.characters;
  els.characterList.innerHTML = state.characters.map((c) => {
    const transformed = isKnightBlazerFor(c.id);
    const kb = knightBlazerRecord();
    const meta = transformed
      ? `${kb?.name || "Knight Blazer"} · ${kb?.skills?.length || 0} form skills`
      : `${c.class_name} · ${c.skills.length} skills · ${c.force_skills?.length || 0} Force`;
    return `
    <button type="button" class="character-item${c.id === state.selectedCharId ? " active" : ""}" data-character="${c.id}">
      <div class="row">
        <span class="name">${escapeHtml(c.name)}</span>
        <span class="mono">#${c.id}</span>
      </div>
      <div class="meta">${escapeHtml(meta)}</div>
    </button>
  `;
  }).join("");
  els.characterCount.textContent = `${state.characters.length} playable characters · ${state.profiles.size} saved profiles`;
  els.storageNote.textContent = isMemoryOnly()
    ? "IndexedDB unavailable; profiles are kept in memory only."
    : "Profiles are saved in IndexedDB (wa2_characters).";
}

function renderProfileControls() {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  const profiles = profilesForChar(char.id);
  els.profileSelect.innerHTML = profiles.map((p) => `
    <option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>
  `).join("");
  els.profileSelect.value = profile.id;
  els.profileName.value = profile.name;
  els.levelInput.value = String(profile.level);
  els.levelRange.value = String(profile.level);
  els.deleteProfileBtn.disabled = profiles.length <= 1;
}

function renderToolbarAndIdentity() {
  const char = currentCharacter();
  const profile = currentProfile();
  const stats = getStats();
  if (!char || !profile || !stats) return;
  const transformed = isKnightBlazerFor(char.id);
  const kb = knightBlazerRecord();
  const skills = activeSkillsFor(char);
  const profileCount = profilesForChar(char.id).length;
  document.getElementById("app")?.classList.toggle("kb-active", transformed);

  els.characterTitle.textContent = transformed ? `${char.name} — Knight Blazer` : char.name;
  els.characterSubtitle.textContent = transformed
    ? `${kb.name} · Lv ${profile.level} · ${skills.length} form skills`
    : `${char.class_name} · ${char.weapon_category} · Lv ${profile.level} · ${skills.length} skills`;
  els.toolbarMeta.textContent = transformed
    ? `${skills.length} form skills · ${profileCount} profiles`
    : `${skills.length} skills · ${profileCount} profiles`;

  const modelToc = modelTocForCharacter(char);
  els.identityName.textContent = char.name;
  els.identityId.textContent = String(char.id);
  els.identityToc.textContent = modelToc == null ? "" : String(modelToc);
  if (transformed) {
    els.identityClassLabel.textContent = "Class";
    els.identityClass.textContent = `${kb.class_name} (class ${kb.class_id})`;
    els.identityWeaponLabel.textContent = "Form access";
    els.identityWeapon.textContent = knightBlazerAccessText(char);
    els.identityPoolLabel.textContent = "Form skills";
    els.identityPool.textContent = kb.skills.map((skill) => skill.name || `Skill ${skill.id}`).join(", ");
    els.identityHp.textContent = `${formatNumber(stats.maxHp)} HP (unchanged)`;
  } else {
    els.identityClassLabel.textContent = "Class";
    els.identityClass.textContent = char.class_name;
    els.identityWeaponLabel.textContent = "Weapon category";
    els.identityWeapon.textContent = char.weapon_category;
    els.identityPoolLabel.textContent = "Skill pool";
    els.identityPool.textContent = `${char.skill_pool.start}..${char.skill_pool.start + char.skill_pool.count - 1} (${char.skill_pool.count} × stride ${char.skill_pool.stride})`;
    els.identityHp.textContent = `${formatNumber(stats.maxHp)} HP (no Up HP)`;
  }
  const model = state.modelByToc.get(modelToc) || null;
  const modelText = model
    ? `Model ${model.id} (${model.label}).`
    : state.manifest
      ? `No matching character model for TOC index ${modelToc}.`
      : "Model source not loaded yet.";
  if (transformed) {
    els.identityHint.textContent =
      `Knight Blazer form adds floor(base × ${kb.base_stat_bonus_pct} / 100) to ${kb.bonus_stats.join(", ")}; HP and LCK are unchanged. ` +
      `Form access is ${knightBlazerAccessText(char)}; Last Burst reverts him to normal form. ${modelText}`;
  } else {
    els.identityHint.textContent =
      `Skill pool range ${char.skill_pool.start}..${char.skill_pool.start + char.skill_pool.count - 1}, stride ${char.skill_pool.stride}. ` +
      `Base LCK defaults to 2 (level-up luck shifts are random; use the LCK bonus to inspect other tiers). ${modelText}`;
  }

  if (els.knightBlazerToggleRow) {
    const isAshley = char.id === 0;
    const hasForm = Boolean(kb?.skills?.length);
    els.knightBlazerToggleRow.classList.toggle("hidden", !isAshley || !hasForm);
    if (hasForm) {
      if (els.knightBlazerToggle) {
        els.knightBlazerToggle.setAttribute("aria-pressed", transformed ? "true" : "false");
        els.knightBlazerToggle.textContent = transformed ? "Revert to Ashley" : "Transform into Knight Blazer";
      }
      if (els.knightBlazerState) {
        els.knightBlazerState.textContent = transformed ? "Knight Blazer form active" : `${char.class_name} (normal form)`;
      }
      if (els.knightBlazerHint) {
        els.knightBlazerHint.textContent = transformed
          ? `Knight Blazer form active: floor(base × ${kb.base_stat_bonus_pct} / 100) added to ${kb.bonus_stats.join(", ")} (HP and LCK unchanged), the skill list is replaced by ${kb.skills.length} form skills, and the model switches to character_0334. Last Burst reverts Ashley to normal form.`
          : `Form access: ${knightBlazerAccessText(char)}. Transforming switches this profile view to Knight Blazer: +${kb.base_stat_bonus_pct}% of level base stats, the form skill list and the character_0334 model.`;
      }
    }
  }
  if (els.skillsTitle) els.skillsTitle.textContent = transformed ? "Knight Blazer skills" : "Character skills";
  if (els.baseAttackCard) els.baseAttackCard.classList.toggle("hidden", transformed);
  if (els.knightBlazerNotesCard) els.knightBlazerNotesCard.classList.toggle("hidden", !transformed);
}

function statsForProfile(char, profile) {
  return computeStats(char, profile, state.itemsById, { knightBlazer: isKnightBlazerFor(char.id) });
}

function renderEquipment(char, profile, stats) {
  const itemOptions = (slotDef) => {
    const list = state.data.items
      .filter((item) => {
        const mask = Number.parseInt(item.equip_char_mask || "0", 16) || 0;
        return (mask & (1 << char.id)) !== 0 && (item.category_flag & slotDef.bit) !== 0;
      })
      .sort((a, b) => a.id - b.id);
    return list;
  };

  let anyOptions = false;
  const slotsHtml = SLOT_DEFS.map((slotDef) => {
    const options = itemOptions(slotDef);
    if (options.length) anyOptions = true;
    const selectedId = profile.equip?.[slotDef.key] ?? null;
    const selected = selectedId == null ? null : state.itemsById.get(Number(selectedId));
    const validSelected = selected && options.some((o) => o.id === selected.id) ? selected : null;
    const optionHtml = [
      `<option value="">— none —</option>`,
      ...options.map((item) => `<option value="${item.id}"${validSelected?.id === item.id ? " selected" : ""}>${escapeHtml(itemOptionLabel(item))}</option>`),
    ].join("");
    const statTags = validSelected
      ? Object.entries(validSelected.stats_display || {})
          .filter(([, v]) => v)
          .map(([k, v]) => `<span class="item-stat-tag">${escapeHtml(k)} ${escapeHtml(v)}</span>`)
          .join("")
      : "";
    return `
      <div class="equip-slot">
        <div class="slot-title">
          <span>${slotDef.label}</span>
          <span class="mono">slot ${SLOT_DEFS.indexOf(slotDef)}</span>
        </div>
        <select data-equip-slot="${slotDef.key}">${optionHtml}</select>
        ${validSelected ? `<div class="item-stats">${statTags}</div><p class="item-desc">${escapeHtml(validSelected.description || "")}</p>` : `<p class="item-desc">${options.length ? "No item equipped." : "No equippable items for this slot in the retail item table."}</p>`}
      </div>`;
  }).join("");

  els.equipGrid.innerHTML = slotsHtml;

  const traits = [];
  for (const slotDef of SLOT_DEFS) {
    const itemId = profile.equip?.[slotDef.key];
    if (itemId == null) continue;
    const item = state.itemsById.get(Number(itemId));
    if (!item) continue;
    const ward = Number.parseInt(item.ward_mask || "0", 16) || 0;
    if (item.id === 74 || item.id === 111) {
      traits.push(`<span class="trait-badge good">${escapeHtml(item.name)}: blocks all negative statuses</span>`);
    } else if (ward) {
      const names = [];
      for (let bit = 1; bit <= 11; bit++) {
        if (ward & (1 << bit)) names.push(STATUS_BITS[bit]?.name || `bit ${bit}`);
      }
      if (names.length) traits.push(`<span class="trait-badge good">${escapeHtml(item.name)}: blocks ${escapeHtml(names.join(", "))}</span>`);
    }
    if (item.half_elem_mask) {
      const names = ELEMENTS.filter((e) => item.half_elem_mask & e.bit).map((e) => e.name);
      traits.push(`<span class="trait-badge good">${escapeHtml(item.name)}: halves ${escapeHtml(names.join(", "))}</span>`);
    }
    if (item.id === 87) traits.push(`<span class="trait-badge warn">Power Boost: 25% chance to double s1</span>`);
    if (item.id === 95) traits.push(`<span class="trait-badge warn">Reflex: engine gear-95 Reflect check</span>`);
    if (item.id === 102) traits.push(`<span class="trait-badge">Holy Grail: nullifies sudden-death attacks</span>`);
    if (slotDef.key === "medium") traits.push(`<span class="trait-badge">${escapeHtml(item.name)}: ${escapeHtml(item.description || "")}</span>`);
  }
  if (!anyOptions && char.id === 7) {
    traits.push(`<span class="trait-badge">Lucied has no equippable item rows (equip mask 0x7F covers characters 0..6).</span>`);
  }
  els.equipTraits.innerHTML = traits.join("");

  renderArmSection(char, profile);
  els.psPAtk.value = String(profile.psRanks?.pAtk ?? 0);
  els.psMAtk.value = String(profile.psRanks?.mAtk ?? 0);
  if (els.crestModifiers) {
    els.crestModifiers.classList.toggle("hidden", char.id !== 2);
    els.crestS.checked = Boolean(profile.crestS);
    els.crestE.checked = Boolean(profile.crestE);
  }
}

function renderArmSection(char, profile) {
  if (!char.arm_ids?.length) {
    els.armSection.classList.add("hidden");
    els.armSection.innerHTML = "";
    return;
  }
  els.armSection.classList.remove("hidden");
  const rows = char.arm_ids.map((armId) => {
    const arm = state.armsById.get(armId);
    if (!arm) return "";
    const entry = profile.arms?.[String(armId)] || { power_lv: 1, hit_lv: 1, bullet_lv: 1 };
    const armState = getArmState(arm, profile);
    const levelOptions = (field) => {
      let html = "";
      for (let lv = 1; lv <= 10; lv++) {
        const selected = toInt(entry[field], 1) === lv ? " selected" : "";
        html += `<option value="${lv}"${selected}>${lv}</option>`;
      }
      return html;
    };
    return `
      <div class="arm-row" data-arm-row="${armId}">
        <div class="arm-row-head">
          <span class="arm-name">${escapeHtml(arm.name)} <span class="mono">#${armId}</span></span>
          <span class="arm-summary mono">PWR ${armState.power} · HIT ${armState.hit} · AMMO ${armState.bullets}</span>
        </div>
        <div class="arm-levels">
          <label>Power Lv<select data-arm-field="power_lv" data-arm-id="${armId}">${levelOptions("power_lv")}</select></label>
          <label>Hit Lv<select data-arm-field="hit_lv" data-arm-id="${armId}">${levelOptions("hit_lv")}</select></label>
          <label>Bullet Lv<select data-arm-field="bullet_lv" data-arm-id="${armId}">${levelOptions("bullet_lv")}</select></label>
        </div>
      </div>`;
  }).join("");
  els.armSection.innerHTML = `
    <div class="arm-head">
      <span class="section-label">ARM upgrades (this profile)</span>
      <div class="arm-bulk">
        <button type="button" class="mini-btn" data-arm-bulk="1">All Lv 1</button>
        <button type="button" class="mini-btn" data-arm-bulk="10">All Lv 10</button>
      </div>
    </div>
    <div class="arm-grid">${rows}</div>
    <p class="record-hint">ARM power = base power + upgrade curve[power Lv − 1]; hit = base hit + 2 × (hit Lv − 1); bullets = base bullets + (bullet Lv − 1). Formula 0x2C uses the power level for damage; hit formula 7 uses the hit level for hit rate. ARM ammunition is not tracked here.</p>`;
}

function renderStatsTable(char, profile, stats) {
  const transformed = Boolean(stats.knightBlazer) && isKnightBlazerFor(char.id);
  const bonusPct = knightBlazerRecord()?.base_stat_bonus_pct ?? 80;
  const rows = STAT_NAMES.map((stat) => {
    const cap = FINAL_CAPS[stat];
    const equipCap = EQUIP_CAPS[stat];
    const delta = stats.itemDelta[stat];
    const deltaClass = delta > 0 ? "delta-pos" : delta < 0 ? "delta-neg" : "";
    const finalRaw = stats.rawFinal[stat];
    const final = stats.final[stat];
    const formBonus = stats.formBonus?.[stat] ?? 0;
    const formCell = transformed
      ? `<td class="mono form-bonus${formBonus > 0 ? " delta-pos" : ""}" data-form-bonus="${stat}" title="floor(level base ${stats.base[stat]} × ${bonusPct} / 100)">${stat === "LCK" ? "—" : formatSigned(formBonus)}</td>`
      : "";
    const capNote = stats.capped[stat]
      ? `<span class="cap-detail" data-capnote="${stat}">capped from ${formatNumber(finalRaw)}</span>`
      : `<span class="cap-detail" data-capnote="${stat}"></span>`;
    const capLabel = stat === "EVA" ? "0..100 (equip 0..99)" : `0..${cap}`;
    return `
      <tr data-stat-row="${stat}">
        <td><span class="stat-name">${stat}</span><span class="cap-note">${capLabel}</span></td>
        <td class="base-val mono">${formatNumber(stats.base[stat])}</td>
        <td class="mono ${deltaClass}">${formatSigned(delta)}</td>
        <td class="equip-val mono" data-equip="${stat}" title="base + item delta = ${stats.base[stat]} + ${delta}; clamped to 0..${equipCap}">${formatNumber(stats.equipped[stat])}</td>
        ${formCell}
        <td><input type="number" step="1" data-bonus-stat="${stat}" value="${stats.bonus[stat]}" aria-label="${stat} custom bonus" /></td>
        <td><span class="final-val${stats.capped[stat] ? " capped" : ""}" data-final="${stat}">${formatNumber(final)}</span>${capNote}</td>
      </tr>`;
  }).join("");
  els.statTable.innerHTML = `
    <table class="stat-table">
      <thead>
        <tr>
          <th>Stat</th>
          <th>Base (level)</th>
          <th>Item Δ</th>
          <th>Equipped</th>
          ${transformed ? `<th>Knight Blazer +${bonusPct}% base</th>` : ""}
          <th>Bonus (editable)</th>
          <th>Final (capped)</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function updateStatsValuesOnly() {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  const stats = getStats();
  for (const stat of STAT_NAMES) {
    const finalEl = els.statTable.querySelector(`[data-final="${stat}"]`);
    if (finalEl) {
      finalEl.textContent = formatNumber(stats.final[stat]);
      finalEl.classList.toggle("capped", stats.capped[stat]);
    }
    const noteEl = els.statTable.querySelector(`[data-capnote="${stat}"]`);
    if (noteEl) {
      noteEl.textContent = stats.capped[stat] ? `capped from ${formatNumber(stats.rawFinal[stat])}` : "";
    }
  }
}

function renderTargetMonsterOptions() {
  if (!els.targetMonsterSelect) return;
  const query = (els.targetMonsterSearch?.value || "").trim().toLowerCase();
  const matches = query
    ? state.monsters.filter((monster) => {
        const label = `${monster.name || ""} #${monster.monster_id}`.toLowerCase();
        return label.includes(query);
      })
    : state.monsters;
  const selected = selectedTargetMonster();
  const list = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
  const options = [`<option value="">Manual target (no monster)</option>`];
  if (!state.monsters.length) {
    const message = state.monstersError
      ? `Monster list unavailable — ${state.monstersError}`
      : "Loading monsters…";
    options.push(`<option disabled>${escapeHtml(message)}</option>`);
  } else if (!list.length) {
    options.push(`<option disabled>No monster matches the filter</option>`);
  } else {
    for (const monster of list) {
      const label = `${monster.name} (#${monster.monster_id}) — Lv ${monster.level} · ${formatNumber(monster.hp)} HP`;
      options.push(`<option value="${monster.monster_id}">${escapeHtml(label)}</option>`);
    }
  }
  els.targetMonsterSelect.innerHTML = options.join("");
  els.targetMonsterSelect.value = selected ? String(selected.monster_id) : "";
}

function renderTargetMonsterSummary() {
  if (!els.targetMonsterSummary) return;
  const monster = selectedTargetMonster();
  const t = state.target;
  if (!monster) {
    const message = state.monstersError
      ? `Monster list unavailable (${state.monstersError}). Manual target values remain available.`
      : "Manual target mode — pick a monster above to auto-fill its stats and elemental affinities.";
    els.targetMonsterSummary.innerHTML = `<span class="target-monster-empty">${escapeHtml(message)}</span>`;
    return;
  }
  const affinityBits = [];
  if (monster.element_weakness?.length) affinityBits.push(`Weak: ${monster.element_weakness.join(", ")}`);
  if (monster.element_halved?.length) affinityBits.push(`Halved: ${monster.element_halved.join(", ")}`);
  if (monster.element_resistant?.length) affinityBits.push(`Resistant/Null: ${monster.element_resistant.join(", ")}`);
  if (monster.element_absorbed?.length) affinityBits.push(`Absorbed: ${monster.element_absorbed.join(", ")}`);
  const affinitySource = t.affinity === "monster"
    ? "auto from selected monster (per skill element)"
    : `manual override (${t.affinity})`;
  els.targetMonsterSummary.innerHTML = `
    <div class="target-monster-main">
      <strong>${escapeHtml(monster.name)}</strong>
      <span class="mono">#${monster.monster_id}</span>
      <span>Lv ${t.level} · DFP ${formatNumber(t.dfp)} · MGR ${formatNumber(t.mgr)} · RES ${formatNumber(t.res)} · EVA ${formatNumber(t.eva)} · LCK ${t.lck} · VIT ${formatNumber(t.vit)} · ${formatNumber(monster.hp)} HP</span>
    </div>
    <div class="target-monster-affinity">Affinity: ${escapeHtml(affinitySource)}${affinityBits.length ? ` · ${escapeHtml(affinityBits.join(" · "))}` : " · no elemental affinities"}</div>`;
}

function renderTargetControls() {
  const t = state.target;
  els.targetLevel.value = String(t.level);
  els.targetDfp.value = String(t.dfp);
  els.targetMgr.value = String(t.mgr);
  els.targetRes.value = String(t.res);
  els.targetEva.value = String(t.eva);
  els.targetLck.value = String(t.lck);
  els.targetVit.value = String(t.vit);
  els.targetMonsterId.value = String(t.monsterId);
  els.targetByte2046.value = String(t.byte2046);
  els.targetGella.value = String(t.gella);
  els.targetAffinity.value = t.affinity;
  els.targetDefend.checked = Boolean(t.defend);
  renderTargetMonsterOptions();
  renderTargetMonsterSummary();
}

function renderBaseAttack() {
  if (!els.baseAttackResult) return;
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile || isKnightBlazerFor(char.id)) {
    els.baseAttackResult.innerHTML = "";
    return;
  }
  const charge = clamp(toInt(state.baseAttackCharges, 0), 0, 255);
  if (document.activeElement !== els.baseAttackCharges) {
    els.baseAttackCharges.value = String(charge);
  }
  const stats = getStats();
  if (!stats) return;
  const skill = baseAttackSkillForProfile(charge, profile);
  const result = computeSkill(skill, char, profile, stats, state.target, state.data, { charge });
  const hit = evaluateHit(skill, char, profile, stats, state.target, state.data);
  const monster = selectedTargetMonster();
  const targetName = monster
    ? `${monster.name} (#${monster.monster_id})`
    : `manual target Lv ${state.target.level}`;
  const lines = result.lines.map((line) => `<div class="formula-line">${escapeHtml(line)}</div>`).join("");
  const notes = result.notes.map((note) => `<div class="formula-note">${escapeHtml(note)}</div>`).join("");
  const boosted = result.boostedSummary
    ? `<div class="boosted-line">${escapeHtml(result.boostedSummary)}</div>`
    : "";
  const primaryClass = result.primary?.kind === "absorb" ? "skill-primary absorb" : "skill-primary";
  els.baseAttackResult.innerHTML = `
    <div class="base-attack-head">
      <div class="base-attack-title">
        <span class="skill-kind">${charge > 0 ? "Series" : "Normal"}</span>
        <span class="base-attack-name">${escapeHtml(skill.name)}</span>
        <span class="mono">#${skill.id}</span>
      </div>
      <div class="base-attack-tags">
        <span class="skill-tag hit current-hit">Hit: ${escapeHtml(hit.currentText || "—")}</span>
        <span class="skill-tag">${escapeHtml(targetName)}</span>
      </div>
    </div>
    <div class="${primaryClass}">${escapeHtml(result.summary)}</div>
    ${boosted}
    <div class="skill-formula">
      <div class="formula-code">${escapeHtml(result.formulaText)}</div>
      ${lines}
      ${notes}
    </div>`;
}

function applyTargetMonster(monsterId) {
  const monster = monsterId === "" || monsterId == null
    ? null
    : state.monsterById.get(Number(monsterId)) || null;
  if (monster) {
    const stats = monster.stats || {};
    state.target = normalizeTarget({
      ...state.target,
      selectedMonsterId: monster.monster_id,
      level: monster.level,
      dfp: stats.DFP,
      mgr: stats.MGR,
      res: stats.RES,
      eva: stats.EVA,
      lck: stats.LCK,
      vit: stats.VIT,
      monsterId: monster.monster_id,
      byte2046: 0,
      affinity: "monster",
      monsterAffinity: monsterAffinityMasks(monster),
    });
  } else {
    state.target = normalizeTarget({
      ...state.target,
      selectedMonsterId: null,
      monsterId: 0,
      affinity: "neutral",
      monsterAffinity: { half: 0, resist: 0, absorb: 0, weak: 0 },
    });
  }
  scheduleMetaSave();
  renderTargetControls();
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  const stats = getStats();
  renderBaseAttack();
  renderSkills(char, profile, stats);
  renderForceSkills(char, profile, stats);
  renderProfileComparison(char);
}

// ---------- Rendering: skill cards ----------

function scopeLabel(scopeId) {
  return {
    0: "single ally (target mode)",
    1: "single opposing target",
    2: "target group (same monster type)",
    3: "target group (same monster type)",
    4: "all allies (incl. self)",
    5: "all enemies",
    6: "self",
    7: "all allies except self",
    14: "all actors",
    15: "copies previous target",
  }[scopeId] || `scope ${scopeId}`;
}

function statusCategoryLabel(category) {
  if (category === "ailment") return "Ailment";
  if (category === "action_flag") return "Action flag";
  if (category === "status_flag") return "Status flag";
  return category ? String(category) : "Status";
}

function levelRangeLabel(row) {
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

function renderHitDetail(skill, char, profile, stats, target, data) {
  const action = skill.action;
  const spec = action?.hit_rate_spec;
  const hit = evaluateHit(skill, char, profile, stats, target, data);
  const handler = hit.handler;
  if (!spec) return { html: "", hit };
  if (spec.kind === "flat") {
    return { html: "", hit };
  }
  if (spec.kind === "level_diff") {
    const rows = HIT_LEVEL_TABLES[handler] || spec.rows || [];
    const cells = rows.map((row, index) => {
      const cls = index === hit.active ? " active" : "";
      return `<span class="hit-cell${cls}"><span class="mono">${escapeHtml(levelRangeLabel(row))}</span> → ${escapeHtml(`${row.pct}%`)}</span>`;
    }).join("");
    const special = handler === 9
      ? "LCK and Lucky Word do not affect this table."
      : "Only attacker level − target level is used; LCK does not affect this table.";
    return {
      hit,
      html: `
        <div class="hit-block${handler === 9 ? " hit-level9" : ""}">
          <div class="hit-block-title">Level-difference hit table (formula ${handler}): attacker level − target level</div>
          <div class="hit-grid">${cells}</div>
          <div class="hit-current">Current: Lv ${stats.level} − Lv ${target.level} = ${hit.diff >= 0 ? "+" : ""}${hit.diff} → ${hit.currentText}</div>
          <div class="hit-note">${escapeHtml(special)}</div>
        </div>`,
    };
  }
  if (spec.kind === "lck_diff" || (spec.kind === "special" && Array.isArray(spec.table))) {
    const table = LCK_DIFF_TABLES[handler] || spec.table || [];
    const cells = table.map((pct, i) => {
      const idx = i - 4;
      const cls = i === hit.index ? " active" : "";
      const label = idx > 0 ? `+${idx}` : `${idx}`;
      return `<span class="hit-cell${cls}"><span class="mono">${label}</span> → ${pct}%</span>`;
    }).join("");
    const exceptionIds = hit.exceptionIds?.length ? hit.exceptionIds : (handler === 21 ? [348, 466] : []);
    const note = exceptionIds.length
      ? `Index = target LCK − attacker LCK + 4. Exception: 0% when target monster id is ${exceptionIds.join(" or ")} (current target id ${target.monsterId || "—"}).`
      : "Index = target LCK − attacker LCK + 4; effective LCK is clamped to 0..4.";
    return {
      hit,
      html: `
        <div class="hit-block">
          <div class="hit-block-title">LCK difference hit table (formula ${handler}): index target LCK − attacker LCK + 4</div>
          <div class="hit-grid">${cells}</div>
          <div class="hit-current">Current: target LCK ${hit.targetLck} − attacker LCK ${hit.attackerLck} = ${hit.targetLck - hit.attackerLck >= 0 ? "+" : ""}${hit.targetLck - hit.attackerLck} (index ${hit.index - 4 >= 0 ? "+" : ""}${hit.index - 4}) → ${hit.currentText}</div>
          <div class="hit-note">${escapeHtml(note)}</div>
        </div>`,
    };
  }
  if (spec.kind === "lck_self") {
    const table = LCK_SELF_TABLES[handler] || spec.table || [];
    const cells = table.map((pct, i) => {
      const cls = i === hit.attackerLck ? " active" : "";
      return `<span class="hit-cell${cls}"><span class="mono">${i}</span> → ${pct}%</span>`;
    }).join("");
    let note = "Indexed by attacker effective LCK 0..4.";
    if (handler === 17) note = "Skil Drain hit chance depends only on attacker LCK; target EVA, LCK and MGR are ignored.";
    return {
      hit,
      html: `
        <div class="hit-block">
          <div class="hit-block-title">Attacker LCK hit table (formula ${handler}): attacker LCK 0..4</div>
          <div class="hit-grid">${cells}</div>
          <div class="hit-current">Current: attacker LCK ${hit.attackerLck} → ${hit.currentText}</div>
          <div class="hit-note">${escapeHtml(note)}</div>
        </div>`,
    };
  }
  if (spec.kind === "arm") {
    const armState = hit.armState;
    const armName = hit.arm?.name || `ARM #${skill.id}`;
    const formula = armState
      ? `base hit ${hit.arm.base_hit} + 2 × (hit Lv ${armState.hitLevel} − 1) = ${armState.hit}%`
      : "ARM hit curve: base_hit + clamp(hit_level − 1, 0, 9) × 2";
    return {
      hit,
      html: `
        <div class="hit-block">
          <div class="hit-block-title">ARM hit formula 7 — ${escapeHtml(armName)}</div>
          <div class="hit-note">${escapeHtml(formula)} (hit Lv 0 is treated as 1; values above 100% always hit).</div>
          <div class="hit-current">Current: ${escapeHtml(armName)} hit Lv ${armState?.hitLevel ?? 1} → ${hit.currentText}</div>
        </div>`,
    };
  }
  if (spec.kind === "eva") {
    const formula = spec.formula || spec.mode || action.hit_rate;
    return {
      hit,
      html: `
        <div class="hit-block">
          <div class="hit-block-title">Hit formula ${handler}</div>
          <div class="hit-note">${escapeHtml(formula)}</div>
          <div class="hit-current">Current: ${hit.currentText} (target EVA ${target.eva})</div>
        </div>`,
    };
  }
  const detail = [spec.formula, spec.note].filter(Boolean).join(" · ");
  return {
    hit,
    html: detail
      ? `<div class="hit-block"><div class="hit-block-title">Hit formula ${handler}</div><div class="hit-note">${escapeHtml(detail)}</div></div>`
      : "",
  };
}

function renderStatusBlock(action, hit, target) {
  const statuses = decodeStatusMask(action.status_mask);
  if (!statuses.length) return "";
  const chance = action.status_chance_pct ?? 0;
  const badges = statuses.map((status) => {
    const title = [
      status.name,
      statusCategoryLabel(status.category),
      `${chance}% per bit`,
      status.note,
    ].join(" · ");
    return `
      <span class="status-badge ${status.category || "status-other"}" title="${escapeHtml(title)}">
        <span class="status-name">${escapeHtml(status.name)}</span>
        <span class="status-chance">${escapeHtml(`${chance}%`)}</span>
        <span class="status-cat">${escapeHtml(statusCategoryLabel(status.category))}</span>
      </span>`;
  }).join("");

  const details = [];
  for (const status of statuses) {
    let psText = "Stage 2: no PS resistance row applies (only PS 17..25 cover ailment bits 2..11).";
    if (status.psResist) {
      psText = `Stage 2 (party target): PS ${status.psResist.psId} ${status.psResist.psName} — rank 1/2/3 blocks 24% / 49% / 74% (roll 1..100 < rank × 25).`;
    } else if (status.bitIndex === 1) {
      psText = "Stage 2 bug: PS 17 (Poison) masks only bit 2 (Poison); Vile Poison bit 1 is not resisted by any PS row.";
    } else if (status.bitIndex === 9) {
      psText = "Stage 2 bug: PS 23 (Sleep) masks only bit 8 (Sleep); Nightmare bit 9 is not resisted by any PS row.";
    } else if (status.bitIndex >= 12) {
      psText = "Stage 2: not an ailment bit; PS 17..25 do not roll for it.";
    }
    let wardText;
    if (status.category !== "ailment") {
      wardText = "Stage 3: not an ailment bit; PS resistance, gear wards and negative-status guards do not apply to this action flag.";
    } else if (status.bitIndex === 0) {
      wardText = "Stage 3: KO/death is not a normal ailment ward; Holy Grail nullifies sudden-death attacks, and active KO/Status Lock/Petrify flags block other incoming negative statuses.";
    } else if (status.wards.length) {
      wardText = `Stage 3 wards: ${status.wards.join(", ")}.`;
    } else {
      wardText = "Stage 3: no status-specific ward gear (Full Libra / SheriffStar still block negative statuses); active Status Lock/KO/Petrify flags also block incoming negative statuses.";
    }
    const effective = hit.currentPct != null
      ? `Current hit × Stage 1 = ${hit.currentText} × ${chance}% = ${(hit.currentPct * chance / 100).toFixed(2).replace(/\.00$/, "")}% per selected bit, before PS resistance and gear wards.`
      : `Stage 1 chance per selected bit: ${chance}%.`;
    details.push(`
      <div class="status-note">
        <strong>${escapeHtml(status.name)}</strong> — ${escapeHtml(status.note || "")}<br>
        <span class="status-formula">${escapeHtml(effective)}</span><br>
        ${escapeHtml(psText)}<br>
        ${escapeHtml(wardText)}
      </div>`);
  }
  return `
    <div class="skill-statuses">
      <div class="skill-status-badges">${badges}</div>
      <div class="skill-status-notes">${details.join("")}</div>
    </div>`;
}

function renderSkillCard(skill, char, profile, stats, target, data, { force = false } = {}) {
  const action = skill.action || {};
  const result = computeSkill(skill, char, profile, stats, target, data, { force });
  const hitDetail = renderHitDetail(skill, char, profile, stats, target, data);
  const hit = hitDetail.hit;
  const elements = Array.isArray(action.elements) ? action.elements : [];
  const tags = [];
  const classLabel = force ? "Force ability" : (skill.skill_class || "Skill");
  tags.push(`<span class="skill-tag">${escapeHtml(classLabel)}</span>`);
  const fp = getSkillFpCost(skill, profile, { force });
  const fpText = fp.consumed
    ? `Force Lv ${skill.force_level ?? "—"} · ${formatFp(fp.effectiveTenths)} FP spent`
    : `Requires ${formatFp(fp.effectiveTenths)} FP${fp.crestEApplied ? ` (Crest E; base ${formatFp(fp.baseTenths)})` : ""}`;
  const fpTitle = fp.consumed
    ? "Force ability FP cost is spent when used."
    : fp.crestEApplied
      ? "Crest E halves the required FP for this Crest Sorcery spell."
      : "Required FP threshold; ordinary skills do not spend FP.";
  tags.push(`<span class="skill-tag fp-tag${fp.crestEApplied ? " crest-e" : ""}" title="${escapeHtml(fpTitle)}">${escapeHtml(fpText)}</span>`);
  if (elements.length) tags.push(`<span class="skill-tag">${escapeHtml(elements.join(", "))}</span>`);
  if (action.scope_id != null) tags.push(`<span class="skill-tag" title="${escapeHtml(action.scope || "")}">Scope: ${escapeHtml(scopeLabel(action.scope_id))}</span>`);
  if (action.hit_rate) {
    const hitLabel = hit.currentPct != null ? `Hit: ${hit.currentText}` : `Hit: ${action.hit_rate}`;
    tags.push(`<span class="skill-tag hit current-hit" title="Hit formula ${hit.handler} · ${escapeHtml(action.hit_rate || "")}">${escapeHtml(hitLabel)}</span>`);
  }
  if (action.formula_id) tags.push(`<span class="skill-tag mono">Formula ${escapeHtml(action.formula_id)}</span>`);
  if (Array.isArray(skill.skill_ids) && skill.skill_ids.length > 1) {
    tags.push(`<span class="skill-tag mono">Skills ${escapeHtml(skill.skill_ids.join("/"))}</span>`);
  }

  let primaryHtml = "";
  const primary = result.primary || { kind: "none" };
  if (result.supported === false || primary.kind === "unlifted") {
    primaryHtml = `<div class="skill-primary unlifted">Formula slot ${escapeHtml(action.effect?.slot || action.formula_id || "—")} is not lifted — behavior is not inferred.</div>`;
  } else if (primary.kind === "damage" || primary.kind === "absorb") {
    primaryHtml = `<div class="skill-primary${primary.kind === "absorb" ? " absorb" : ""}">${escapeHtml(result.summary)}</div>`;
  } else if (primary.kind === "heal" || primary.kind === "full_heal" || primary.kind === "drain" || primary.kind === "multi" || primary.kind === "instant_ko" || primary.kind === "conditional") {
    primaryHtml = `<div class="skill-primary">${escapeHtml(result.summary)}</div>`;
  } else if (primary.kind === "effect") {
    const text = (action.formula_id === "0x00" && skill.description)
      ? skill.description
      : (action.effect?.summary || action.summary || skill.description || "Support effect");
    primaryHtml = `<div class="skill-primary effect">${escapeHtml(text)}</div>`;
  } else {
    primaryHtml = `<div class="skill-primary effect">${escapeHtml(result.summary || skill.description || "—")}</div>`;
  }

  const boostedHtml = result.boostedSummary
    ? `<div class="boosted-line">${escapeHtml(result.boostedSummary)}</div>`
    : "";

  const formulaLines = result.lines.map((line) => `<div class="formula-line">${escapeHtml(line)}</div>`).join("");
  const formulaNotes = result.notes.map((note) => `<div class="formula-note">${escapeHtml(note)}</div>`).join("");
  const effectNote = result.supported === false
    ? `<div class="formula-line">${escapeHtml(action.effect?.notes || "Unread formula slot; behavior is not inferred.")}</div>`
    : (action.effect?.notes && !formulaNotes.includes(escapeHtml(action.effect.notes))
        ? `<div class="formula-line">${escapeHtml(action.effect.notes)}</div>`
        : "");
  const formulaHtml = `
    <div class="skill-formula">
      <div class="formula-title">Formula ${escapeHtml(result.formulaHex)}</div>
      <div class="formula-code">${escapeHtml(result.formulaText)}</div>
      ${formulaLines}
      ${formulaNotes}
      ${effectNote}
    </div>`;

  const statusHtml = renderStatusBlock(action, hit, target);
  const description = skill.description
    ? `<div class="skill-desc">${escapeHtml(skill.description)}</div>`
    : "";
  const extraNoteText = [skill.variant_note, skill.note].filter(Boolean).join(" ");
  const extraNoteHtml = extraNoteText
    ? `<div class="skill-note">${escapeHtml(extraNoteText)}</div>`
    : "";
  const metaLine = `<div class="skill-meta">${tags.join("")}</div>`;

  return `
    <div class="skill-card">
      <div class="skill-head">
        <span class="skill-kind">${force ? "Force" : "Skill"}</span>
        <span class="skill-name">${escapeHtml(skill.name || `Skill ${skill.id}`)}</span>
        <span class="skill-id mono">#${escapeHtml(String(skill.id))}</span>
      </div>
      ${metaLine}
      ${primaryHtml}
      ${boostedHtml}
      ${formulaHtml}
      ${hitDetail.html}
      ${statusHtml}
      ${description}
      ${extraNoteHtml}
    </div>`;
}

function renderSkills(char, profile, stats) {
  const target = state.target;
  els.skillList.innerHTML = activeSkillsFor(char)
    .map((skill) => renderSkillCard(skill, char, profile, stats, target, state.data))
    .join("");
}

function renderForceSkills(char, profile, stats) {
  const target = state.target;
  if (!char.force_skills?.length) {
    els.forceList.innerHTML = `<div class="comparison-empty">No Force abilities mapped for this class.</div>`;
    return;
  }
  els.forceList.innerHTML = char.force_skills
    .map((skill) => renderSkillCard(skill, char, profile, stats, target, state.data, { force: true }))
    .join("");
}

// ---------- Rendering: profile comparison ----------

function comparisonCellText(result) {
  const p = result.primary;
  if (!p) return "";
  if (p.kind === "damage" || p.kind === "absorb") {
    const range = p.min === p.max ? formatNumber(p.min) : `${formatNumber(p.min)}–${formatNumber(p.max)}`;
    const affinitySub = p.affinity !== "neutral"
      ? `affinity ${p.affinityText || p.affinity}`
      : "";
    return { main: p.kind === "absorb" ? `+${range} HP` : range, sub: affinitySub };
  }
  if (p.kind === "heal") return { main: `+${formatNumber(p.amount)} HP`, sub: "" };
  if (p.kind === "full_heal") return { main: "Full heal", sub: "" };
  if (p.kind === "drain") return { main: `${formatNumber(p.amount)} HP`, sub: "drain (heal = damage)" };
  if (p.kind === "instant_ko") return { main: "Instant KO", sub: "if hit" };
  if (p.kind === "conditional") {
    return { main: result.summary, sub: "" };
  }
  if (p.kind === "multi") {
    return {
      main: p.items.map((it) => `${it.label}: ${formatNumber(it.min)}${it.min === it.max ? "" : `–${formatNumber(it.max)}`}`).join(" · "),
      sub: "HP brackets",
    };
  }
  return null;
}

function renderProfileComparison(char) {
  const profiles = profilesForChar(char.id);
  if (!profiles.length) {
    els.profileComparison.innerHTML = `<div class="comparison-empty">No saved profiles for this character.</div>`;
    return;
  }
  const statRows = profiles.map((profile) => {
    const stats = statsForProfile(char, profile);
    const isCurrent = profile.id === state.currentProfileId;
    return `
      <tr class="${isCurrent ? "current-col" : ""}">
        <td><button type="button" class="profile-link" data-load-profile="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</button></td>
        <td class="mono">${profile.level}</td>
        <td class="mono">${formatNumber(stats.final.STR)}</td>
        <td class="mono">${formatNumber(stats.final.ATP)}</td>
        <td class="mono">${formatNumber(stats.final.SOR)}</td>
        <td class="mono">${formatNumber(stats.final.DFP)}</td>
        <td class="mono">${formatNumber(stats.final.MGR)}</td>
        <td class="mono">${formatNumber(stats.final.EVA)}</td>
        <td class="mono">${formatNumber(stats.final.LCK)}</td>
      </tr>`;
  }).join("");

  const transformed = isKnightBlazerFor(char.id);
  const profileStats = profiles.map((profile) => statsForProfile(char, profile));
  const skillRows = [];
  const charge = clamp(toInt(state.baseAttackCharges, 0), 0, 255);
  if (!transformed) {
    const baseTexts = profiles.map((profile, idx) => {
      const baseSkill = baseAttackSkillForProfile(charge, profile);
      return comparisonCellText(
        computeSkill(baseSkill, char, profile, profileStats[idx], state.target, state.data, { charge })
      );
    });
    if (baseTexts.some(Boolean)) {
      const baseSkill = createBaseAttackSkill(charge);
      const baseCells = baseTexts.map((text, idx) => {
        const profile = profiles[idx];
        return text
          ? `<td class="${profile.id === state.currentProfileId ? "current-col" : ""}"><span class="range-val">${escapeHtml(text.main)}</span>${text.sub ? `<span class="sub-val">${escapeHtml(text.sub)}</span>` : ""}</td>`
          : `<td class="${profile.id === state.currentProfileId ? "current-col" : ""}"><span class="sub-val">—</span></td>`;
      });
      skillRows.push(`
        <tr>
          <td class="skill-col">${escapeHtml(baseSkill.name)} <span class="mono">#${baseSkill.id}</span>${charge > 0 ? ` <span class="sub-val">charge ×${charge}</span>` : ""}</td>
          ${baseCells.join("")}
        </tr>`);
    }
  }
  for (const skill of activeSkillsFor(char)) {
    const texts = profiles.map((profile, idx) =>
      comparisonCellText(computeSkill(skill, char, profile, profileStats[idx], state.target, state.data))
    );
    if (!texts.some(Boolean)) continue;
    const cells = texts.map((text, idx) => {
      const profile = profiles[idx];
      return text
        ? `<td class="${profile.id === state.currentProfileId ? "current-col" : ""}"><span class="range-val">${escapeHtml(text.main)}</span>${text.sub ? `<span class="sub-val">${escapeHtml(text.sub)}</span>` : ""}</td>`
        : `<td class="${profile.id === state.currentProfileId ? "current-col" : ""}"><span class="sub-val">—</span></td>`;
    });
    const idLabel = Array.isArray(skill.skill_ids) && skill.skill_ids.length > 1
      ? skill.skill_ids.join("/")
      : String(skill.id);
    skillRows.push(`
      <tr>
        <td class="skill-col">${escapeHtml(skill.name || `Skill ${skill.id}`)} <span class="mono">#${escapeHtml(idLabel)}</span><span class="sub-val">Requires ${escapeHtml(formatFp(skill.fp_cost_tenths))} FP</span></td>
        ${cells.join("")}
      </tr>`);
  }
  const matrixHeader = profiles.map((profile) => `
    <th class="${profile.id === state.currentProfileId ? "current-col" : ""}">
      <button type="button" class="profile-link" data-load-profile="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</button>
    </th>`).join("");
  els.profileComparison.innerHTML = `
    <table class="comparison-table">
      <thead>
        <tr>
          <th>Profile</th>
          <th>Lv</th>
          <th>STR</th>
          <th>ATP</th>
          <th>SOR</th>
          <th>DFP</th>
          <th>MGR</th>
          <th>EVA</th>
          <th>LCK</th>
        </tr>
      </thead>
      <tbody>${statRows}</tbody>
    </table>
    <div class="comparison-matrix">
      <table class="comparison-table">
        <thead>
          <tr><th>Skill</th>${matrixHeader}</tr>
        </thead>
        <tbody>
          ${skillRows.length ? skillRows.join("") : `<tr><td colspan="${profiles.length + 1}" class="comparison-empty">No numeric damage, heal, or drain skills for the current profiles.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

// ---------- Rendering: reference tables ----------

function renderPersonalSkills() {
  const list = (state.data.personal_skills || []).filter((ps) => !String(ps.name || "").startsWith("("));
  els.personalSkillsList.innerHTML = list.map((ps) => `
    <div class="personal-skill">
      <span class="ps-id mono">#${ps.id}</span>
      <span><span class="ps-name">${escapeHtml(ps.name)}</span><span class="ps-desc">${escapeHtml(ps.description || "")}</span></span>
      <span class="ps-meta mono">cost ${ps.ps_cost}${ps.param_value ? ` · param ${ps.param_value}` : ""}</span>
    </div>`).join("");
}

function renderStatusReference() {
  const entries = [];
  for (let bit = 0; bit <= 27; bit++) {
    const info = STATUS_BITS[bit];
    if (!info) continue;
    const ps = PS_RESIST_ROWS.find((r) => r.bit === bit);
    const wards = WARD_GEAR[bit] || [];
    const metaParts = [];
    if (ps) metaParts.push(`PS ${ps.psId} ${ps.psName} — blocks 24% / 49% / 74% at ranks 1/2/3`);
    if (bit === 1) metaParts.push("No PS row (PS 17 masks bit 2 only)");
    if (bit === 9) metaParts.push("No PS row (PS 23 masks bit 8 only)");
    if (wards.length) metaParts.push(`Gear wards: ${wards.join(", ")}`);
    if (bit >= 26) metaParts.push("Dropped by Stage-3 handler dispatch (bits 0..25 only)");
    entries.push(`
      <div class="status-ref-entry">
        <div class="status-ref-head">
          <span class="status-ref-bit mono">bit ${bit}</span>
          <span class="status-ref-name">${escapeHtml(info.name)}</span>
          <span class="status-ref-cat">${escapeHtml(statusCategoryLabel(info.category))}</span>
        </div>
        <div class="status-ref-note">${escapeHtml(info.note)}</div>
        ${metaParts.length ? `<div class="status-ref-meta">${escapeHtml(metaParts.join(" · "))}</div>` : ""}
      </div>`);
  }
  els.statusReference.innerHTML = entries.join("");
}

// ---------- Full render + selection ----------

function renderAll() {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  const stats = getStats();
  renderCharacterList();
  renderProfileControls();
  renderToolbarAndIdentity();
  renderEquipment(char, profile, stats);
  renderStatsTable(char, profile, stats);
  renderTargetControls();
  renderBaseAttack();
  renderProfileComparison(char);
  renderSkills(char, profile, stats);
  renderForceSkills(char, profile, stats);
  renderPersonalSkills();
  renderStatusReference();
}

function selectProfile(profileId) {
  const profile = state.profiles.get(profileId);
  if (!profile) return;
  state.currentProfileId = profile.id;
  if (profile.charId != null) {
    state.selectedByChar[profile.charId] = profile.id;
  }
  scheduleMetaSave();
  renderAll();
  setSavedStatus("Loaded from IndexedDB.", "saved");
}

function ensureProfileForCharacter(charId, { create = true } = {}) {
  const selectedId = state.selectedByChar[charId];
  if (selectedId && state.profiles.get(selectedId)?.charId === charId) {
    return state.profiles.get(selectedId);
  }
  let profile = profilesForChar(charId)[0] || null;
  if (!profile && create) {
    const count = [...state.profiles.values()].filter((p) => p.charId === charId).length;
    profile = makeDefaultProfile(charId, count ? `Profile ${count + 1}` : "Default");
    state.profiles.set(profile.id, profile);
    saveProfile(profile);
  }
  if (profile) {
    state.selectedByChar[charId] = profile.id;
    return profile;
  }
  return null;
}

function loadCurrentCharacterModel() {
  const char = currentCharacter();
  if (!char) return;
  loadModelForCharacter(char).catch((err) => {
    console.error(err);
    els.hudTitle.textContent = `Error loading ${char.name}`;
    els.hudStats.textContent = err.message;
  });
}

function selectCharacter(charId, { updateHash = true } = {}) {
  const char = state.charById.get(charId);
  if (!char) return;
  const changed = state.selectedCharId !== charId;
  state.selectedCharId = charId;
  const profile = ensureProfileForCharacter(charId);
  state.currentProfileId = profile ? profile.id : null;
  if (updateHash) {
    try {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}#character=${charId}`);
    } catch {
      window.location.hash = `character=${charId}`;
    }
  }
  scheduleMetaSave();
  renderAll();
  if (changed) loadCurrentCharacterModel();
}

function stepCharacter(delta) {
  if (!state.characters.length) return;
  const index = state.characters.findIndex((c) => c.id === state.selectedCharId);
  const next = index < 0 ? 0 : clamp(index + delta, 0, state.characters.length - 1);
  if (state.characters[next]) selectCharacter(state.characters[next].id);
}

// ---------- UI events ----------

els.characterList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-character]");
  if (!button) return;
  selectCharacter(Number(button.dataset.character));
});

els.knightBlazerToggle?.addEventListener("click", () => {
  const char = currentCharacter();
  if (!char || char.id !== 0 || !knightBlazerRecord()?.skills?.length) return;
  state.knightBlazer = !state.knightBlazer;
  scheduleMetaSave();
  renderAll();
  loadCurrentCharacterModel();
  setSavedStatus(
    state.knightBlazer
      ? "Knight Blazer form active for this profile view."
      : "Reverted to Ashley's normal form.",
    "saved"
  );
});

els.profileSelect.addEventListener("change", () => {
  selectProfile(els.profileSelect.value);
});

els.profileName.addEventListener("input", () => {
  const profile = currentProfile();
  if (!profile) return;
  profile.name = els.profileName.value.trim() || "Profile";
  const option = [...els.profileSelect.options].find((o) => o.value === profile.id);
  if (option) option.textContent = profile.name;
  scheduleProfileSave();
  renderCharacterList();
  renderProfileComparison(currentCharacter());
  renderToolbarAndIdentity();
});

els.levelInput.addEventListener("input", () => {
  const profile = currentProfile();
  if (!profile) return;
  profile.level = clamp(toInt(els.levelInput.value, 99), 1, 99);
  els.levelRange.value = String(profile.level);
  scheduleProfileSave();
  renderToolbarAndIdentity();
  renderStatsTable(currentCharacter(), profile, getStats());
  renderBaseAttack();
  renderSkills(currentCharacter(), profile, getStats());
  renderForceSkills(currentCharacter(), profile, getStats());
  renderProfileComparison(currentCharacter());
  renderCharacterList();
});
els.levelRange.addEventListener("input", () => {
  const profile = currentProfile();
  if (!profile) return;
  profile.level = clamp(toInt(els.levelRange.value, 99), 1, 99);
  els.levelInput.value = String(profile.level);
  scheduleProfileSave();
  renderToolbarAndIdentity();
  renderStatsTable(currentCharacter(), profile, getStats());
  renderBaseAttack();
  renderSkills(currentCharacter(), profile, getStats());
  renderForceSkills(currentCharacter(), profile, getStats());
  renderProfileComparison(currentCharacter());
  renderCharacterList();
});

els.newProfileBtn.addEventListener("click", () => {
  const char = currentCharacter();
  if (!char) return;
  const count = [...state.profiles.values()].filter((p) => p.charId === char.id).length;
  const profile = makeDefaultProfile(char.id, `Profile ${count + 1}`);
  state.profiles.set(profile.id, profile);
  state.selectedByChar[char.id] = profile.id;
  state.currentProfileId = profile.id;
  saveProfile(profile);
  scheduleMetaSave();
  renderAll();
  setSavedStatus("New profile saved to IndexedDB.", "saved");
});

els.duplicateProfileBtn.addEventListener("click", () => {
  const char = currentCharacter();
  const source = currentProfile();
  if (!char || !source) return;
  const clone = JSON.parse(JSON.stringify(source));
  clone.id = makeId();
  clone.name = `${source.name} copy`;
  clone.updatedAt = Date.now();
  clone.charId = char.id;
  const profile = normalizeProfile(clone, char.id);
  state.profiles.set(profile.id, profile);
  state.selectedByChar[char.id] = profile.id;
  state.currentProfileId = profile.id;
  saveProfile(profile);
  scheduleMetaSave();
  renderAll();
  setSavedStatus("Copied profile saved to IndexedDB.", "saved");
});

els.deleteProfileBtn.addEventListener("click", async () => {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  const rest = profilesForChar(char.id).filter((p) => p.id !== profile.id);
  if (!rest.length) {
    setSavedStatus("At least one profile is kept per character.", "error");
    return;
  }
  clearTimeout(state.saveTimer);
  state.profiles.delete(profile.id);
  await deleteProfile(profile.id);
  state.currentProfileId = rest[0].id;
  state.selectedByChar[char.id] = rest[0].id;
  scheduleMetaSave();
  renderAll();
  setSavedStatus("Profile deleted.", "saved");
});

els.equipGrid.addEventListener("change", (event) => {
  const select = event.target.closest("select[data-equip-slot]");
  if (!select) return;
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  profile.equip[select.dataset.equipSlot] = select.value === "" ? null : Number(select.value);
  scheduleProfileSave();
  renderEquipment(char, profile, getStats());
  renderStatsTable(char, profile, getStats());
  renderBaseAttack();
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});

els.armSection.addEventListener("change", (event) => {
  const select = event.target.closest("select[data-arm-field]");
  if (!select) return;
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  const armId = select.dataset.armId;
  const field = select.dataset.armField;
  profile.arms[armId] = {
    ...(profile.arms[armId] || { power_lv: 1, hit_lv: 1, bullet_lv: 1 }),
    [field]: clamp(toInt(select.value, 1), 1, 10),
  };
  scheduleProfileSave();
  renderArmSection(char, profile);
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});

els.armSection.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-arm-bulk]");
  if (!button) return;
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  const lv = clamp(toInt(button.dataset.armBulk, 1), 1, 10);
  for (const armId of char.arm_ids || []) {
    profile.arms[String(armId)] = { power_lv: lv, hit_lv: lv, bullet_lv: lv };
  }
  scheduleProfileSave();
  renderArmSection(char, profile);
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});

els.statTable.addEventListener("input", (event) => {
  const input = event.target.closest("input[data-bonus-stat]");
  if (!input) return;
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  const stat = input.dataset.bonusStat;
  profile.bonuses[stat] = toInt(input.value, 0);
  scheduleProfileSave();
  updateStatsValuesOnly();
  renderBaseAttack();
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});

els.psPAtk.addEventListener("change", () => {
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  profile.psRanks.pAtk = clamp(toInt(els.psPAtk.value, 0), 0, 3);
  scheduleProfileSave();
  renderBaseAttack();
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});
els.psMAtk.addEventListener("change", () => {
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  profile.psRanks.mAtk = clamp(toInt(els.psMAtk.value, 0), 0, 3);
  scheduleProfileSave();
  renderSkills(char, profile, getStats());
  renderForceSkills(char, profile, getStats());
  renderProfileComparison(char);
});

function handleCrestChange() {
  const profile = currentProfile();
  const char = currentCharacter();
  if (!profile || !char) return;
  profile.crestS = Boolean(els.crestS?.checked);
  profile.crestE = Boolean(els.crestE?.checked);
  scheduleProfileSave();
  const stats = getStats();
  renderSkills(char, profile, stats);
  renderForceSkills(char, profile, stats);
  renderProfileComparison(char);
}
els.crestS.addEventListener("change", handleCrestChange);
els.crestE.addEventListener("change", handleCrestChange);

function handleTargetInput() {
  const char = currentCharacter();
  const profile = currentProfile();
  if (!char || !profile) return;
  state.target = normalizeTarget({
    ...state.target,
    level: els.targetLevel.value,
    dfp: els.targetDfp.value,
    mgr: els.targetMgr.value,
    res: els.targetRes.value,
    eva: els.targetEva.value,
    lck: els.targetLck.value,
    vit: els.targetVit.value,
    monsterId: els.targetMonsterId.value,
    byte2046: els.targetByte2046.value,
    gella: els.targetGella.value,
    affinity: els.targetAffinity.value,
    defend: els.targetDefend.checked,
  });
  scheduleMetaSave();
  renderTargetMonsterSummary();
  const stats = getStats();
  renderBaseAttack();
  renderSkills(char, profile, stats);
  renderForceSkills(char, profile, stats);
  renderProfileComparison(char);
}
function handleTargetCommit() {
  handleTargetInput();
  renderTargetControls();
}
for (const input of [els.targetLevel, els.targetDfp, els.targetMgr, els.targetRes, els.targetEva, els.targetLck, els.targetVit, els.targetMonsterId, els.targetByte2046, els.targetGella, els.targetAffinity, els.targetDefend]) {
  input.addEventListener("input", handleTargetInput);
  input.addEventListener("change", handleTargetCommit);
}

els.targetMonsterSearch.addEventListener("input", () => {
  renderTargetMonsterOptions();
});

els.targetMonsterSelect.addEventListener("change", () => {
  applyTargetMonster(els.targetMonsterSelect.value);
});

els.baseAttackCharges.addEventListener("input", () => {
  state.baseAttackCharges = clamp(toInt(els.baseAttackCharges.value, 0), 0, 255);
  scheduleMetaSave();
  renderBaseAttack();
  const char = currentCharacter();
  if (char) renderProfileComparison(char);
});
els.baseAttackCharges.addEventListener("change", () => {
  state.baseAttackCharges = clamp(toInt(els.baseAttackCharges.value, 0), 0, 255);
  els.baseAttackCharges.value = String(state.baseAttackCharges);
  scheduleMetaSave();
  renderBaseAttack();
  const char = currentCharacter();
  if (char) renderProfileComparison(char);
});

els.profileComparison.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-load-profile]");
  if (!button) return;
  selectProfile(button.dataset.loadProfile);
});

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
  const char = currentCharacter();
  if (char) {
    renderToolbarAndIdentity();
    await loadModelForCharacter(char);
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

// ---------- Data load / init ----------

async function loadCharacterData() {
  const response = await fetch(DATA_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load character data at ${DATA_URL} (HTTP ${response.status}).`);
  }
  const payload = await response.json();
  state.data = payload;
  state.characters = (payload.characters || []).slice().sort((a, b) => a.id - b.id);
  state.charById = new Map(state.characters.map((c) => [c.id, c]));
  state.itemsById = new Map((payload.items || []).map((item) => [item.id, item]));
  state.armsById = new Map((payload.arms || []).map((arm) => [arm.id, arm]));
}

async function loadMonsterData() {
  try {
    const response = await fetch(MONSTER_DATA_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Failed to load monster data at ${MONSTER_DATA_URL} (HTTP ${response.status}).`);
    }
    const payload = await response.json();
    state.monsters = (payload.monsters || []).slice().sort((a, b) => a.monster_id - b.monster_id);
    state.monsterById = new Map(state.monsters.map((monster) => [monster.monster_id, monster]));
    state.monstersError = "";
  } catch (err) {
    console.warn("Monster data unavailable for target picker.", err);
    state.monsters = [];
    state.monsterById = new Map();
    state.monstersError = err?.message || String(err);
  }
}

async function loadWorkspace() {
  const stored = await loadMeta("workspace", null);
  state.target = normalizeTarget(stored?.target);
  state.baseAttackCharges = clamp(toInt(stored?.baseAttackCharges, 0), 0, 255);
  state.knightBlazer = Boolean(stored?.knightBlazer);
  if (state.target.selectedMonsterId != null) {
    const monster = state.monsterById.get(state.target.selectedMonsterId);
    if (monster) {
      state.target.monsterId = state.target.selectedMonsterId;
      state.target.monsterAffinity = monsterAffinityMasks(monster);
    } else {
      state.target.selectedMonsterId = null;
      if (state.target.affinity === "monster") state.target.affinity = "neutral";
    }
  }
  state.selectedByChar = stored?.selectedByChar && typeof stored.selectedByChar === "object"
    ? { ...stored.selectedByChar }
    : {};
  const loadedProfiles = await loadAllProfiles();
  for (const raw of loadedProfiles) {
    if (!state.charById.has(toInt(raw.charId))) continue;
    const normalized = normalizeProfile(raw, toInt(raw.charId));
    state.profiles.set(normalized.id, normalized);
  }
  // Keep selected ids pointing at live profiles.
  for (const [charId, profileId] of Object.entries(state.selectedByChar)) {
    if (!state.profiles.has(profileId)) delete state.selectedByChar[charId];
  }
  const hashMatch = window.location.hash.match(/character=(\d+)/);
  const wanted = hashMatch ? Number(hashMatch[1]) : null;
  const fromMeta = stored?.selectedCharId != null ? Number(stored.selectedCharId) : null;
  const initial =
    (wanted != null && state.charById.get(wanted)) ||
    (fromMeta != null && state.charById.get(fromMeta)) ||
    state.characters[0] ||
    null;
  if (initial) {
    selectCharacter(initial.id, { updateHash: false });
  } else {
    els.characterTitle.textContent = "No characters found";
    els.characterSubtitle.textContent = "The character data file has no records.";
  }
}

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  if (e.repeat) return;
  if (e.code === "Space") {
    e.preventDefault();
    els.playPauseBtn.click();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    stepCharacter(-1);
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    stepCharacter(1);
  } else if (e.key === ",") {
    stepAnimationFrame(-1);
  } else if (e.key === ".") {
    stepAnimationFrame(1);
  }
});

window.addEventListener("hashchange", () => {
  const match = window.location.hash.match(/character=(\d+)/);
  if (!match) return;
  const id = Number(match[1]);
  if (id !== state.selectedCharId && state.charById.has(id)) {
    selectCharacter(id, { updateHash: false });
  }
});

async function init() {
  displayManager.syncFromDOM(els);
  syncPlaybackUI();
  animate();

  try {
    await loadCharacterData();
  } catch (err) {
    console.error(err);
    els.characterTitle.textContent = "Character Guide";
    els.characterSubtitle.textContent = err.message;
    els.hudTitle.textContent = "Character data load error";
    els.hudStats.textContent = err.message;
    return;
  }

  await loadMonsterData();

  try {
    await loadWorkspace();
  } catch (err) {
    console.error(err);
    els.characterSubtitle.textContent = `Profile storage error: ${err.message}`;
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
