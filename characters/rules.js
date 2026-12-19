// Character sheet, equipment, skill formula, hit-rate and status rules.
// All math follows the verified retail formulas in projects/wa2/docs/08_damage.md,
// projects/wa2/docs/06_rpg_tables.md and projects/wa2/battle/src/battle/.

export const STAT_NAMES = ["STR", "VIT", "SOR", "RES", "ATP", "DFP", "MGR", "EVA", "LCK"];
export const EQUIP_CAPS = {
  STR: 999, VIT: 999, SOR: 999, RES: 999,
  ATP: 999, DFP: 999, MGR: 999, EVA: 99, LCK: 4,
};
export const FINAL_CAPS = {
  STR: 999, VIT: 999, SOR: 999, RES: 999,
  ATP: 999, DFP: 999, MGR: 999, EVA: 100, LCK: 4,
};
export const ELEMENTS = [
  { bit: 0x01, name: "Earth" },
  { bit: 0x02, name: "Water" },
  { bit: 0x04, name: "Fire" },
  { bit: 0x08, name: "Wind" },
  { bit: 0x10, name: "Lightning" },
  { bit: 0x20, name: "Ice" },
  { bit: 0x40, name: "Light" },
  { bit: 0x80, name: "Darkness" },
];

export const PS_POWER_BY_RANK = [0, 5, 10, 15];

// Verified stage-2 PS resistance rows. The two table bugs:
// PS 17 masks only Poison (bit 2, misses Vile Poison bit 1); PS 23 masks only
// Sleep (bit 8, misses Nightmare bit 9).
export const PS_RESIST_ROWS = [
  { bit: 2, psId: 17, psName: "Poison" },
  { bit: 3, psId: 18, psName: "Disease" },
  { bit: 4, psId: 19, psName: "Forgetful" },
  { bit: 5, psId: 20, psName: "Blocking" },
  { bit: 6, psId: 21, psName: "Downhearted" },
  { bit: 7, psId: 22, psName: "Confusion" },
  { bit: 8, psId: 23, psName: "Sleep" },
  { bit: 10, psId: 24, psName: "Paralysis" },
  { bit: 11, psId: 25, psName: "Petrify" },
];

// Stage-3 ailment names and notes. Bit 4 is Forgetful and bit 5 is Blocking
// (the two names are swapped in the older monsters_ai helper).
export const STATUS_BITS = {
  0: {
    name: "KO", category: "ailment",
    note: "Death handler clears low status bits and stat deltas, and blocks incoming negative statuses while KO is set.",
  },
  1: {
    name: "Vile Poison", category: "ailment",
    note: "PS 17 (Poison) masks only bit 2 and misses Vile Poison. Wards: Moonstone, Full Libra, SheriffStar.",
  },
  2: {
    name: "Poison", category: "ailment",
    note: "PS 17 (Poison). Wards: Moonstone, Full Libra, SheriffStar.",
  },
  3: {
    name: "Disease", category: "ailment",
    note: "PS 18 (Disease). Wards: Hazel Sprig, Full Libra, SheriffStar.",
  },
  4: {
    name: "Forgetful", category: "ailment",
    note: "PS 19 (Forgetful). Wards: Memo Pen, Full Libra, SheriffStar.",
  },
  5: {
    name: "Blocking", category: "ailment",
    note: "PS 20 (Blocking). Wards: Silver Harp, Full Libra, SheriffStar. Blocking cancels the current action slot.",
  },
  6: {
    name: "Downhearted", category: "ailment",
    note: "PS 21 (Downhearted). Wards: Heart Leaf, Full Libra, SheriffStar. Raise effects add +10 instead of raising.",
  },
  7: {
    name: "Confusion", category: "ailment",
    note: "PS 22 (Confusion). Wards: Clear Chime, Full Libra, SheriffStar.",
  },
  8: {
    name: "Sleep", category: "ailment",
    note: "PS 23 (Sleep). No Sleep-only ward gear; Full Libra and SheriffStar block it. Stage-3 guard also checks active status flags.",
  },
  9: {
    name: "Nightmare", category: "ailment",
    note: "PS 23 (Sleep) masks only bit 8 and misses Nightmare. No Nightmare-only ward gear; Full Libra and SheriffStar block it. The Sleep action (skill 108) uses this bit.",
  },
  10: {
    name: "Paralysis", category: "ailment",
    note: "PS 24 (Paralysis). Wards: Blue Anklet, Full Libra, SheriffStar.",
  },
  11: {
    name: "Petrify", category: "ailment",
    note: "PS 25 (Petrify). Wards: Gaze Mirror, Full Libra, SheriffStar. While Petrify is set, incoming negative statuses are blocked.",
  },
  12: {
    name: "Air Screen/Air Guard flag", category: "action_flag",
    note: "Set by Air Screen and Air Guard; the status handler only sets this flag.",
  },
  13: {
    name: "Salvation revive flag", category: "action_flag",
    note: "Set by Salvation. The death handler revives once at VIT_eff * 10 and clears the flag.",
  },
  14: {
    name: "Blood Brothers revive flag", category: "action_flag",
    note: "Set by Blood Brothers (and one unnamed heal action); the death handler revives once at VIT_eff * 3 and clears the flag.",
  },
  15: {
    name: "Thanatos X", category: "action_flag",
    note: "Set by Thanatos X; the KO handler skips when this flag is set (sudden-death guard).",
  },
  16: {
    name: "Status Lock", category: "action_flag",
    note: "Set by Status Lok; blocks incoming negative ailments (poison through petrify).",
  },
  17: {
    name: "Rise&Shine", category: "action_flag",
    note: "Set by Rise&Shine; blocks Sleep and Nightmare; the action also clears Sleep and Nightmare.",
  },
  18: {
    name: "Might Body / Booster flag", category: "action_flag",
    note: "Set by Might Body and Booster; clearing it cancels the target's action for the rest of the round.",
  },
  19: {
    name: "Reflect", category: "action_flag",
    note: "Set by Reflect, Booster, and Crystal Coat. Adds 3 reflect charges (max 3). Spells with the reflect flag are reflected; Reflex gear also reflects.",
  },
  20: {
    name: "Poison-tick / targeting protection flag", category: "status_flag",
    note: "No action sets this flag; while set it skips poison tick damage and enemy actions of category 3/4/6 cannot hit.",
  },
  21: {
    name: "Invincible", category: "action_flag",
    note: "Set by Invincible; blocks hits and item effects and is cleared at round end.",
  },
  22: {
    name: "MageWeapon / HypeWeapon flag", category: "action_flag",
    note: "Set by MageWeapon and HypeWeapon; marks the attack-power buff.",
  },
  23: {
    name: "Hide in Shadows", category: "action_flag",
    note: "Set by Hide in Shadows; excluded as an AI target, cleared at round end and by Negative Flare/Void Effect.",
  },
  24: {
    name: "Defencer", category: "action_flag",
    note: "Set by Defencer; protects party from normal attacks; cleared by Negative Flare/Void Effect and revive clear.",
  },
  25: {
    name: "Field flag", category: "action_flag",
    note: "Set with the Field action flag by Field; while set, the Field elemental-halving mask is applied to the target.",
  },
  26: {
    name: "Field action flag", category: "action_flag",
    note: "Set and cleared alongside the Field flag by Field; status handling covers bits 0..25 only, so incoming bit 26 is dropped.",
  },
  27: {
    name: "Reflect status flag", category: "status_flag",
    note: "Appears in some action masks (e.g. Reflect); status handling covers bits 0..25 only, so incoming bit 27 is dropped.",
  },
};

