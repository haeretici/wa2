import {
  loadAllProfiles,
  saveProfile,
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
  clamp,
  toInt,
  formatNumber,
  computeStats,
  computeSkill,
  evaluateHit,
  elementMaskFromNames,
  getSkillFpCost,
} from "./rules.js";

const DATA_URL = "data/characters.json";
const MONSTER_DATA_URL = "../album/data/monsters.json";
const SLOT_DEFS = [
  { key: "weapon", label: "Weapon", bit: 0x01 },
  { key: "gear", label: "Gear", bit: 0x02 },
  { key: "body", label: "Body", bit: 0x04 },
  { key: "head", label: "Head", bit: 0x08 },
  { key: "medium", label: "Medium", bit: 0x10 },
];
const SCOPE_LABELS = {
  0: "single ally",
  1: "single opposing target",
  2: "target group (same monster type)",
  3: "target group (same monster type)",
  4: "all allies (incl. self)",
  5: "all enemies",
  6: "self",
  7: "all allies except self",
  14: "all actors",
  15: "copies previous target",
};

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
  ashley: null,
  kb: null,
  itemsById: new Map(),
  profiles: new Map(),
  currentProfileId: null,
  monsters: [],
  monsterById: new Map(),
  monstersError: "",
  workspaceMeta: {},
  target: { ...DEFAULT_TARGET, monsterAffinity: { ...DEFAULT_TARGET.monsterAffinity } },
  profileSaveTimer: null,
  metaSaveTimer: null,
};

