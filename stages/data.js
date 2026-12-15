// Stage model builder for the Stages page. Groups the per-room stage entries of
// the manifest by their retail area name and attaches each room's chests,
// connections, and random-encounter pools. Pure functions: no DOM, no three.js.

export const ITEM_KIND_LABELS = {
  chest: "Chest",
  crate: "Crate",
  crest_chest: "Crest Chest",
  duplicator_chest: "Duplicator Chest",
  special_arm_chest: "ARM Chest",
};

export const ITEM_KIND_COLORS = {
  chest: 0xffc636,
  crate: 0xff8a3d,
  crest_chest: 0x55d6ff,
  duplicator_chest: 0x7dff8a,
  special_arm_chest: 0xff5e8a,
};

export function itemColorCss(item) {
  const c = ITEM_KIND_COLORS[item.container_kind] ?? ITEM_KIND_COLORS.chest;
  return `#${c.toString(16).padStart(6, "0")}`;
}

export function itemDisplayName(item) {
  if (item.arm_name) return item.arm_name;
  if (item.item_name) return item.item_name;
  if (item.item_id != null) return `Item #${item.item_id}`;
  return "Reward";
}

export function roomShortName(room) {
  return `#${String(room.toc).padStart(4, "0")}`;
}

export function formatChance(value) {
  const digits = value < 1 ? 2 : 1;
  return `${Number(value.toFixed(digits))}%`;
}

// "Gagison x1 + Kobold x1" -> [{ name: "Gagison", count: 1 }, ...]
export function parseFormation(text) {
  const out = [];
  for (const part of String(text || "").split(" + ")) {
    const m = /^(.*?)\s+x(\d+)$/.exec(part.trim());
    if (m) out.push({ name: m[1], count: Number(m[2]) });
    else if (part.trim() && part.trim() !== "no encounter") {
      out.push({ name: part.trim(), count: 1 });
    }
  }
  return out;
}

// A fight picks a slot by weight, then one of its 11 ids uniformly
// (projects/wa2/docs/10_encounters.md). Group 0 spawns nothing.
function buildFormations(rec, groups) {
  const slots = rec.slots || [];
  const totalWeight = slots.reduce((sum, s) => sum + (s.weight || 0), 0);
  if (!totalWeight) return [];
  const totals = new Map();
  for (const slot of slots) {
    const counts = new Map();
    for (const id of slot.ids || []) counts.set(id, (counts.get(id) || 0) + 1);
    for (const [id, count] of counts) {
      const share = (slot.weight / totalWeight) * (count / 11) * 100;
      totals.set(id, (totals.get(id) || 0) + share);
    }
  }
  return [...totals.entries()]
    .map(([group, share]) => {
      const info = groups[String(group)] || {};
      const formation =
        group === 0 ? "no encounter" : info.formation || `Group ${group}`;
      return {
        group,
        share,
        formation,
        level: info.level || 0,
        monsters: group === 0 ? [] : parseFormation(formation),
      };
    })
    .sort((a, b) => b.share - a.share || a.group - b.group);
}

function collectTables(meta, tocs, encData) {
  const groups = encData?.groups || {};
  const raw = [];
  const rc = meta.room_connections || {};
  if (rc.encounter_tables && rc.encounter_tables.length) {
    raw.push(...rc.encounter_tables);
  } else {
    for (const toc of tocs) {
      for (const rec of encData?.stages?.[String(toc)]?.records || []) {
        raw.push({ stage_toc: toc, ...rec });
      }
    }
  }
  const tables = [];
  const seen = new Set();
  for (const rec of raw) {
    const sig = JSON.stringify([rec.gate, rec.meter, rec.slots]);
    if (seen.has(sig)) continue;
    seen.add(sig);
    const formations = buildFormations(rec, groups);
    if (!formations.length) continue;
    tables.push({
      sig,
      stageToc: rec.stage_toc,
      recordIndex: rec.record_index,
      gate: rec.gate ?? 0,
      chance: rec.chance_percent ?? (rec.meter || 0) * 0.5,
      random: (rec.gate ?? 0) >= 0,
      formations,
    });
  }
  return tables;
}