export const WARD_GEAR = {
  1: ["Moonstone", "Full Libra", "SheriffStar"],
  2: ["Moonstone", "Full Libra", "SheriffStar"],
  3: ["Hazel Sprig", "Full Libra", "SheriffStar"],
  4: ["Memo Pen", "Full Libra", "SheriffStar"],
  5: ["Silver Harp", "Full Libra", "SheriffStar"],
  6: ["Heart Leaf", "Full Libra", "SheriffStar"],
  7: ["Clear Chime", "Full Libra", "SheriffStar"],
  8: ["Full Libra", "SheriffStar"],
  9: ["Full Libra", "SheriffStar"],
  10: ["Blue Anklet", "Full Libra", "SheriffStar"],
  11: ["Gaze Mirror", "Full Libra", "SheriffStar"],
};

export const PS_BLOCK_CHANCE = [0, 24, 49, 74];

export const HIT_LEVEL_TABLES = {
  8: [
    { min: null, max: -16, pct: 15 },
    { min: -15, max: -6, pct: 20 },
    { min: -5, max: 4, pct: 30 },
    { min: 5, max: 14, pct: 40 },
    { min: 15, max: null, pct: 50 },
  ],
  9: [
    { min: null, max: -16, pct: 20 },
    { min: -15, max: -6, pct: 30 },
    { min: -5, max: 4, pct: 50 },
    { min: 5, max: 14, pct: 75 },
    { min: 15, max: null, pct: 99 },
  ],
  18: [
    { min: null, max: -16, pct: 20 },
    { min: -15, max: -6, pct: 25 },
    { min: -5, max: 4, pct: 30 },
    { min: 5, max: 14, pct: 40 },
    { min: 15, max: 24, pct: 50 },
    { min: 25, max: null, pct: 100 },
  ],
};

export const LCK_DIFF_TABLES = {
  10: [60, 60, 60, 50, 40, 30, 20, 20, 20],
  11: [20, 20, 20, 30, 40, 50, 60, 60, 60],
  12: [75, 75, 75, 60, 50, 40, 30, 30, 30],
  13: [100, 100, 100, 50, 33, 25, 20, 20, 20],
};

export const LCK_SELF_TABLES = {
  14: [20, 25, 30, 40, 50],
  15: [60, 50, 40, 30, 20],
  16: [30, 40, 50, 60, 70],
  17: [20, 25, 33, 50, 100],
};

export const FLAT_HIT_RATES = { 0: 0, 1: 100, 2: 99, 3: 75, 4: 50, 20: 25 };

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function halfPlus(value) {
  return Math.trunc((toInt(value) + 1) / 2);
}

export function quarter(value) {
  const v = toInt(value);
  const q = Math.trunc((v * 25) / 10);
  return Math.trunc((q + 9) / 10);
}

export function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "—");
  return n.toLocaleString("en-US");
}