const els = {
  profileSelect: document.getElementById("kbProfileSelect"),
  levelInput: document.getElementById("kbLevelInput"),
  levelRange: document.getElementById("kbLevelRange"),
  savedStatus: document.getElementById("kbSavedStatus"),
  storageNote: document.getElementById("kbStorageNote"),
  title: document.getElementById("kbTitle"),
  subtitle: document.getElementById("kbSubtitle"),
  toolbarMeta: document.getElementById("kbToolbarMeta"),
  identityCharacter: document.getElementById("kbIdentityCharacter"),
  identityClass: document.getElementById("kbIdentityClass"),
  identityAccess: document.getElementById("kbIdentityAccess"),
  identityBonus: document.getElementById("kbIdentityBonus"),
  identityHp: document.getElementById("kbIdentityHp"),
  identityHint: document.getElementById("kbIdentityHint"),
  equipGrid: document.getElementById("kbEquipGrid"),
  equipTraits: document.getElementById("kbEquipTraits"),
  statTable: document.getElementById("kbStatTable"),
  monsterSearch: document.getElementById("kbMonsterSearch"),
  monsterSelect: document.getElementById("kbMonsterSelect"),
  monsterSummary: document.getElementById("kbMonsterSummary"),
  targetDfp: document.getElementById("kbTargetDfp"),
  targetMgr: document.getElementById("kbTargetMgr"),
  targetAffinity: document.getElementById("kbTargetAffinity"),
  targetDefend: document.getElementById("kbTargetDefend"),
  damageTable: document.getElementById("kbDamageTable"),
  skillList: document.getElementById("kbSkillList"),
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

function normalizeProfile(raw) {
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
    charId: 0,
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

function makeDefaultProfile() {
  return normalizeProfile({
    id: makeId(),
    charId: 0,
    name: "Default",
    level: 99,
    baseLck: 2,
    updatedAt: Date.now(),
  });
}

function normalizeTarget(raw) {
  const t = raw && typeof raw === "object" ? raw : {};
  const ma = t.monsterAffinity && typeof t.monsterAffinity === "object" ? t.monsterAffinity : {};
  const selectedRaw = t.selectedMonsterId;
  return {
    ...DEFAULT_TARGET,
    ...t,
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

function currentProfile() {
  return state.profiles.get(state.currentProfileId) || null;
}

function selectedTargetMonster() {
  if (state.target.selectedMonsterId == null) return null;
  return state.monsterById.get(state.target.selectedMonsterId) || null;
}

function getStats(profile = currentProfile()) {
  if (!state.ashley || !profile) return null;
  return computeStats(state.ashley, profile, state.itemsById, { knightBlazer: true });
}

function itemOptionLabel(item) {
  const stats = Object.entries(item.stats_display || {})
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return `${item.name} (#${item.id})${stats ? ` — ${stats}` : ""}`;
}

function setSavedStatus(text, cls = "") {
  if (!els.savedStatus) return;
  els.savedStatus.textContent = text;
  els.savedStatus.className = `saved-status${cls ? ` ${cls}` : ""}`;
}

function scheduleProfileSave() {
  const profile = currentProfile();
  if (!profile) return;
  profile.updatedAt = Date.now();
  setSavedStatus("Saving…", "saving");
  clearTimeout(state.profileSaveTimer);
  state.profileSaveTimer = setTimeout(async () => {
    if (!state.profiles.has(profile.id)) return;
    await saveProfile(profile);
    if (currentProfile()?.id === profile.id) {
      setSavedStatus(isMemoryOnly() ? "Saved in memory (IndexedDB unavailable)." : "Saved to the shared Ashley profile.", "saved");
    }
  }, 180);
}

function scheduleMetaSave() {
  if (currentProfile()) {
    state.workspaceMeta.selectedByChar = {
      ...(state.workspaceMeta.selectedByChar || {}),
      0: currentProfile().id,
    };
  }
  state.workspaceMeta.target = state.target;
  clearTimeout(state.metaSaveTimer);
  state.metaSaveTimer = setTimeout(() => {
    saveMeta("workspace", state.workspaceMeta);
  }, 120);
}

// ---------- Rendering ----------

function renderProfileControls() {
  const profile = currentProfile();
  if (!profile) return;
  const profiles = [...state.profiles.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  );
  els.profileSelect.innerHTML = profiles.map((p) => `
    <option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>
  `).join("");
  els.profileSelect.value = profile.id;
  els.levelInput.value = String(profile.level);
  els.levelRange.value = String(profile.level);
}

function renderIdentity() {
  const profile = currentProfile();
  const stats = getStats();
  if (!profile || !stats || !state.kb) return;
  els.title.textContent = "Ashley — Knight Blazer";
  els.subtitle.textContent = `KnightBlazer · Lv ${profile.level} · ${state.kb.skills.length} form skills · shared profile ${profile.name}`;
  els.toolbarMeta.textContent = `Knight Blazer · Lv ${profile.level}`;
  els.identityCharacter.textContent = "Ashley (#0)";
  els.identityClass.textContent = `${state.kb.class_name} (class ${state.kb.class_id})`;
  els.identityAccess.textContent = `Access (Force Lv 4) — ${formatFp(state.kb.access_fp_tenths)} FP spent`;
  els.identityBonus.textContent = `+${state.kb.base_stat_bonus_pct}% of level base stats`;
  els.identityHp.textContent = `${formatNumber(stats.maxHp)} HP (unchanged)`;
  els.identityHint.textContent =
    `Form bonus adds floor(base × 0.80) to STR, VIT, SOR, RES, ATP, DFP, MGR and EVA; LCK and HP stay at Ashley's values. ` +
    `Equipment, level and profile bonuses are shared with the Character Guide profile.`;
  els.storageNote.textContent = isMemoryOnly()
    ? "IndexedDB unavailable; profiles are kept in memory only."
    : "Shared Ashley profiles from IndexedDB (wa2_characters).";
}

function renderEquipment(profile) {
  const optionsFor = (slotDef) => state.data.items
    .filter((item) => {
      const mask = Number.parseInt(item.equip_char_mask || "0", 16) || 0;
      return (mask & 1) !== 0 && (item.category_flag & slotDef.bit) !== 0;
    })
    .sort((a, b) => a.id - b.id);

  els.equipGrid.innerHTML = SLOT_DEFS.map((slotDef) => {
    const options = optionsFor(slotDef);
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
        <select data-kb-equip-slot="${slotDef.key}">${optionHtml}</select>
        ${validSelected ? `<div class="item-stats">${statTags}</div><p class="item-desc">${escapeHtml(validSelected.description || "")}</p>` : `<p class="item-desc">No item equipped.</p>`}
      </div>`;
  }).join("");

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
    if (slotDef.key === "medium") traits.push(`<span class="trait-badge">${escapeHtml(item.name)}: ${escapeHtml(item.description || "")}</span>`);
  }
  els.equipTraits.innerHTML = traits.join("");
}

function renderStatsTable(profile, stats) {
  const rows = STAT_NAMES.map((stat) => {
    const cap = FINAL_CAPS[stat];
    const equipCap = EQUIP_CAPS[stat];
    const delta = stats.itemDelta[stat];
    const deltaClass = delta > 0 ? "delta-pos" : delta < 0 ? "delta-neg" : "";
    const finalRaw = stats.rawFinal[stat];
    const final = stats.final[stat];
    const formBonus = stats.formBonus[stat] || 0;
    const capNote = stats.capped[stat]
      ? `<span class="cap-detail" data-kb-capnote="${stat}">capped from ${formatNumber(finalRaw)}</span>`
      : `<span class="cap-detail" data-kb-capnote="${stat}"></span>`;
    const capLabel = stat === "EVA" ? "0..100 (equip 0..99)" : `0..${cap}`;
    return `
      <tr data-kb-stat-row="${stat}">
        <td><span class="stat-name">${stat}</span><span class="cap-note">${capLabel}</span></td>
        <td class="base-val mono">${formatNumber(stats.base[stat])}</td>
        <td class="mono ${deltaClass}">${formatSigned(delta)}</td>
        <td class="equip-val mono" data-kb-equip="${stat}" title="base + item delta = ${stats.base[stat]} + ${delta}; clamped to 0..${equipCap}">${formatNumber(stats.equipped[stat])}</td>
        <td class="mono ${formBonus > 0 ? "delta-pos" : ""}" data-kb-formbonus="${stat}">${formatSigned(formBonus)}</td>
        <td><input type="number" step="1" data-kb-bonus-stat="${stat}" value="${stats.bonus[stat]}" aria-label="${stat} custom bonus" /></td>
        <td><span class="final-val${stats.capped[stat] ? " capped" : ""}" data-kb-final="${stat}">${formatNumber(final)}</span>${capNote}</td>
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
          <th>Knight Blazer +80% base</th>
          <th>Bonus (editable)</th>
          <th>Final (capped)</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function updateStatValues() {
  const profile = currentProfile();
  const stats = getStats(profile);
  if (!profile || !stats) return;
  for (const stat of STAT_NAMES) {
    const finalEl = els.statTable.querySelector(`[data-kb-final="${stat}"]`);
    if (finalEl) {
      finalEl.textContent = formatNumber(stats.final[stat]);
      finalEl.classList.toggle("capped", stats.capped[stat]);
    }
    const noteEl = els.statTable.querySelector(`[data-kb-capnote="${stat}"]`);
    if (noteEl) {
      noteEl.textContent = stats.capped[stat] ? `capped from ${formatNumber(stats.rawFinal[stat])}` : "";
    }
  }
}

function renderMonsterOptions() {
  const query = (els.monsterSearch.value || "").trim().toLowerCase();
  const matches = query
    ? state.monsters.filter((monster) => `${monster.name || ""} #${monster.monster_id}`.toLowerCase().includes(query))
    : state.monsters;
  const selected = selectedTargetMonster();
  const list = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
  const options = [`<option value="">Manual target (no monster)</option>`];
  if (!state.monsters.length) {
    const message = state.monstersError ? `Monster list unavailable — ${state.monstersError}` : "Loading monsters…";
    options.push(`<option disabled>${escapeHtml(message)}</option>`);
  } else if (!list.length) {
    options.push(`<option disabled>No monster matches the filter</option>`);
  } else {
    for (const monster of list) {
      const label = `${monster.name} (#${monster.monster_id}) — Lv ${monster.level} · ${formatNumber(monster.hp)} HP`;
      options.push(`<option value="${monster.monster_id}">${escapeHtml(label)}</option>`);
    }
  }
  els.monsterSelect.innerHTML = options.join("");
  els.monsterSelect.value = selected ? String(selected.monster_id) : "";
}

function renderMonsterSummary() {
  const monster = selectedTargetMonster();
  const t = state.target;
  if (!monster) {
    const message = state.monstersError
      ? `Monster list unavailable (${state.monstersError}). Manual target values remain available.`
      : "Manual target mode — pick a monster above to auto-fill DFP, MGR and elemental affinities.";
    els.monsterSummary.innerHTML = `<span class="target-monster-empty">${escapeHtml(message)}</span>`;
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
  els.monsterSummary.innerHTML = `
    <div class="target-monster-main">
      <strong>${escapeHtml(monster.name)}</strong>
      <span class="mono">#${monster.monster_id}</span>
      <span>Lv ${monster.level} · DFP ${formatNumber(t.dfp)} · MGR ${formatNumber(t.mgr)} · ${formatNumber(monster.hp)} HP</span>
    </div>
    <div class="target-monster-affinity">Affinity: ${escapeHtml(affinitySource)}${affinityBits.length ? ` · ${escapeHtml(affinityBits.join(" · "))}` : " · no elemental affinities"}</div>`;
}

function renderTargetControls() {
  const t = state.target;
  els.targetDfp.value = String(t.dfp);
  els.targetMgr.value = String(t.mgr);
  els.targetAffinity.value = t.affinity;
  els.targetDefend.checked = Boolean(t.defend);
  renderMonsterOptions();
  renderMonsterSummary();
}

function resultText(result) {
  if (result.primary?.kind === "absorb") return `Absorb: heals ${formatNumber(result.primary.min)}${result.primary.min === result.primary.max ? "" : `–${formatNumber(result.primary.max)}`} HP`;
  if (result.primary?.kind === "damage" && result.primary.min != null) {
    const range = result.primary.min === result.primary.max
      ? formatNumber(result.primary.min)
      : `${formatNumber(result.primary.min)}–${formatNumber(result.primary.max)}`;
    return `Damage: ${range}`;
  }
  return result.summary || "—";
}

function renderDamageTable() {
  const profile = currentProfile();
  const stats = getStats();
  if (!profile || !stats || !state.kb) return;
  const rows = state.kb.skills.map((skill) => {
    const result = computeSkill(skill, state.ashley, profile, stats, state.target, state.data);
    const hit = evaluateHit(skill, state.ashley, profile, stats, state.target, state.data);
    const fp = getSkillFpCost(skill, profile);
    return `
      <tr>
        <td>${escapeHtml(skill.name)} <span class="mono">#${escapeHtml((skill.skill_ids || [skill.id]).join("/"))}</span></td>
        <td class="mono">${escapeHtml(formatFp(fp.effectiveTenths))} FP</td>
        <td class="mono">${escapeHtml(hit.currentText || "100%")}</td>
        <td class="mono">${escapeHtml(resultText(result))}</td>
      </tr>`;
  }).join("");
  els.damageTable.innerHTML = `
    <table class="stat-table">
      <thead>
        <tr>
          <th>Skill</th>
          <th>FP required</th>
          <th>Hit</th>
          <th>Result vs current target</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderSkillList() {
  const profile = currentProfile();
  const stats = getStats();
  if (!profile || !stats || !state.kb) return;
  els.skillList.innerHTML = state.kb.skills.map((skill) => {
    const action = skill.action || {};
    const result = computeSkill(skill, state.ashley, profile, stats, state.target, state.data);
    const hit = evaluateHit(skill, state.ashley, profile, stats, state.target, state.data);
    const elements = Array.isArray(action.elements) ? action.elements : [];
    const fp = getSkillFpCost(skill, profile);
    const tags = [];
    tags.push(`<span class="skill-tag">${escapeHtml(skill.skill_class || "Skill")}</span>`);
    tags.push(`<span class="skill-tag fp-tag" title="Required FP threshold; ordinary skills do not spend FP.">Requires ${escapeHtml(formatFp(fp.effectiveTenths))} FP</span>`);
    if (skill.skill_ids?.length > 1) {
      tags.push(`<span class="skill-tag mono">Skills ${escapeHtml(skill.skill_ids.join("/"))}</span>`);
    } else {
      tags.push(`<span class="skill-tag mono">Skill ${escapeHtml(String(skill.id))}</span>`);
    }
    if (elements.length) tags.push(`<span class="skill-tag">${escapeHtml(elements.join(", "))}</span>`);
    tags.push(`<span class="skill-tag" title="${escapeHtml(action.scope || "")}">Scope: ${escapeHtml(SCOPE_LABELS[action.scope_id] || action.scope || `scope ${action.scope_id}`)}</span>`);
    tags.push(`<span class="skill-tag hit current-hit" title="Hit formula ${escapeHtml(String(action.hit_formula_id))} · ${escapeHtml(action.hit_rate || "")}">Hit: ${escapeHtml(hit.currentText || "—")}</span>`);
    if (action.formula_id) tags.push(`<span class="skill-tag mono">Formula ${escapeHtml(action.formula_id)}</span>`);

    const primary = result.primary || { kind: "none" };
    let primaryHtml = "";
    if (primary.kind === "damage" || primary.kind === "absorb") {
      primaryHtml = `<div class="skill-primary${primary.kind === "absorb" ? " absorb" : ""}">${escapeHtml(result.summary)}</div>`;
    } else {
      primaryHtml = `<div class="skill-primary">${escapeHtml(result.summary || "—")}</div>`;
    }
    const boostedHtml = result.boostedSummary
      ? `<div class="boosted-line">${escapeHtml(result.boostedSummary)}</div>`
      : "";
    const formulaLines = result.lines.map((line) => `<div class="formula-line">${escapeHtml(line)}</div>`).join("");
    const formulaNotes = result.notes.map((note) => `<div class="formula-note">${escapeHtml(note)}</div>`).join("");
    const effectNote = action.effect?.notes && !formulaNotes.includes(escapeHtml(action.effect.notes))
      ? `<div class="formula-line">${escapeHtml(action.effect.notes)}</div>`
      : "";
    const description = skill.description
      ? `<div class="skill-desc">${escapeHtml(skill.description)}</div>`
      : "";
    const noteText = skill.variant_note || skill.note || "";
    const noteHtml = noteText
      ? `<div class="kb-variant-note">${escapeHtml(noteText)}</div>`
      : "";
    return `
      <div class="skill-card">
        <div class="skill-head">
          <span class="skill-kind">Knight Blazer</span>
          <span class="skill-name">${escapeHtml(skill.name || `Skill ${skill.id}`)}</span>
          <span class="skill-id mono">#${escapeHtml(String(skill.id))}</span>
        </div>
        <div class="skill-meta">${tags.join("")}</div>
        ${primaryHtml}
        ${boostedHtml}
        <div class="skill-formula">
          <div class="formula-title">Formula ${escapeHtml(result.formulaHex)}</div>
          <div class="formula-code">${escapeHtml(result.formulaText)}</div>
          ${formulaLines}
          ${formulaNotes}
          ${effectNote}
        </div>
        ${description}
        ${noteHtml}
      </div>`;
  }).join("");
}

function renderAll() {
  const profile = currentProfile();
  const stats = getStats(profile);
  if (!profile || !stats) return;
  renderProfileControls();
  renderIdentity();
  renderEquipment(profile);
  renderStatsTable(profile, stats);
  renderTargetControls();
  renderDamageTable();
  renderSkillList();
}

function refreshAfterBuildChange() {
  const profile = currentProfile();
  const stats = getStats(profile);
  if (!profile || !stats) return;
  renderIdentity();
  renderStatsTable(profile, stats);
  renderDamageTable();
  renderSkillList();
}

function applyMonsterToTarget(monsterId) {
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
  renderDamageTable();
  renderSkillList();
}

// ---------- Events ----------

els.profileSelect.addEventListener("change", () => {
  const profile = state.profiles.get(els.profileSelect.value);
  if (!profile) return;
  state.currentProfileId = profile.id;
  scheduleMetaSave();
  renderAll();
  setSavedStatus("Loaded shared Ashley profile.", "saved");
});

function handleLevelInput(value) {
  const profile = currentProfile();
  if (!profile) return;
  profile.level = clamp(toInt(value, 99), 1, 99);
  els.levelInput.value = String(profile.level);
  els.levelRange.value = String(profile.level);
  scheduleProfileSave();
  refreshAfterBuildChange();
}
els.levelInput.addEventListener("input", () => handleLevelInput(els.levelInput.value));
els.levelRange.addEventListener("input", () => handleLevelInput(els.levelRange.value));

els.equipGrid.addEventListener("change", (event) => {
  const select = event.target.closest("select[data-kb-equip-slot]");
  if (!select) return;
  const profile = currentProfile();
  if (!profile) return;
  profile.equip[select.dataset.kbEquipSlot] = select.value === "" ? null : Number(select.value);
  scheduleProfileSave();
  renderEquipment(profile);
  refreshAfterBuildChange();
});

els.statTable.addEventListener("input", (event) => {
  const input = event.target.closest("input[data-kb-bonus-stat]");
  if (!input) return;
  const profile = currentProfile();
  if (!profile) return;
  profile.bonuses[input.dataset.kbBonusStat] = toInt(input.value, 0);
  scheduleProfileSave();
  updateStatValues();
  renderDamageTable();
  renderSkillList();
});

function handleTargetInput() {
  state.target = normalizeTarget({
    ...state.target,
    dfp: els.targetDfp.value,
    mgr: els.targetMgr.value,
    affinity: els.targetAffinity.value,
    defend: els.targetDefend.checked,
  });
  scheduleMetaSave();
  renderMonsterSummary();
  renderDamageTable();
  renderSkillList();
}
function handleTargetCommit() {
  handleTargetInput();
  renderTargetControls();
}
for (const input of [els.targetDfp, els.targetMgr, els.targetAffinity, els.targetDefend]) {
  input.addEventListener("input", handleTargetInput);
  input.addEventListener("change", handleTargetCommit);
}

els.monsterSearch.addEventListener("input", () => {
  renderMonsterOptions();
});
els.monsterSelect.addEventListener("change", () => {
  applyMonsterToTarget(els.monsterSelect.value);
});

// ---------- Load / init ----------

async function loadData() {
  const response = await fetch(DATA_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load character data at ${DATA_URL} (HTTP ${response.status}).`);
  }
  const payload = await response.json();
  state.data = payload;
  state.ashley = (payload.characters || []).find((character) => character.id === 0) || null;
  state.kb = payload.knight_blazer || null;
  state.itemsById = new Map((payload.items || []).map((item) => [item.id, item]));
  if (!state.ashley || !state.kb) {
    throw new Error("Character data is missing Ashley or the Knight Blazer form record.");
  }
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
  const stored = await loadMeta("workspace", {});
  state.workspaceMeta = stored && typeof stored === "object" ? { ...stored } : {};
  state.target = normalizeTarget(stored?.target);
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
  const loadedProfiles = await loadAllProfiles();
  for (const raw of loadedProfiles) {
    if (toInt(raw.charId, -1) !== 0) continue;
    const normalized = normalizeProfile(raw);
    state.profiles.set(normalized.id, normalized);
  }
  if (!state.profiles.size) {
    const profile = makeDefaultProfile();
    state.profiles.set(profile.id, profile);
    await saveProfile(profile);
  }
  const wanted = stored?.selectedByChar?.[0];
  state.currentProfileId = state.profiles.has(wanted)
    ? wanted
    : [...state.profiles.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0].id;
}

async function init() {
  try {
    await loadData();
  } catch (err) {
    console.error(err);
    els.title.textContent = "Knight Blazer";
    els.subtitle.textContent = err.message;
    return;
  }
  await loadMonsterData();
  try {
    await loadWorkspace();
  } catch (err) {
    console.error(err);
    els.subtitle.textContent = `Profile storage error: ${err.message}`;
  }
  renderAll();
}

init();
