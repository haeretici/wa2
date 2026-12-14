// Browser-side Wild Arms 2 world-map extractor (both Filgaia variants).
// Shared by map and models so the bin upload fallback produces the
// same two world-map GLBs in either app.

import {
  STGMAP_TOC_OFFSET_IN_EXE,
  STGMAP_TOC_COUNT,
  STGMAP_UNIT_SIZE,
  STAGE_RAM_BASE,
  STGEVT_IMAGE0_BASE,
  STGEVT_OBJECT_TABLE_OFF,
  STGEVT_LINK,
  STGEVT_IMAGE_SIZE,
  OUTMAP_BLOCK_STRIDE,
  OUTMAP_BLOCK_UNITS,
  OUTMAP_WORLD_SPAN,
  POLY_SIZES,
  u16,
  i16,
  u32,
  openDisc,
  listIsoFiles,
  readIsoFile,
  readIsoFileRange,
  getStagePointers,
  loadStageVram,
  getBucket,
  addTriangle,
  untexturedKey,
  parseTilegridChunk,
  buildGlb,
} from "./wa2_core.js";

const PROP_YAW_CSV = "projects/wa2/docs/data/worldmap_prop_yaw.csv";
const FIELD_ITEM_MARKER_RADIUS = 7.0;
const FIELD_ITEM_MARKER_HEIGHT = 28.0;
const FIELD_ITEM_MARKER_LIFT = 8.0;
const FIELD_ITEM_MARKER_COLOR = [255, 198, 54];

// Manual Slot 17 prop yaw overrides from worldmap_prop_yaw.csv. They are
// viewer corrections, not values stored in the retail stage bytes.
const PROP_YAW = new Map([
  [97, { modelIndex: 3, yawDeg: 90 }],
  [103, { modelIndex: 14, yawDeg: 180 }],
]);

function image0ObjectTable(evt) {
  const pointer = u32(evt, STGEVT_IMAGE0_BASE + STGEVT_OBJECT_TABLE_OFF);
  return STGEVT_IMAGE0_BASE + (pointer - STGEVT_LINK);
}

function zoneRecords(stg, stageOff, ptrs) {
  const start = stageOff + (ptrs[3] - STAGE_RAM_BASE);
  const end = stageOff + (ptrs[4] - STAGE_RAM_BASE);
  if (!(stageOff <= start && start <= end && end <= stg.length)) {
    throw new Error("Invalid Slot 3 zone list.");
  }
  const zones = [];
  let pos = start;
  while (pos + 8 <= end) {
    const x = i16(stg, pos);
    const y = i16(stg, pos + 2);
    const z = i16(stg, pos + 4);
    const obj = stg[pos + 6];
    const flag = stg[pos + 7];
    if (flag === 0x80 || flag === 0xff) break;
    zones.push([x, y, z, obj, flag]);
    pos += 8;
  }
  return zones;
}

function propParts(stg, base) {
  if (base + 16 > stg.length) return [];
  const nparts = u32(stg, base);
  const parts = [];
  if (nparts === 1) {
    const voff = u32(stg, base + 4);
    const nverts = u32(stg, base + 8);
    const poff = u32(stg, base + 12);
    if (base + poff + 4 > stg.length) return [];
    parts.push({
      polyStart: base + poff + 4,
      pcnt: u32(stg, base + poff),
      vertStart: base + voff + 4,
      nverts,
    });
  } else if (nparts > 1 && nparts <= 256 && base + 4 + nparts * 16 <= stg.length) {
    for (let i = 0; i < nparts; i++) {
      const off = base + 4 + i * 16;
      parts.push({
        vertStart: base + 4 + u32(stg, off),
        nverts: u32(stg, off + 4),
        polyStart: base + 4 + u32(stg, off + 8),
        pcnt: u32(stg, off + 12),
      });
    }
  }
  return parts;
}