export function parseFlags(skill) {
  const parsed = Number.parseInt(String(skill?.skill_flags ?? "0"), 16);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function itemStatDelta(baseStat, rawMod) {
  const v = toInt(rawMod);
  const base = Math.max(0, toInt(baseStat));
  if (v >= 0) return v;
  if (v < -399) return v + 400;
  return Math.trunc((base * -v) / 100) - base;
}

export function getLevelRow(character, level) {
  const lv = clamp(toInt(level, 1), 1, 99);
  return character.levels[lv - 1] || character.levels[0];
}

export function computeStats(character, profile, itemsById, { knightBlazer = false } = {}) {
  const row = getLevelRow(character, profile.level);
  const baseLck = clamp(toInt(profile.baseLck, character.base_lck ?? 2), 0, 4);
  const base = {
    STR: row.str,
    VIT: row.vit,
    SOR: row.sor,
    RES: row.res,
    ATP: row.str,
    DFP: Math.trunc(row.vit / 2),
    MGR: Math.trunc(row.sor / 2),
    EVA: Math.trunc(row.res / 10),
    LCK: baseLck,
  };
  const itemDelta = {};
  const formBonus = {};
  const equipped = {};
  const bonus = {};
  const rawFinal = {};
  const final = {};
  const capped = {};
  const perItemByStat = {};
  const slots = ["weapon", "gear", "body", "head", "medium"];
  const formBonusStats = new Set(["STR", "VIT", "SOR", "RES", "ATP", "DFP", "MGR", "EVA"]);

  for (const stat of STAT_NAMES) {
    let sum = 0;
    const perItem = [];
    for (const slot of slots) {
      const itemId = profile.equip?.[slot];
      if (itemId == null) continue;
      const item = itemsById.get(Number(itemId));
      if (!item) continue;
      const raw = item.stats_raw?.[stat] ?? 0;
      if (!raw) continue;
      const delta = itemStatDelta(base[stat], raw);
      sum += delta;
      perItem.push({ slot, itemId: item.id, itemName: item.name, delta });
    }
    itemDelta[stat] = sum;
    // Equipped stats clamp: STR..MGR 0..999, EVA 0..99, LCK 0..4.
    equipped[stat] = clamp(sum + base[stat], 0, EQUIP_CAPS[stat]);
    // Knight Blazer form adds 80% of the level base stats after equipment.
    formBonus[stat] = knightBlazer && formBonusStats.has(stat)
      ? Math.trunc((base[stat] * 80) / 100)
      : 0;
    bonus[stat] = toInt(profile.bonuses?.[stat], 0);
    rawFinal[stat] = equipped[stat] + formBonus[stat] + bonus[stat];
    final[stat] = clamp(rawFinal[stat], 0, FINAL_CAPS[stat]);
    capped[stat] = final[stat] !== rawFinal[stat];
    perItemByStat[stat] = perItem;
  }

  return {
    level: row.level,
    row,
    maxHp: row.hp,
    base,
    itemDelta,
    formBonus,
    equipped,
    bonus,
    rawFinal,
    final,
    capped,
    perItemByStat,
    knightBlazer: Boolean(knightBlazer),
    levelExp: row.exp_total,
    expToNext: row.exp_to_next,
  };
}

export function getSkillFpCost(skill, profile, { force = false } = {}) {
  const baseTenths = toInt(skill?.fp_cost_tenths, 0);
  const consumed = force || skill?.fp_cost_mode === "force_spent";
  if (consumed) {
    return { baseTenths, effectiveTenths: baseTenths, consumed: true, crestEApplied: false };
  }
  const crestEApplied = Boolean(profile?.crestE) && skill?.skill_class === "Crest Sorcery";
  return {
    baseTenths,
    effectiveTenths: crestEApplied ? Math.trunc(baseTenths / 2) : baseTenths,
    consumed: false,
    crestEApplied,
  };
}

export function getArmState(arm, profile) {
  if (!arm) return null;
  const entry = profile.arms?.[String(arm.id)] || {};
  const powerLevel = clamp(toInt(entry.power_lv, 1), 1, 10);
  const hitLevel = clamp(toInt(entry.hit_lv, 1), 1, 10);
  const bulletLevel = clamp(toInt(entry.bullet_lv, 1), 1, 10);
  const curve = arm.power_curve_lv1_to_10 || [];
  const power = arm.base_power + toInt(curve[clamp(powerLevel - 1, 0, 9)], 0);
  const hit = arm.base_hit + clamp(hitLevel - 1, 0, 9) * 2;
  const bullets = arm.base_bullets + clamp(bulletLevel - 1, 0, 9);
  return { powerLevel, hitLevel, bulletLevel, power, hit, bullets };
}

export function computeS1(skill, profile, target, { boosted = false } = {}) {
  const action = skill.action;
  const flags = parseFlags(skill);
  const klass = flags & 3;
  let s1 = toInt(action?.power_multiplier, 0) * 10;
  const psP = clamp(toInt(profile.psRanks?.pAtk, 0), 0, 3);
  const psM = clamp(toInt(profile.psRanks?.mAtk, 0), 0, 3);

  if (klass === 0) s1 += PS_POWER_BY_RANK[psP];
  if (klass === 1) s1 += PS_POWER_BY_RANK[psM];
  if (boosted && toInt(profile.equip?.gear, -1) === 87) s1 *= 2;
  if (target.defend && toInt(action?.subtype, 0) === 0) s1 = Math.trunc(s1 / 2);
  return s1;
}

export function damageRange(rawPower, defense, hasVariance) {
  const base = rawPower - defense;
  if (base > 0) {
    if (!hasVariance) return [base, base];
    return [base, Math.floor((base * 110) / 100) + 1];
  }
  if (base === 0) return hasVariance ? [0, 1] : [0, 0];
  return [0, 0];
}

function chargedDamageRange(rawPower, defense, hasVariance, charge) {
  const base = rawPower - defense;
  if (base > 0 && charge > 0) {
    const baseDelta = -base;
    const scaledDelta = baseDelta + Math.trunc((baseDelta * charge * 150) / 100);
    const scaled = -scaledDelta;
    if (!hasVariance) return [scaled, scaled];
    return [scaled, Math.floor((scaled * 110) / 100) + 1];
  }
  return damageRange(rawPower, defense, hasVariance);
}

export function applyAffinityRange(range, elements, affinity) {
  const [min, max] = range;
  if (!elements?.length || !affinity || affinity === "neutral") {
    return { kind: "damage", min, max, affinity: "neutral", affinityText: "Neutral" };
  }
  if (affinity === "weak") {
    return { kind: "damage", min: min * 3, max: max * 3, affinity, affinityText: "Weak ×3" };
  }
  if (affinity === "half") {
    return { kind: "damage", min: Math.trunc(min / 2), max: Math.trunc(max / 2), affinity, affinityText: "Halved /2" };
  }
  if (affinity === "null") {
    return { kind: "damage", min: 0, max: 0, affinity, affinityText: "Null ×0" };
  }
  if (affinity === "absorb") {
    return { kind: "absorb", min, max, affinity, affinityText: "Absorb ×−1" };
  }
  return { kind: "damage", min, max, affinity: "neutral", affinityText: "Neutral" };
}

function popcount8(value) {
  let v = value & 0xff;
  let count = 0;
  while (v) {
    count += v & 1;
    v >>= 1;
  }
  return count;
}

function monsterElementClasses(elements, masks) {
  const elem = elementMaskFromNames(elements);
  if (!elem) return null;
  const weak = toInt(masks?.weak, 0) & 0xff;
  const absorb = toInt(masks?.absorb, 0) & ~weak & 0xff;
  const nullify = toInt(masks?.resist, 0) & ~absorb & 0xff;
  const half = toInt(masks?.half, 0) & ~nullify & 0xff;
  const counts = {
    weak: popcount8(elem & weak),
    absorb: popcount8(elem & absorb),
    null: popcount8(elem & nullify),
    half: popcount8(elem & half),
  };
  const total = popcount8(elem);
  const matched = counts.weak + counts.absorb + counts.null + counts.half;
  counts.neutral = total - matched;
  const names = {
    weak: ELEMENTS.filter((e) => (elem & weak & e.bit) !== 0).map((e) => e.name),
    absorb: ELEMENTS.filter((e) => (elem & absorb & e.bit) !== 0).map((e) => e.name),
    null: ELEMENTS.filter((e) => (elem & nullify & e.bit) !== 0).map((e) => e.name),
    half: ELEMENTS.filter((e) => (elem & half & e.bit) !== 0).map((e) => e.name),
    neutral: ELEMENTS.filter((e) => {
      const bit = e.bit;
      return (elem & bit) !== 0 && !(weak & bit) && !(absorb & bit) && !(nullify & bit) && !(half & bit);
    }).map((e) => e.name),
  };
  return { elem, total, counts, matched, names };
}

export function applyTargetAffinity(range, elements, target) {
  const mode = target?.affinity || "neutral";
  if (!elements?.length) {
    return applyAffinityRange(range, elements, "neutral");
  }
  if (mode !== "monster") {
    return applyAffinityRange(range, elements, mode);
  }
  const classes = monsterElementClasses(elements, target.monsterAffinity);
  if (!classes || classes.matched === 0) {
    return applyAffinityRange(range, elements, "neutral");
  }
  const { total, counts } = classes;
  const applyDelta = (damage) => {
    const delta = -damage;
    let acc = 0;
    acc += Math.trunc((delta * counts.weak) / total) * 3;
    acc += Math.trunc((delta * counts.absorb) / total) * -1;
    acc += 0;
    acc += Math.trunc(Math.trunc((delta * counts.half) / total) / 2);
    acc += Math.trunc((delta * counts.neutral) / total);
    return acc;
  };
  const deltaMin = applyDelta(range[0]);
  const deltaMax = applyDelta(range[1]);
  const absorbKind = deltaMin >= 0 && deltaMax >= 0 && (deltaMin > 0 || deltaMax > 0);
  let min;
  let max;
  if (absorbKind) {
    min = Math.min(deltaMin, deltaMax);
    max = Math.max(deltaMin, deltaMax);
  } else {
    const dmgMin = -deltaMin;
    const dmgMax = -deltaMax;
    min = Math.min(dmgMin, dmgMax);
    max = Math.max(dmgMin, dmgMax);
  }
  const active = ["weak", "absorb", "null", "half"].filter((key) => counts[key] > 0);
  const affinity = active.length === 1 ? active[0] : "mixed";
  const segments = [];
  if (counts.weak > 0) segments.push(`weak ×3 (${classes.names.weak.join(", ")})`);
  if (counts.absorb > 0) segments.push(`absorbed (${classes.names.absorb.join(", ")})`);
  if (counts.null > 0) segments.push(`nullified (${classes.names.null.join(", ")})`);
  if (counts.half > 0) segments.push(`halved (${classes.names.half.join(", ")})`);
  if (counts.neutral > 0) segments.push(`neutral (${classes.names.neutral.join(", ")})`);
  return {
    kind: absorbKind ? "absorb" : "damage",
    min,
    max,
    affinity,
    affinityText: segments.join("; "),
  };
}

function lookupArm(data, skillId) {
  if (!data) return null;
  if (data.armsById && typeof data.armsById.get === "function") {
    return data.armsById.get(skillId) || null;
  }
  if (Array.isArray(data.arms)) {
    return data.arms.find((arm) => arm.id === skillId) || null;
  }
  return null;
}

export function elementMaskFromNames(elements) {
  let mask = 0;
  for (const e of ELEMENTS) {
    if (elements?.includes(e.name)) mask |= e.bit;
  }
  return mask;
}

export function decodeElementMask(mask) {
  const value = toInt(mask) & 0xff;
  return ELEMENTS.filter((e) => value & e.bit).map((e) => e.name);
}

export function decodeStatusMask(mask) {
  const value = Number(mask) >>> 0;
  const out = [];
  for (let bit = 0; bit < 32; bit++) {
    if (!(value & (1 << bit))) continue;
    const info = STATUS_BITS[bit] || {
      name: `Status bit ${bit}`,
      category: "status_flag",
      note: "No verified name in lifted battle code.",
    };
    const psRow = PS_RESIST_ROWS.find((r) => r.bit === bit) || null;
    out.push({
      bitIndex: bit,
      mask: `0x${(1 << bit).toString(16).padStart(8, "0")}`,
      ...info,
      psResist: psRow,
      wards: WARD_GEAR[bit] || [],
    });
  }
  return out;
}

export function evaluateHit(skill, character, profile, stats, target, data) {
  const action = skill.action;
  const spec = action?.hit_rate_spec;
  const handler = toInt(spec?.handler ?? action?.hit_formula_id, 0);
  if (!spec) {
    return {
      handler,
      label: action?.hit_rate || "—",
      currentPct: null,
      currentText: "",
    };
  }
  if (spec.kind === "flat") {
    return {
      handler,
      label: action.hit_rate,
      currentPct: toInt(spec.pct, 0),
      currentText: `${spec.pct}%`,
    };
  }
  if (spec.kind === "level_diff") {
    const diff = toInt(stats.level, 1) - toInt(target.level, 1);
    const rows = HIT_LEVEL_TABLES[handler] || spec.rows || [];
    let active = -1;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const minOk = r.min == null || diff >= r.min;
      const maxOk = r.max == null || diff <= r.max;
      if (minOk && maxOk) {
        active = i;
        break;
      }
    }
    const pct = active >= 0 ? rows[active].pct : null;
    return {
      handler,
      spec,
      rows,
      active,
      diff,
      label: action.hit_rate,
      currentPct: pct,
      currentText: pct == null ? "—" : `${pct}%`,
    };
  }
  if (spec.kind === "lck_diff" || (spec.kind === "special" && Array.isArray(spec.table))) {
    const attackerLck = clamp(toInt(stats.final.LCK, 0), 0, 4);
    const targetLck = clamp(toInt(target.lck, 0), 0, 4);
    const index = clamp(targetLck - attackerLck + 4, 0, 8);
    const table = LCK_DIFF_TABLES[handler] || spec.table || [];
    const exceptionIds = spec.exception?.monster_ids || (handler === 21 ? [348, 466] : []);
    const pct = exceptionIds.includes(toInt(target.monsterId))
      ? toInt(spec.exception?.pct, 0)
      : table[index];
    return {
      handler,
      spec,
      table,
      index,
      attackerLck,
      targetLck,
      exceptionIds,
      label: action.hit_rate,
      currentPct: pct,
      currentText: pct == null ? "—" : `${pct}%`,
    };
  }
  if (spec.kind === "lck_self") {
    const attackerLck = clamp(toInt(stats.final.LCK, 0), 0, 4);
    const table = LCK_SELF_TABLES[handler] || spec.table || [];
    const pct = table[attackerLck];
    return {
      handler,
      spec,
      table,
      attackerLck,
      label: action.hit_rate,
      currentPct: pct,
      currentText: pct == null ? "—" : `${pct}%`,
    };
  }
  if (spec.kind === "arm") {
    const arm = lookupArm(data, skill.id);
    const armState = arm ? getArmState(arm, profile) : null;
    const hitPct = armState ? armState.hit : null;
    return {
      handler,
      spec,
      arm,
      armState,
      label: action.hit_rate,
      currentPct: hitPct,
      currentText: armState ? `${armState.hit}%` : "—",
    };
  }
  if (spec.kind === "eva") {
    let pct = null;
    if (spec.mode === "100_minus_target_eva") pct = 100 - clamp(toInt(target.eva, 0), 0, 100);
    if (spec.mode === "attacker_eva") pct = clamp(toInt(stats.final.EVA, 0), 0, 100);
    if (spec.mode === "smash_hit") pct = Math.trunc(((100 - clamp(toInt(target.eva, 0), 0, 100)) * 75) / 100);
    return {
      handler,
      spec,
      label: action.hit_rate,
      currentPct: pct,
      currentText: pct == null ? action.hit_rate || "—" : `${pct}%`,
    };
  }
  return {
    handler,
    spec,
    label: action.hit_rate || "—",
    currentPct: null,
    currentText: action.hit_rate || "—",
  };
}