export function buildRoom(meta, encData) {
  const rc = meta.room_connections || {};
  const tocs = [meta.toc_index, ...(meta.duplicate_tocs || [])];
  const tables = collectTables(meta, tocs, encData);
  const random = tables.filter((t) => t.random);
  const monsters = new Set();
  for (const t of random) {
    for (const f of t.formations) {
      for (const m of f.monsters) monsters.add(m.name);
    }
  }
  return {
    id: meta.id,
    toc: meta.toc_index,
    tocs,
    meta,
    items: rc.items || [],
    conns: rc.outgoing_connections || [],
    returnsToWorldMap: Boolean(rc.connected_stage_tocs?.returns_to_world_map),
    tables,
    randomTables: random,
    hasRandomEncounters: random.length > 0,
    monsters,
    spawn: rc.default_spawn || null,
  };
}

function maxChance(room) {
  return room.randomTables.reduce((m, t) => Math.max(m, t.chance), 0);
}

// Pools: rooms whose random tables are identical share one pool entry, so a
// dungeon reads as "these 9 rooms roll this table" instead of 9 copies.
function buildPools(rooms) {
  const pools = new Map();
  for (const room of rooms) {
    for (const t of room.randomTables) {
      const key = JSON.stringify(t.formations.map((f) => [f.group, f.share.toFixed(2)]));
      let pool = pools.get(key);
      if (!pool) {
        pool = { key, formations: t.formations, rooms: [], chances: new Set() };
        pools.set(key, pool);
      }
      if (!pool.rooms.includes(room.id)) pool.rooms.push(room.id);
      pool.chances.add(t.chance);
    }
  }
  return [...pools.values()]
    .map((p, i) => ({
      ...p,
      index: i,
      chances: [...p.chances].sort((a, b) => a - b),
      level: p.formations.reduce((m, f) => Math.max(m, f.level), 0),
    }))
    .sort((a, b) => a.level - b.level || b.rooms.length - a.rooms.length)
    .map((p, i) => ({ ...p, index: i }));
}

function buildMonsterSummary(rooms, monsterIndex) {
  const map = new Map();
  for (const room of rooms) {
    for (const t of room.randomTables) {
      for (const f of t.formations) {
        for (const m of f.monsters) {
          let row = map.get(m.name);
          if (!row) {
            row = {
              name: m.name,
              albumId: monsterIndex[m.name] ?? null,
              rooms: new Set(),
              bestShare: 0,
              minLevel: Infinity,
              maxLevel: 0,
              maxCount: 0,
            };
            map.set(m.name, row);
          }
          row.rooms.add(room.id);
          row.bestShare = Math.max(row.bestShare, f.share);
          row.maxCount = Math.max(row.maxCount, m.count);
          if (f.level) {
            row.minLevel = Math.min(row.minLevel, f.level);
            row.maxLevel = Math.max(row.maxLevel, f.level);
          }
        }
      }
    }
  }
  return [...map.values()]
    .map((r) => ({
      ...r,
      rooms: [...r.rooms],
      minLevel: Number.isFinite(r.minLevel) ? r.minLevel : 0,
    }))
    .sort((a, b) => b.rooms.length - a.rooms.length || a.name.localeCompare(b.name));
}

export function buildStage(name, metas, encData, monsterIndex) {
  const rooms = metas
    .map((m) => buildRoom(m, encData))
    .sort((a, b) => a.toc - b.toc);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const items = [];
  for (const room of rooms) {
    room.items.forEach((item, index) => items.push({ room: room.id, index, item }));
  }
  return {
    name,
    rooms,
    byId,
    items,
    monsters: buildMonsterSummary(rooms, monsterIndex),
    pools: buildPools(rooms),
    roomsWithEncounters: rooms.filter((r) => r.hasRandomEncounters).length,
    searchText: [
      name,
      ...items.map((i) => itemDisplayName(i.item)),
      ...rooms.flatMap((r) => [...r.monsters]),
    ]
      .join("\n")
      .toLowerCase(),
  };
}

// Stage entries of the manifest grouped by retail area name. Rooms without an
// area name (cutscene/event-only rooms) are not part of any explorable stage.
export function groupManifestStages(manifest) {
  const groups = new Map();
  for (const m of manifest.models || []) {
    if (m.category !== "stage") continue;
    const area = m.area_name || m.room_connections?.area_name || "";
    if (!area) continue;
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push(m);
  }
  return groups;
}

export function roomMaxChance(room) {
  return maxChance(room);
}