function writeI16(bytes, off, value) {
  const v = value & 0xffff;
  bytes[off] = v & 0xff;
  bytes[off + 1] = (v >> 8) & 0xff;
}

function rotateVerticesY(raw, start, count, yawDeg) {
  const theta = (yawDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  for (let i = 0; i < count; i++) {
    const off = start + i * 8;
    const x = i16(raw, off);
    const y = i16(raw, off + 2);
    const z = i16(raw, off + 4);
    const nx = Math.round(x * cosT + z * sinT);
    const nz = Math.round(-x * sinT + z * cosT);
    writeI16(raw, off, nx);
    writeI16(raw, off + 2, y);
    writeI16(raw, off + 4, nz);
  }
}

function addPropPart(stg, part, xOffset, yOffset, zOffset, buckets, yawDeg) {
  const { polyStart, pcnt, vertStart, nverts } = part;
  if (pcnt < 0 || pcnt > 10000) return false;
  let polyLen = 0;
  let p = polyStart;
  for (let i = 0; i < pcnt; i++) {
    if (p + 12 > stg.length) return false;
    const sz = POLY_SIZES[stg[p + 11] & 0xfd];
    if (!sz) return false;
    polyLen += sz;
    p += sz;
  }
  if (p > stg.length || vertStart + nverts * 8 > stg.length) return false;

  const raw = new Uint8Array(0x14 + polyLen + nverts * 8);
  raw[0] = 1;
  raw[1] = 1;
  const view = new DataView(raw.buffer);
  view.setUint32(8, 4 + polyLen, true);
  view.setUint32(12, nverts, true);
  view.setUint32(16, (pcnt << 20) | 4, true);
  raw.set(stg.subarray(polyStart, p), 0x14);
  raw.set(stg.subarray(vertStart, vertStart + nverts * 8), 0x14 + polyLen);
  if (yawDeg) rotateVerticesY(raw, 0x14 + polyLen, nverts, yawDeg);
  parseTilegridChunk(raw, xOffset, zOffset, buckets, yOffset);
  return true;
}

function addWorldmapProps(stg, ptrs, nptrs, evt, buckets, disc) {
  if (nptrs <= 18) return 0;
  const s17 = ptrs[17] - STAGE_RAM_BASE;
  const s18 = ptrs[18] - STAGE_RAM_BASE;
  if (!(0 <= s17 && s17 < s18 && s18 <= stg.length && s17 + 4 <= s18)) {
    return 0;
  }
  const nprops = Math.floor(u32(stg, s17) / 4);
  if (!(nprops > 0 && nprops <= 4096)) return 0;
  const table = image0ObjectTable(evt);
  let placed = 0;

  const zones = zoneRecords(stg, 0, ptrs);
  for (let zoneIndex = 0; zoneIndex < zones.length; zoneIndex++) {
    const [x, y, z, obj] = zones[zoneIndex];
    const recOff = table + obj * 20;
    if (recOff < 0 || recOff + 20 > evt.length) continue;
    if (!(u16(evt, recOff + 18) & 0x8000)) continue;
    const modelIndex = u16(evt, recOff + 4);
    if (modelIndex >= nprops) continue;
    const base = s17 + u32(stg, s17 + modelIndex * 4);
    if (base < s17 || base + 16 > s18) continue;

    const yawEntry = PROP_YAW.get(zoneIndex);
    let yawDeg = 0;
    if (yawEntry) {
      if (yawEntry.modelIndex !== modelIndex) {
        throw new Error(
          `Prop yaw override for zone ${zoneIndex} expects model ${yawEntry.modelIndex}, disc ${disc} draws ${modelIndex}.`
        );
      }
      yawDeg = yawEntry.yawDeg;
    }
    for (const part of propParts(stg, base)) {
      addPropPart(
        stg,
        part,
        x - OUTMAP_WORLD_SPAN / 2,
        y,
        z - OUTMAP_WORLD_SPAN / 2,
        buckets,
        yawDeg
      );
    }
    placed++;
  }
  return placed;
}

function addFieldItemMarkers(buckets, spots) {
  if (!spots.length) return 0;
  const key = untexturedKey(false);
  const bucket = getBucket(buckets, key, "untextured");
  const addTri = (p0, p1, p2) => {
    addTriangle(bucket, [p0, p1, p2], null, [
      FIELD_ITEM_MARKER_COLOR,
      FIELD_ITEM_MARKER_COLOR,
      FIELD_ITEM_MARKER_COLOR,
    ]);
  };
  let placed = 0;
  for (const spot of spots) {
    const cx = spot.x - OUTMAP_WORLD_SPAN / 2;
    const cz = spot.z - OUTMAP_WORLD_SPAN / 2;
    const base = spot.y - FIELD_ITEM_MARKER_LIFT;
    const ringY = base - FIELD_ITEM_MARKER_HEIGHT * 0.35;
    const top = base - FIELD_ITEM_MARKER_HEIGHT;
    const ring = [];
    for (let k = 0; k < 6; k++) {
      ring.push([
        cx + FIELD_ITEM_MARKER_RADIUS * Math.cos((k * Math.PI) / 3),
        ringY,
        cz + FIELD_ITEM_MARKER_RADIUS * Math.sin((k * Math.PI) / 3),
      ]);
    }
    const bottom = [cx, base, cz];
    const tip = [cx, top, cz];
    for (let k = 0; k < 6; k++) {
      const a = ring[k];
      const c = ring[(k + 1) % 6];
      addTri(tip, a, c);
      addTri(bottom, c, a);
    }
    placed++;
  }
  return placed;
}

export async function extractWorldmapModelsFromArchives({
  stage0,
  stage5,
  outmap,
  evt,
  fieldItemSpots = [],
  onProgress = () => {},
  progressRange = [0.12, 0.9],
}) {
  const specs = [
    {
      id: "worldmap_filgaia_1",
      label: "Filgaia World Map (Normal / Disc 1)",
      baseBlock: 0,
      stage: stage0,
      disc: 1,
    },
    {
      id: "worldmap_filgaia_2",
      label: "Filgaia World Map (Changed / Disc 2)",
      baseBlock: 260,
      stage: stage5,
      disc: 2,
    },
  ];
  const outcomes = [];
  const [rangeStart, rangeEnd] = progressRange;
  const span = rangeEnd - rangeStart;

  for (let idx = 0; idx < specs.length; idx++) {
    const spec = specs[idx];
    const base = rangeStart + (span * idx) / specs.length;
    const local = span / specs.length;
    onProgress(`Extracting ${spec.id.replace("worldmap_", "")}…`, base);

    const stage = spec.stage;
    const ptrInfo = getStagePointers(stage, 0);
    if (!ptrInfo) throw new Error(`Stage ${spec.disc === 1 ? 0 : 5} is not a 3D stage.`);
    const { ptrs, nptrs } = ptrInfo;
    const vram = loadStageVram(stage, 0, stage.length, ptrs, nptrs);
    const buckets = new Map();

    for (let i = 0; i < 256; i++) {
      const block = spec.baseBlock + i;
      const bo = block * OUTMAP_BLOCK_STRIDE;
      if (bo + 0x10 > outmap.length) break;
      const col = Math.floor(i / 16);
      const row = i % 16;
      const xOff = col * OUTMAP_BLOCK_UNITS - OUTMAP_WORLD_SPAN / 2;
      const zOff = row * OUTMAP_BLOCK_UNITS - OUTMAP_WORLD_SPAN / 2;
      parseTilegridChunk(
        outmap.subarray(bo, bo + OUTMAP_BLOCK_STRIDE),
        xOff,
        zOff,
        buckets
      );
      if (i % 32 === 31) {
        onProgress(
          `Building ${spec.id.replace("worldmap_", "")} terrain…`,
          base + (i / 256) * local * 0.58
        );
      }
    }

    const spotProps = addWorldmapProps(stage, ptrs, nptrs, evt, buckets, spec.disc);
    const itemMarkers = addFieldItemMarkers(buckets, fieldItemSpots);
    onProgress(
      `Encoding ${spec.id.replace("worldmap_", "")} textures…`,
      base + local * 0.66
    );
    const { glb, stats } = await buildGlb(
      [{ buckets }],
      vram,
      [],
      spec.id,
      0.005
    );
    const id = spec.id;
    const meta = {
      id,
      toc_index: idx,
      category: "worldmap",
      label: spec.label,
      file: `models/${id}.glb`,
      size_bytes: glb.byteLength,
      parts: stats.parts,
      triangles: stats.triangles,
      textures: stats.textures,
      animations: [],
      spot_props: spotProps,
      manual_yaw: Array.from(PROP_YAW.entries()).map(
        ([zoneIndex, entry]) => ({
          zone_index: zoneIndex,
          model_id: entry.modelIndex,
          yaw_deg: entry.yawDeg,
          source: PROP_YAW_CSV,
        })
      ),
      field_item_markers: itemMarkers,
      source_discs: ["wa2-1", "wa2-2"],
      duplicate_tocs: [],
    };
    outcomes.push({
      id,
      label: spec.label,
      bytes: glb,
      stats,
      meta,
    });
    onProgress(
      `Finished ${spec.id.replace("worldmap_", "")}…`,
      base + local * 0.98
    );
  }
  return outcomes;
}

export async function extractWorldmapModels(file, options = {}) {
  const onProgress = options.onProgress || (() => {});
  const fieldItemSpots = options.fieldItemSpots || [];

  onProgress("Opening disc image…", 0.01);
  const disc = await openDisc(file);
  const files = await listIsoFiles(disc);

  const required = [
    "EXE/WILDARM2.EXE",
    "STG/STGMAP.BIN",
    "STG/OUTMAP.BIN",
    "STG/STGEVT.BIN",
  ];
  for (const path of required) {
    if (!files.has(path)) {
      throw new Error(`Disc image is missing ${path}.`);
    }
  }

  onProgress("Reading disc archives…", 0.05);
  const exe = await readIsoFile(disc, files.get("EXE/WILDARM2.EXE"));
  if (exe.length < STGMAP_TOC_OFFSET_IN_EXE + STGMAP_TOC_COUNT * 2) {
    throw new Error("WILDARM2.EXE is too small to hold the STGMAP TOC.");
  }
  const toc = [];
  for (let i = 0; i < STGMAP_TOC_COUNT; i++) {
    toc.push(u16(exe, STGMAP_TOC_OFFSET_IN_EXE + i * 2));
  }
  if (toc[0] !== 0 || toc[toc.length - 1] * STGMAP_UNIT_SIZE > files.get("STG/STGMAP.BIN").size) {
    throw new Error("WILDARM2.EXE carries an invalid STGMAP TOC.");
  }

  const stgRange = (stageIndex) => ({
    offset: toc[stageIndex] * STGMAP_UNIT_SIZE,
    length: (toc[stageIndex + 1] - toc[stageIndex]) * STGMAP_UNIT_SIZE,
  });
  const stageRanges = [stgRange(0), stgRange(5)];
  const [stage0, stage5] = await Promise.all(
    stageRanges.map((range) =>
      readIsoFileRange(disc, files.get("STG/STGMAP.BIN"), range.offset, range.length)
    )
  );
  const [outmap, evt] = await Promise.all([
    readIsoFile(disc, files.get("STG/OUTMAP.BIN")),
    readIsoFileRange(disc, files.get("STG/STGEVT.BIN"), 0, STGEVT_IMAGE_SIZE),
  ]);

  return extractWorldmapModelsFromArchives({
    stage0,
    stage5,
    outmap,
    evt,
    fieldItemSpots,
    onProgress,
  });
}