function fmt(n) {
  return formatNumber(n);
}

function rangeText(range) {
  if (!range) return "—";
  if (range.min === range.max) return fmt(range.min);
  return `${fmt(range.min)}–${fmt(range.max)}`;
}

function makeResultBase(skill, formulaId) {
  return {
    skill,
    formulaId,
    formulaHex: `0x${formulaId.toString(16).padStart(2, "0")}`,
    supported: skill.action?.formula_supported !== false,
    notes: [],
    lines: [],
    primary: { kind: "none" },
    summary: "",
    boostedSummary: "",
  };
}

function setDamagePrimary(result, raw, defense, hasVariance, elements, target, rawDetail, { charge = 0 } = {}) {
  const baseRange = chargedDamageRange(raw, defense, hasVariance, charge);
  const applied = applyTargetAffinity(baseRange, elements, target);
  result.primary = {
    kind: applied.kind,
    min: applied.min,
    max: applied.max,
    rawMin: baseRange[0],
    rawMax: baseRange[1],
    defense,
    raw,
    charge: charge > 0 ? charge : undefined,
    affinity: applied.affinity,
    affinityText: applied.affinityText,
  };
  result.summary = applied.kind === "absorb"
    ? `Absorb: heals ${rangeText(applied)} HP`
    : `Damage: ${rangeText(applied)}`;
  result.lines.push(rawDetail);
  result.lines.push(`Base after defense: ${fmt(raw)} − ${fmt(defense)} = ${fmt(raw - defense)}`);
  if (charge > 0 && raw - defense > 0) {
    const base = raw - defense;
    const baseDelta = -base;
    const scaledDelta = baseDelta + Math.trunc((baseDelta * charge * 150) / 100);
    result.lines.push(`Power Charge stack ${charge}: post-defense damage ${fmt(base)} → ${fmt(-scaledDelta)} (adds 150% × ${charge} of the post-defense delta, truncating toward zero)`);
  }
  if (hasVariance) {
    result.lines.push("Variance (subtype 0): floor(base × (100 + r1) / 100) + r2, r1 0..10, r2 0..1");
  } else {
    result.lines.push(`Variance skipped: action subtype ${result.skill.action.subtype} ≠ 0`);
  }
  if (applied.affinity && applied.affinity !== "neutral") {
    const label = applied.affinityText || {
      weak: "Weak ×3",
      half: "Halved /2",
      null: "Null ×0",
      absorb: "Absorb ×−1",
      mixed: "Mixed",
    }[applied.affinity];
    result.lines.push(`Elemental affinity (post-variance): ${label} → ${applied.kind === "absorb" ? `heal ${rangeText(applied)}` : rangeText(applied)}`);
  } else {
    result.lines.push("Elemental affinity: neutral (no multiplier applied)");
  }
  return applied;
}

const FORMULA_TEXTS = {
  0x00: "No formula effect (slot 0 is a no-op); action status masks still apply",
  0x01: "ATP delta += half_plus(ATP base), half_plus(v) = (v + 1) / 2",
  0x02: "ATP delta += ATP base",
  0x05: "DFP delta += quarter(DFP base), quarter(v) = ((v × 25 / 10) + 9) / 10",
  0x06: "DFP delta += half_plus(DFP base)",
  0x08: "DFP delta −= quarter(DFP base)",
  0x0b: "MGR delta += quarter(MGR base)",
  0x0e: "MGR delta −= quarter(MGR base)",
  0x11: "RES delta += half_plus(RES base); EVA delta += half_plus(EVA base)",
  0x12: "RES delta += RES base; EVA delta += EVA base",
  0x13: "RES delta −= half_plus(RES base); EVA delta −= half_plus(EVA base)",
  0x14: "EVA delta += max(1, half_plus(EVA base))",
  0x16: "EVA delta −= target EVA effective",
  0x17: "DFP delta += quarter(DFP base); MGR delta += quarter(MGR base)",
  0x18: "DFP delta −= quarter(DFP base); MGR delta −= quarter(MGR base)",
  0x19: "RES delta += half_plus(RES base); EVA delta += half_plus(EVA base)",
  0x1a: "RES delta −= half_plus(RES base); EVA delta −= half_plus(EVA base) (byte-identical to 0x13)",
  0x1e: "Damage = DFP_eff − floor(ATP_eff × s1 / 10)",
  0x22: "Damage = DFP_eff − floor(STR_equip × s1 / 10)",
  0x24: "Damage = MGR_eff − floor(SOR_eff × s1 / 10)",
  0x27: "Heal = +floor(SOR_eff × s1 / 10); no random variance",
  0x2a: "Damage = MGR_eff − floor(SOR_eff × HP% multiplier × s1 / 10)",
  0x2c: "Damage = DFP_eff − ((level − 1) × 30 + floor(ARM power × s1 / 10))",
  0x2f: "Damage = DFP_eff − ((level − 1) × 30 + floor(ARM power × s1 × target[+2046] / 10))",
  0x36: "Full Heal: HP delta = max HP − current HP",
  0x37: "Damage = −(party gella % 10000) for a party user; enemy users sum live enemy gella × scale",
  0x39: "Instant KO: HP delta = −current HP (flags 0x84)",
  0x3c: "Instant KO: HP delta = −current HP (flags 0x84); sets battle word bit 0x10",
  0x3f: "Void Effect: clears SOR/RES/ATP/DFP/MGR/EVA deltas and ORs 0x10 into result flags",
  0x40: "Field: adds LCK-based random element bits to target half_elem_2047",
  0x42: "No formula effect (Access slot 0x42 is jr ra; nop)",
  0x43: "No formula effect (Accelerator slot 0x43 is jr ra; nop)",
  0x44: "Anti-Magic: sets battle word bit 0x40 and zeroes all nine stat deltas on every enemy",
  0x49: "Undead target: MGR_eff − floor(SOR_eff × s1 / 10); otherwise instant KO (−current HP)",
  0x4b: "LCK delta += 1",
  0x4d: "ATP/DFP/SOR/MGR/RES/EVA delta += floor(equipped / 10)",
  0x4e: "Drain = max(0, floor(SOR_eff × s1 / 10) − MGR_eff); heals user and damages target",
  0x4f: "Skil Drain: scans the target's skill slots for skills with flag 0x10; rolls rand() % count; learns one",
  0x59: "Move Canceller: cancels the target's action for the rest of the round; no damage",
  0x5a: "Analyze: display task chain only; no state change",
  0x5b: "Pickpocket: hit function 16 (attacker LCK) then rand()%100; steals target record+66 item",
  0x61: "Revive HP = floor(target VIT_eff × s1 / 10); no random variance",
  0x63: "ATP/DFP/MGR/RES/EVA delta += quarter(equipped stat)",
  0x65: "Banisher: damage = MGR_eff − floor(SOR_eff × s1 / 10) (same magic math as 0x24)",
  0x66: "Last Burst: zeroes user FP, sets user HP to 1, damage = MGR_eff − floor(SOR_eff × s1 / 10)",
  0x77: "HP-scaled magic: MGR_eff − floor(floor(SOR_eff × s1 / 10) × cur HP / max HP)",
  0x7f: "Damage = MGR_eff − floor(SOR_eff × s1 / 10); hit also cancels the target's action for the rest of the round",
  0x80: "Story-flag death: flag 0x3D5 set → instant KO; else level-based random damage",
  0x82: "Power Charge: increments user charge byte actor+1998 unless 0xFF; no damage",
  0x83: "Aiming: −floor((floor(ATP_eff × s1 / 10) − DFP_eff) × (100 − target EVA_eff) / 100)",
  0x85: "Dig Out: picks from weighted item list by rand()%total",
  0x87: "Force Charge: target stored FP += s1 (int16 truncation)",
};

export function formulaText(formulaId, action) {
  if (FORMULA_TEXTS[formulaId]) return FORMULA_TEXTS[formulaId];
  if (action?.effect?.summary) return action.effect.summary;
  return action?.effect?.notes || "Unlifted formula";
}

export function createBaseAttackSkill(charge = 0, elements = []) {
  const charged = clamp(toInt(charge, 0), 0, 255) > 0;
  const skillId = charged ? 212 : 232;
  const actionId = charged ? 147 : 0;
  const hitSpec = charged
    ? { kind: "flat", handler: 1, pct: 100, formula: "100%" }
    : { kind: "eva", handler: 5, mode: "100_minus_target_eva", formula: "100 - target EVA" };
  return {
    id: skillId,
    name: charged ? "Series Attack" : "(Normal Attack)",
    skill_flags: "0x0004",
    skill_class: "physical/ARM",
    description: charged ? "Charged basic attack used when the Power Charge stack is above 0." : "",
    action_id: actionId,
    action: {
      id: actionId,
      subtype: 0,
      hit_formula_id: charged ? 1 : 5,
      hit_rate_pct: charged ? 100 : null,
      hit_rate: charged ? "100%" : "100 - target EVA%",
      hit_rate_spec: hitSpec,
      formula_id: "0x1e",
      formula: "physical",
      formula_supported: true,
      effect: {
        slot: "0x1e",
        supported: true,
        kind: "damage",
        summary: "Physical: target DFP effective - attacker ATP effective * s1 / 10.",
        notes: "",
      },
      power_multiplier: 2,
      element_mask: "0x00",
      elements: Array.isArray(elements) ? elements.slice() : [],
      scope_id: 1,
      scope: "single opposing target (side 0; selected by target mode)",
      target_mode_ignored: false,
      status_mask: "0",
      status_chance_pct: null,
      statuses: [],
      summary: charged
        ? "physical damage; 100%; single opposing target (side 0; selected by target mode)"
        : "physical damage; 100 - target EVA%; single opposing target (side 0; selected by target mode)",
    },
  };
}

function supportDetails(formulaId, stats, target, result) {
  const b = stats.base;
  const eq = stats.equipped;
  const add = (text) => result.lines.push(text);
  switch (formulaId) {
    case 0x01:
      add(`half_plus(ATP base ${fmt(b.ATP)}) = ${fmt(halfPlus(b.ATP))} → ATP delta +${fmt(halfPlus(b.ATP))}`);
      break;
    case 0x02:
      add(`ATP base ${fmt(b.ATP)} → ATP delta +${fmt(b.ATP)}`);
      break;
    case 0x05:
      add(`quarter(DFP base ${fmt(b.DFP)}) = ${fmt(quarter(b.DFP))} → DFP delta +${fmt(quarter(b.DFP))}`);
      break;
    case 0x06:
      add(`half_plus(DFP base ${fmt(b.DFP)}) = ${fmt(halfPlus(b.DFP))} → DFP delta +${fmt(halfPlus(b.DFP))}`);
      break;
    case 0x08:
      add(`quarter(target DFP base ${fmt(target.dfp)}) = ${fmt(quarter(target.dfp))} → target DFP delta −${fmt(quarter(target.dfp))}`);
      break;
    case 0x0b:
      add(`quarter(MGR base ${fmt(b.MGR)}) = ${fmt(quarter(b.MGR))} → MGR delta +${fmt(quarter(b.MGR))}`);
      break;
    case 0x0e:
      add(`quarter(target MGR base ${fmt(target.mgr)}) = ${fmt(quarter(target.mgr))} → target MGR delta −${fmt(quarter(target.mgr))}`);
      break;
    case 0x11:
    case 0x19:
      add(`half_plus(RES base ${fmt(b.RES)}) = ${fmt(halfPlus(b.RES))} → RES delta +${fmt(halfPlus(b.RES))}`);
      add(`half_plus(EVA base ${fmt(b.EVA)}) = ${fmt(halfPlus(b.EVA))} → EVA delta +${fmt(halfPlus(b.EVA))}`);
      break;
    case 0x12:
      add(`RES base ${fmt(b.RES)} → RES delta +${fmt(b.RES)}; EVA base ${fmt(b.EVA)} → EVA delta +${fmt(b.EVA)}`);
      break;
    case 0x13:
    case 0x1a:
      add(`half_plus(target RES base ${fmt(target.res)}) = ${fmt(halfPlus(target.res))} → target RES delta −${fmt(halfPlus(target.res))}`);
      add(`half_plus(target EVA base ${fmt(target.eva)}) = ${fmt(halfPlus(target.eva))} → target EVA delta −${fmt(halfPlus(target.eva))}`);
      break;
    case 0x14:
      add(`max(1, half_plus(EVA base ${fmt(b.EVA)})) = ${fmt(Math.max(1, halfPlus(b.EVA)))} → EVA delta +${fmt(Math.max(1, halfPlus(b.EVA)))}`);
      break;
    case 0x16:
      add(`target EVA effective ${fmt(target.eva)} → target EVA delta −${fmt(target.eva)}`);
      break;
    case 0x17:
      add(`quarter(DFP base ${fmt(b.DFP)}) = ${fmt(quarter(b.DFP))} → DFP delta +${fmt(quarter(b.DFP))}`);
      add(`quarter(MGR base ${fmt(b.MGR)}) = ${fmt(quarter(b.MGR))} → MGR delta +${fmt(quarter(b.MGR))}`);
      break;
    case 0x18:
      add(`quarter(target DFP base ${fmt(target.dfp)}) = ${fmt(quarter(target.dfp))} → target DFP delta −${fmt(quarter(target.dfp))}`);
      add(`quarter(target MGR base ${fmt(target.mgr)}) = ${fmt(quarter(target.mgr))} → target MGR delta −${fmt(quarter(target.mgr))}`);
      break;
    case 0x4b:
      add("Target LCK delta += 1 (16-bit wrap)");
      break;
    case 0x4d:
      add(`floor(equipped / 10): ATP +${fmt(Math.trunc(eq.ATP / 10))}, DFP +${fmt(Math.trunc(eq.DFP / 10))}, SOR +${fmt(Math.trunc(eq.SOR / 10))}, MGR +${fmt(Math.trunc(eq.MGR / 10))}, RES +${fmt(Math.trunc(eq.RES / 10))}, EVA +${fmt(Math.trunc(eq.EVA / 10))}`);
      break;
    case 0x63:
      add(`quarter(equipped): ATP +${fmt(quarter(eq.ATP))}, DFP +${fmt(quarter(eq.DFP))}, MGR +${fmt(quarter(eq.MGR))}, RES +${fmt(quarter(eq.RES))}, EVA +${fmt(quarter(eq.EVA))}`);
      break;
    case 0x40: {
      const lck = clamp(toInt(stats.final.LCK, 0), 0, 4);
      const baseCounts = [1, 1, 1, 2, 3];
      const randMax = [0, 1, 2, 1, 0];
      add(`LCK ${lck}: count = ${baseCounts[lck]} + rand() % ${randMax[lck] + 1} → ${baseCounts[lck]}${randMax[lck] ? `..${baseCounts[lck] + randMax[lck]}` : ""} random element bits (clamped to 8 − popcount(current half mask))`);
      break;
    }
    case 0x87:
      add(`s1 = ${fmt(result.s1)} → target stored FP += ${fmt(result.s1)}`);
      break;
    default:
      break;
  }
}

export function computeSkill(skill, character, profile, stats, target, data, { force = false, charge = 0 } = {}) {
  const action = skill.action;
  if (!action) {
    return {
      ...makeResultBase(skill, -1),
      formulaText: skill.note || "No action row.",
      summary: skill.note || "No action row.",
    };
  }
  const formulaId = Number.parseInt(action.formula_id, 16);
  const result = makeResultBase(skill, formulaId);
  result.formulaText = formulaText(formulaId, action);
  result.hasVariance = toInt(action.subtype, 0) === 0;
  result.s1 = computeS1(skill, profile, target);
  result.s1Boosted = computeS1(skill, profile, target, { boosted: true });
  const elements = Array.isArray(action.elements) ? action.elements : [];
  const hasGearBoost = toInt(profile.equip?.gear, -1) === 87;
  const chargeCount = clamp(toInt(charge, 0), 0, 255);
  const crestSActive = Boolean(profile?.crestS) && skill?.skill_class === "Crest Sorcery";
  const crestSRaw = (value) => (crestSActive ? Math.trunc((value * 150) / 100) : value);

  if (result.s1 > 0) {
    const flags = parseFlags(skill);
    const klass = flags & 3;
    const psRank = klass === 0 ? clamp(toInt(profile.psRanks?.pAtk, 0), 0, 3) : klass === 1 ? clamp(toInt(profile.psRanks?.mAtk, 0), 0, 3) : 0;
    const psLabel = klass === 0 ? "Up P Attack" : klass === 1 ? "Up M Attack" : "";
    const psPart = psRank > 0 ? ` + ${psLabel} rank ${psRank} (${PS_POWER_BY_RANK[psRank]})` : "";
    const defendPart = target.defend && toInt(action.subtype, 0) === 0 ? " → target Defend halves s1" : "";
    result.lines.push(`s1 = action power ${action.power_multiplier} × 10${psPart}${defendPart} = ${fmt(result.s1)}`);
    if (hasGearBoost && result.s1Boosted !== result.s1) {
      result.lines.push(`Power Boost gear (item 87): 25% proc doubles s1 → ${fmt(result.s1Boosted)}`);
    }
  }

  if (result.supported === false) {
    result.primary = { kind: "unlifted", slot: action.effect?.slot || action.formula_id };
    result.summary = action.effect?.summary || "Formula slot is not lifted";
    result.lines.push(action.effect?.notes || "Unread formula slot; behavior is not inferred.");
    return result;
  }

  const b = stats.base;
  const f = stats.final;
  const sub = toInt(action.subtype, 0);

  switch (formulaId) {
    case 0x1e: {
      const raw = Math.trunc(f.ATP * result.s1 / 10);
      const detail = `Raw = floor(ATP ${fmt(f.ATP)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.dfp), sub === 0, elements, target, detail, { charge: chargeCount });
      if (chargeCount > 0) {
        result.notes.push(`Power Charge stack ${chargeCount}: physical formula 0x1E adds 150% of the post-defense delta per stack, truncating toward zero.`);
      }
      if (hasGearBoost) {
        const br = Math.trunc(f.ATP * result.s1Boosted / 10);
        const brRange = applyTargetAffinity(chargedDamageRange(br, toInt(target.dfp), sub === 0, chargeCount), elements, target);
        result.boostedSummary = `${brRange.kind === "absorb" ? "Absorb heals" : "Damage"} (Power Boost proc): ${rangeText(brRange)}`;
      }
      break;
    }
    case 0x24:
    case 0x65: {
      const baseRaw = Math.trunc(f.SOR * result.s1 / 10);
      const raw = crestSRaw(baseRaw);
      const detail = crestSActive
        ? `Raw = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(baseRaw)}; Crest S ×1.5 → ${fmt(raw)}`
        : `Raw = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.mgr), sub === 0, elements, target, detail);
      if (crestSActive) {
        result.notes.push("Crest S (item 22): ×1.5 to Crest Sorcery magic damage raw power (item description; exact placement is not lifted in battle code).");
      }
      if (formulaId === 0x65) {
        result.notes.push("Formula 0x65 Banisher uses the same magic damage math as formula 0x24.");
      }
      if (hasGearBoost) {
        const br = crestSRaw(Math.trunc(f.SOR * result.s1Boosted / 10));
        const brRange = applyTargetAffinity(damageRange(br, toInt(target.mgr), sub === 0), elements, target);
        result.boostedSummary = `${brRange.kind === "absorb" ? "Absorb heals" : "Damage"} (Power Boost proc): ${rangeText(brRange)}`;
      }
      break;
    }
    case 0x22: {
      const raw = Math.trunc(f.STR * result.s1 / 10);
      const detail = `Raw = floor(STR_equip ${fmt(f.STR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.dfp), sub === 0, elements, target, detail);
      result.notes.push("Formula 0x22 uses equipped STR, not ATP. Kanon's weapon ATP bonus does not enter this formula.");
      if (hasGearBoost) {
        const br = Math.trunc(f.STR * result.s1Boosted / 10);
        const brRange = applyTargetAffinity(damageRange(br, toInt(target.dfp), sub === 0), elements, target);
        result.boostedSummary = `${brRange.kind === "absorb" ? "Absorb heals" : "Damage"} (Power Boost proc): ${rangeText(brRange)}`;
      }
      break;
    }
    case 0x27: {
      const heal = Math.trunc(f.SOR * result.s1 / 10);
      result.primary = { kind: "heal", amount: heal };
      result.summary = `Heal: +${fmt(heal)} HP`;
      result.lines.push(`Heal = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = +${fmt(heal)} HP`);
      result.lines.push("Heals skip random variance.");
      break;
    }
    case 0x2c: {
      const arm = lookupArm(data, skill.id);
      const armState = arm ? getArmState(arm, profile) : null;
      const armPower = armState ? armState.power : 0;
      const levelTerm = (clamp(toInt(stats.level, 1), 1, 99) - 1) * 30;
      const armPart = Math.trunc(armPower * result.s1 / 10);
      const raw = levelTerm + armPart;
      const detail = `Level term = (${stats.level} − 1) × 30 = ${fmt(levelTerm)}; ARM power ${fmt(armPower)} (Lv ${armState?.powerLevel ?? 1}) × s1 ${fmt(result.s1)} / 10 = ${fmt(armPart)}; total = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.dfp), sub === 0, elements, target, detail);
      result.notes.push("ARM damage uses the persistent ARM power level (upgrade table), not ATP/STR or weapon ATP.");
      if (skill.id === 3) {
        result.notes.push("DeadOrAlive (skill 3): also rolls hit function 8; on success against target id_112 bits (id_112 & 0x1800 == 0x0800) it becomes an instant KO (−cur HP, flags 0x84).");
      }
      if (hasGearBoost) {
        const bArm = Math.trunc(armPower * result.s1Boosted / 10);
        const br = levelTerm + bArm;
        const brRange = applyTargetAffinity(damageRange(br, toInt(target.dfp), sub === 0), elements, target);
        result.boostedSummary = `${brRange.kind === "absorb" ? "Absorb heals" : "Damage"} (Power Boost proc): ${rangeText(brRange)}`;
      }
      break;
    }
    case 0x2f: {
      const arm = lookupArm(data, skill.id);
      const armState = arm ? getArmState(arm, profile) : null;
      const armPower = armState ? armState.power : 0;
      const byte2046 = clamp(toInt(target.byte2046, 0), 0, 255);
      const levelTerm = (clamp(toInt(stats.level, 1), 1, 99) - 1) * 30;
      const product = Math.trunc((armPower * result.s1 * byte2046) / 10);
      const raw = levelTerm + product;
      const detail = `Level term = (${stats.level} − 1) × 30 = ${fmt(levelTerm)}; ARM power ${fmt(armPower)} (Lv ${armState?.powerLevel ?? 1}) × s1 ${fmt(result.s1)} × target[+2046] ${byte2046} / 10 = ${fmt(product)}; total = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.dfp), sub === 0, elements, target, detail);
      result.notes.push("AM Cluster multiplies ARM power by target actor byte +2046. Its writer is unread; the battle simulator models it as default 0 (level term only). Adjust the target +2046 field to test other values.");
      if (hasGearBoost) {
        const bProduct = Math.trunc((armPower * result.s1Boosted * byte2046) / 10);
        const br = levelTerm + bProduct;
        const brRange = applyTargetAffinity(damageRange(br, toInt(target.dfp), sub === 0), elements, target);
        result.boostedSummary = `${brRange.kind === "absorb" ? "Absorb heals" : "Damage"} (Power Boost proc): ${rangeText(brRange)}`;
      }
      break;
    }
    case 0x2a: {
      const brackets = [
        { label: "<10% HP", mult: 5, cond: "ratio < 10" },
        { label: "10–50% HP", mult: 2, cond: "10 <= ratio < 51" },
        { label: "51–99% HP", mult: 1, cond: "51 <= ratio < 100" },
        { label: "100% HP", mult: 3, cond: "ratio >= 100" },
      ];
      const items = brackets.map((bracket) => {
        const raw = Math.trunc((f.SOR * bracket.mult * result.s1) / 10);
        const range = applyTargetAffinity(damageRange(raw, toInt(target.mgr), false), elements, target);
        return {
          label: bracket.label,
          mult: bracket.mult,
          raw,
          kind: range.kind,
          min: range.min,
          max: range.max,
        };
      });
      result.primary = { kind: "multi", items };
      result.summary = items.map((it) =>
        `${it.label}: ${it.kind === "absorb" ? `+${rangeText(it)}` : rangeText(it)}`
      ).join(" · ");
      result.lines.push(`HP ratio = floor(cur HP × 100 / max HP); multipliers: <10%→5, 10..50%→2, 51..99%→1, ≥100%→3`);
      for (const it of items) {
        result.lines.push(`${it.label} (×${it.mult}): raw = floor(${fmt(f.SOR)} × ${it.mult} × ${fmt(result.s1)} / 10) = ${fmt(it.raw)}; minus MGR ${fmt(target.mgr)} → ${it.kind === "absorb" ? "heal " : ""}${rangeText(it)}`);
      }
      result.lines.push(`Variance skipped: action subtype ${sub} ≠ 0`);
      break;
    }
    case 0x4e: {
      const raw = Math.trunc(f.SOR * result.s1 / 10);
      const amount = Math.max(0, raw - toInt(target.mgr));
      result.primary = { kind: "drain", amount, raw, defense: toInt(target.mgr) };
      result.summary = `Drain: ${fmt(amount)} HP (also heals user)`;
      result.lines.push(`Amount = max(0, floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) − MGR ${fmt(target.mgr)}) = max(0, ${fmt(raw)} − ${fmt(target.mgr)}) = ${fmt(amount)}`);
      result.lines.push(`Variance skipped: action subtype ${sub} ≠ 0`);
      result.notes.push("Normally heals user and damages target, capped by target cur HP and user missing HP. Target record byte 9 bit 0x04 swaps sides (heal flags 0x43, damage flags 0x25).");
      break;
    }
    case 0x7f: {
      const raw = Math.trunc(f.SOR * result.s1 / 10);
      const detail = `Raw = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.mgr), sub === 0, elements, target, detail);
      result.notes.push("On hit, Canceller also cancels the target's action for the rest of the round, even if damage is 0.");
      break;
    }
    case 0x49: {
      const raw = Math.trunc(f.SOR * result.s1 / 10);
      const undeadRange = applyTargetAffinity(
        damageRange(raw, toInt(target.mgr), sub === 0),
        elements,
        target
      );
      result.primary = {
        kind: "conditional",
        items: [
          { label: "vs undead (record byte 9 bit 0x10 set)", kind: undeadRange.kind, min: undeadRange.min, max: undeadRange.max },
          { label: "otherwise", kind: "instant_ko" },
        ],
      };
      result.summary = `vs undead: ${rangeText(undeadRange)} · otherwise: instant KO`;
      result.lines.push(`Undead branch raw = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}; base = ${fmt(raw)} − MGR ${fmt(target.mgr)} = ${fmt(raw - target.mgr)}`);
      result.lines.push(sub === 0
        ? "Undead branch variance: 1.00×–1.10×+1 (subtype 0)."
        : `Undead branch variance skipped: action subtype ${sub} ≠ 0.`);
      result.lines.push("Non-undead branch: HP delta = −current HP (flags 0x84).");
      break;
    }
    case 0x37: {
      const gella = Math.max(0, toInt(target.gella, 0));
      const value = ((gella % 10000) + 10000) % 10000;
      result.primary = { kind: "damage", min: value, max: value, raw: value, defense: 0 };
      result.summary = `Damage: ${fmt(value)} (party gella ${fmt(gella)} % 10000)`;
      result.lines.push(`Party user: value = party gella ${fmt(gella)}; HP delta = −(value % 10000) = −${fmt(value)}`);
      result.lines.push(`Variance skipped: action subtype ${sub} ≠ 0`);
      result.notes.push("Party use spends party gella; enemy use sums live enemy-group gella.");
      break;
    }
    case 0x39:
    case 0x3c:
    case 0x28: {
      result.primary = { kind: "instant_ko" };
      result.summary = "Instant KO (−current HP) if hit";
      result.lines.push("HP delta = −current HP (flags 0x84).");
      if (formulaId === 0x3c) result.lines.push("Also sets the Demonangle battle flag.");
      if (formulaId === 0x28) result.lines.push("Stores the Sacrifice multiplier used by the blast: target id 3 → 4, id 4 → 1, default 2.");
      break;
    }
    case 0x61: {
      const vit = Math.max(0, toInt(target.vit, 0));
      const amount = Math.trunc((vit * result.s1) / 10);
      result.primary = { kind: "heal", amount };
      result.summary = `Revive: +${fmt(amount)} HP`;
      result.lines.push(`Revive HP = floor(target VIT_eff ${fmt(vit)} × s1 ${fmt(result.s1)} / 10) = +${fmt(amount)} HP`);
      result.lines.push("Heals skip random variance.");
      result.notes.push("Uses the target's VIT effective, not the caster's SOR.");
      break;
    }
    case 0x66: {
      const raw = Math.trunc(f.SOR * result.s1 / 10);
      const detail = `Raw = floor(SOR ${fmt(f.SOR)} × s1 ${fmt(result.s1)} / 10) = ${fmt(raw)}`;
      setDamagePrimary(result, raw, toInt(target.mgr), sub === 0, elements, target, detail);
      result.lines.push("Last Burst also zeroes the user's FP and sets the user's HP to 1 (unless already 1).");
      result.notes.push("Last Burst sets battle flag 68; Knight Blazer reverts to Ashley's normal form.");
      break;
    }
    case 0x36: {
      result.primary = { kind: "full_heal" };
      result.summary = "Full heal (to max HP)";
      result.lines.push("Target HP delta = max HP − current HP; no variance.");
      break;
    }
    case 0x00:
    case 0x01:
    case 0x02:
    case 0x05:
    case 0x06:
    case 0x08:
    case 0x0b:
    case 0x0e:
    case 0x11:
    case 0x12:
    case 0x13:
    case 0x14:
    case 0x16:
    case 0x17:
    case 0x18:
    case 0x19:
    case 0x1a:
    case 0x3f:
    case 0x40:
    case 0x42:
    case 0x43:
    case 0x44:
    case 0x4b:
    case 0x4d:
    case 0x4f:
    case 0x59:
    case 0x5a:
    case 0x5b:
    case 0x63:
    case 0x77:
    case 0x80:
    case 0x82:
    case 0x83:
    case 0x85:
    case 0x87: {
      result.primary = { kind: "effect" };
      result.summary = action.effect?.summary || action.summary || "Support / status effect";
      supportDetails(formulaId, stats, target, result);
      if (action.effect?.notes) result.lines.push(action.effect.notes);
      if (formulaId === 0x00) {
        result.notes.push("Formula slot 0 is a no-op; status masks, cure/effect actions and descriptions still apply.");
      }
      break;
    }
    default: {
      result.primary = { kind: "effect" };
      result.summary = action.effect?.summary || action.summary || "Support / status effect";
      if (action.effect?.notes) result.lines.push(action.effect.notes);
      break;
    }
  }
  return result;
}


