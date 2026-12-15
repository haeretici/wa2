// Browser-side Wild Arms 2 model extractor: world maps, STGMAP stages, and
// BATL battle models/animations. Mirrors projects/wa2/bin/models.py and
// battle.py so the same manifest ids and model files can be rebuilt from a
// disc image in IndexedDB or from an upload.

import {
  STGMAP_TOC_OFFSET_IN_EXE,
  STGMAP_TOC_COUNT,
  STGMAP_UNIT_SIZE,
  STAGE_RAM_BASE,
  STGEVT_IMAGE_SIZE,
  VRAM_WIDTH_BYTES,
  VRAM_HEIGHT,
  u16,
  i16,
  u32,
  decompressLzss,
  openDisc,
  listIsoFiles,
  readIsoFile,
  uploadVramRect,
  getStagePointers,
  loadStageVram,
  decodeTexKey,
  parseTilegridChunk,
  texturedKey,
  buildGlb,
} from "./wa2_core.js";
import { extractWorldmapModelsFromArchives } from "./wa2_worldmap.js";
import {
  attachResolvedStageMeta,
  resolveStageConnections,
} from "./wa2_stages.js";

// Bump when browser extraction output changes so cached IndexedDB data can be
// flagged as outdated and rebuilt from the saved disc image.
export const PARSER_VERSION = 3;

const SECTOR_BYTES = 2048;
const BATL_TOC_OFFSET_IN_EXE = 0x164e0;
const BATL_TOC_COUNT = 1319;
const CLUT_VALID_SIZES = [32, 64, 128, 256, 512, 1024];
const LARGE_PACK_SLOTS = [13, 14, 15, 16, 17, 36];
const GROUP_SIZES = [20, 24, 24, 32, 28, 40];
const ST1_WORDS = [0, 4, 4, 8, 4, 8, 8, 10];
const ST10_WORDS = [0, 2, 2, 4, 2, 4, 4, 4];

const CATEGORY_ORDER = { character: 0, large: 1, arena: 2 };

function pad4(value) {
  return String(value).padStart(4, "0");
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function toI16(value) {
  const v = value & 0xffff;
  return v & 0x8000 ? v - 0x10000 : v;
}

function normalize3(x, y, z) {
  const ln = Math.sqrt(x * x + y * y + z * z);
  if (ln < 1e-8 || !Number.isFinite(ln)) return [0.0, 1.0, 0.0];
  return [x / ln, y / ln, z / ln];
}

function faceNormal(p0, p1, p2) {
  const ax = p1[0] - p0[0];
  const ay = p1[1] - p0[1];
  const az = p1[2] - p0[2];
  const bx = p2[0] - p0[0];
  const by = p2[1] - p0[1];
  const bz = p2[2] - p0[2];
  return normalize3(
    ay * bz - az * by,
    az * bx - ax * bz,
    ax * by - ay * bx
  );
}

function makeRectBytes(x, y, w, h) {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setInt16(0, x, true);
  view.setInt16(2, y, true);
  view.setInt16(4, w, true);
  view.setInt16(6, h, true);
  return bytes;
}

function parsePack(batl, sector) {
  const off = sector * SECTOR_BYTES;
  if (off + 4 > batl.length) return null;
  const w0 = u32(batl, off);
  if (!(w0 >= 8 && w0 <= 512 && w0 % 8 === 0)) return null;
  const nslots = w0 / 8;
  if (off + w0 > batl.length) return null;
  const view = new DataView(batl.buffer, batl.byteOffset + off, w0);
  let cur = w0;
  const slots = [];
  for (let s = 0; s < nslots; s++) {
    const o = view.getUint32(s * 8, true);
    const size = view.getUint32(s * 8 + 4, true);
    if (o !== cur || off + o + size > batl.length) return null;
    slots.push({
      offset: off + o,
      size,
      data: batl.subarray(off + o, off + o + size),
    });
    cur += size;
  }
  if (cur <= w0) return null;
  return slots;
}

function loadBatlToc(exe, batl) {
  const end = BATL_TOC_OFFSET_IN_EXE + BATL_TOC_COUNT * 2;
  if (end <= exe.length) {
    const toc = [];
    for (let i = 0; i < BATL_TOC_COUNT; i++) {
      toc.push(u16(exe, BATL_TOC_OFFSET_IN_EXE + i * 2));
    }
    if (
      toc[0] === 0 &&
      toc[1] === 29 &&
      toc[2] === 36 &&
      toc[3] === 41
    ) {
      return toc;
    }
  }

  const toc = [];
  let pos = 0;
  while (pos < batl.length) {
    toc.push(Math.floor(pos / SECTOR_BYTES));
    const slots = parsePack(batl, Math.floor(pos / SECTOR_BYTES));
    if (slots && slots.length) {
      const last = slots[slots.length - 1];
      const endOff =
        (last.offset + last.size + SECTOR_BYTES - 1) & ~(SECTOR_BYTES - 1);
      pos = Math.max(endOff, pos + SECTOR_BYTES);
    } else {
      pos += SECTOR_BYTES;
    }
  }
  toc.push(Math.floor(batl.length / SECTOR_BYTES));
  return toc;
}

function buildSharedVram(batl, toc) {
  const vram = new Uint8Array(VRAM_WIDTH_BYTES * VRAM_HEIGHT);
  const rec0 = toc.length ? parsePack(batl, toc[0]) : null;
  if (rec0 && rec0.length === 32) {
    if (rec0[30].size === 512) {
      uploadVramRect(
        vram,
        makeRectBytes(0, 490, 256, 1),
        rec0[30].data
      );
    }
    if (rec0[24].size > 4) {
      uploadVramRect(
        vram,
        makeRectBytes(960, 0, 64, 256),
        rec0[24].data
      );
    }
  }
  return vram;
}

function readBattleActorName(batl, slots) {
  if (slots.length <= 34 || slots[34].size !== 356) return [null, ""];
  const off = slots[34].offset;
  const monsterId = u16(batl, off + 20);
  const rawName = batl.subarray(off + 272, off + 296);
  let end = rawName.indexOf(0);
  if (end < 0) end = rawName.length;
  let name = "";
  for (let i = 0; i < end; i++) name += String.fromCharCode(rawName[i]);
  return [monsterId, name.trim()];
}

function findLargeMeshSlot(batl, slots) {
  for (let s = 0; s < slots.length; s++) {
    const slot = slots[s];
    if (slot.size <= 1000) continue;
    const n = u32(batl, slot.offset);
    if (
      n >= 1 &&
      n <= 200 &&
      4 + n * 12 < slot.size &&
      u32(batl, slot.offset + 4) === 4 + n * 12
    ) {
      return s;
    }
  }
  return null;
}

function discoverModels(batl, toc) {
  const models = [];
  const nEntries = toc.length - 1;
  for (let idx = 0; idx < nEntries; idx++) {
    const slots = parsePack(batl, toc[idx]);
    if (!slots) continue;
    const ns = slots.length;
    if (ns === 47 && slots[32].size > 16) {
      const cat = idx < 290 ? "arena" : "character";
      const texPairs = [];
      if (idx > 0) {
        const prev = parsePack(batl, toc[idx - 1]);
        if (prev && prev.length === 6) {
          for (const ps of [0, 2, 4]) {
            if (prev[ps].size === 8 && prev[ps + 1].size > 4) {
              texPairs.push({
                rect: prev[ps].data,
                payload: prev[ps + 1].data,
              });
            }
          }
        }
      }
      for (let cs = 35; cs <= 45; cs++) {
        if (
          slots[cs].size === 8 &&
          CLUT_VALID_SIZES.includes(slots[cs + 1].size)
        ) {
          texPairs.push({
            rect: slots[cs].data,
            payload: slots[cs + 1].data,
          });
        }
      }
      const animSlots = [];
      for (let s = 0; s < 32; s++) if (slots[s].size > 4) animSlots.push(s);
      models.push({
        tocIndex: idx,
        category: cat,
        slots,
        meshSlot: 32,
        texPairs,
        animSlots,
      });
    } else if (LARGE_PACK_SLOTS.includes(ns)) {
      const meshSlot = findLargeMeshSlot(batl, slots);
      if (meshSlot === null) continue;
      const texPairs = [];
      for (let s = 0; s < meshSlot; s += 2) {
        if (
          s + 1 < meshSlot &&
          slots[s].size === 8 &&
          slots[s + 1].size > 4
        ) {
          texPairs.push({
            rect: slots[s].data,
            payload: slots[s + 1].data,
          });
        }
      }
      const animSlots = [];
      for (let s = meshSlot + 1; s < ns; s++) {
        if (slots[s].size > 8) animSlots.push(s);
      }
      models.push({
        tocIndex: idx,
        category: "large",
        slots,
        meshSlot,
        texPairs,
        animSlots,
      });
    }
  }
  return models;
}

function parseMesh(mesh) {
  const nparts = u32(mesh, 0);
  const parts = [];

  for (let p = 0; p < nparts; p++) {
    const base = 4 + p * 12;
    const vo = u32(mesh, base);
    const no = u32(mesh, base + 4);
    const po = u32(mesh, base + 8);
    const endPo =
      p + 1 < nparts ? u32(mesh, 4 + (p + 1) * 12) : mesh.length;

    const vEnd = no || po;
    const nvert = Math.max(0, Math.floor((vEnd - vo) / 8));
    const verts = new Array(nvert);
    for (let k = 0; k < nvert; k++) {
      const off = vo + k * 8;
      verts[k] = [
        i16(mesh, off),
        i16(mesh, off + 2),
        i16(mesh, off + 4),
      ];
    }

    const norms = [];
    if (no) {
      const nnorm = Math.max(0, Math.floor((po - no) / 8));
      for (let k = 0; k < nnorm; k++) {
        const off = no + k * 8;
        norms.push(
          normalize3(
            i16(mesh, off) / 4096.0,
            i16(mesh, off + 2) / 4096.0,
            i16(mesh, off + 4) / 4096.0
          )
        );
      }
    }

    const getVert = (vi) =>
      vi >= 0 && vi < verts.length ? verts[vi] : [0.0, 0.0, 0.0];
    const getNorm = (ni) =>
      ni >= 0 && ni < norms.length ? norms[ni] : [0.0, 1.0, 0.0];

    const buckets = new Map();
    const addTri = (texKey, pts, nrms, uvs, cols) => {
      const hasCol = cols !== null;
      const bkey = `${texturedKey(texKey)}|${hasCol ? 1 : 0}`;
      let b = buckets.get(bkey);
      if (!b) {
        b = { texKey, pos: [], nrm: [], uv: [], col: [] };
        buckets.set(bkey, b);
      }
      for (let idx = 0; idx < 3; idx++) {
        b.pos.push(pts[idx][0], pts[idx][1], pts[idx][2]);
        b.nrm.push(nrms[idx][0], nrms[idx][1], nrms[idx][2]);
        b.uv.push(
          (uvs[idx][0] + 0.5) / 256.0,
          (uvs[idx][1] + 0.5) / 256.0
        );
        if (cols !== null) {
          b.col.push(cols[idx][0], cols[idx][1], cols[idx][2]);
        }
      }
    };

    let q = po;
    for (let g = 0; g < GROUP_SIZES.length; g++) {
      const psz = GROUP_SIZES[g];
      if (q + 4 > endPo) break;
      const cnt = u32(mesh, q);
      q += 4;
      for (let k = 0; k < cnt; k++) {
        const off = q + k * psz;
        if (off + psz > endPo) break;
        const u0 = mesh[off];
        const v0 = mesh[off + 1];
        const clut = u16(mesh, off + 2);
        const u1 = mesh[off + 4];
        const v1 = mesh[off + 5];
        const tpage = u16(mesh, off + 6);
        const u2 = mesh[off + 8];
        const v2 = mesh[off + 9];

        if (g === 0) {
          const code = mesh[off + 11];
          const n0 = u16(mesh, off + 12);
          const vi0 = u16(mesh, off + 14);
          const vi1 = u16(mesh, off + 16);
          const vi2 = u16(mesh, off + 18);
          const nrm = getNorm(n0);
          addTri(
            decodeTexKey(clut, tpage, code),
            [getVert(vi0), getVert(vi1), getVert(vi2)],
            [nrm, nrm, nrm],
            [[u0, v0], [u1, v1], [u2, v2]],
            null
          );
        } else if (g === 1) {
          const code = mesh[off + 11];
          const n0 = u16(mesh, off + 12);
          const vi0 = u16(mesh, off + 14);
          const n1 = u16(mesh, off + 16);
          const vi1 = u16(mesh, off + 18);
          const n2 = u16(mesh, off + 20);
          const vi2 = u16(mesh, off + 22);
          addTri(
            decodeTexKey(clut, tpage, code),
            [getVert(vi0), getVert(vi1), getVert(vi2)],
            [getNorm(n0), getNorm(n1), getNorm(n2)],
            [[u0, v0], [u1, v1], [u2, v2]],
            null
          );
        } else if (g === 2) {
          const r = mesh[off + 12];
          const gr = mesh[off + 13];
          const bl = mesh[off + 14];
          const code = mesh[off + 15];
          const vi0 = u16(mesh, off + 16);
          const vi1 = u16(mesh, off + 18);
          const vi2 = u16(mesh, off + 20);
          const p0 = getVert(vi0);
          const p1 = getVert(vi1);
          const p2 = getVert(vi2);
          const fn = faceNormal(p0, p1, p2);
          const c = [Math.min(r * 2, 255), Math.min(gr * 2, 255), Math.min(bl * 2, 255)];
          addTri(
            decodeTexKey(clut, tpage, code),
            [p0, p1, p2],
            [fn, fn, fn],
            [[u0, v0], [u1, v1], [u2, v2]],
            [c, c, c]
          );
        } else if (g === 3) {
          const r0 = mesh[off + 12];
          const g0 = mesh[off + 13];
          const b0 = mesh[off + 14];
          const code = mesh[off + 15];
          const r1 = mesh[off + 16];
          const g1 = mesh[off + 17];
          const b1 = mesh[off + 18];
          const r2 = mesh[off + 20];
          const g2 = mesh[off + 21];
          const b2 = mesh[off + 22];
          const vi0 = u16(mesh, off + 24);
          const vi1 = u16(mesh, off + 26);
          const vi2 = u16(mesh, off + 28);
          const p0 = getVert(vi0);
          const p1 = getVert(vi1);
          const p2 = getVert(vi2);
          const fn = faceNormal(p0, p1, p2);
          const c0 = [Math.min(r0 * 2, 255), Math.min(g0 * 2, 255), Math.min(b0 * 2, 255)];
          const c1 = [Math.min(r1 * 2, 255), Math.min(g1 * 2, 255), Math.min(b1 * 2, 255)];
          const c2 = [Math.min(r2 * 2, 255), Math.min(g2 * 2, 255), Math.min(b2 * 2, 255)];
          addTri(
            decodeTexKey(clut, tpage, code),
            [p0, p1, p2],
            [fn, fn, fn],
            [[u0, v0], [u1, v1], [u2, v2]],
            [c0, c1, c2]
          );
        } else if (g === 4) {
          const u3 = mesh[off + 12];
          const v3 = mesh[off + 13];
          const r = mesh[off + 16];
          const gr = mesh[off + 17];
          const bl = mesh[off + 18];
          const code = mesh[off + 19];
          const vi0 = u16(mesh, off + 20);
          const vi1 = u16(mesh, off + 22);
          const vi2 = u16(mesh, off + 24);
          const vi3 = u16(mesh, off + 26);
          const p0 = getVert(vi0);
          const p1 = getVert(vi1);
          const p2 = getVert(vi2);
          const p3 = getVert(vi3);
          const c = [Math.min(r * 2, 255), Math.min(gr * 2, 255), Math.min(bl * 2, 255)];
          const tk = decodeTexKey(clut, tpage, code);
          const fn0 = faceNormal(p0, p1, p2);
          const fn1 = faceNormal(p1, p3, p2);
          addTri(
            tk,
            [p0, p1, p2],
            [fn0, fn0, fn0],
            [[u0, v0], [u1, v1], [u2, v2]],
            [c, c, c]
          );
          addTri(
            tk,
            [p1, p3, p2],
            [fn1, fn1, fn1],
            [[u1, v1], [u3, v3], [u2, v2]],
            [c, c, c]
          );
        } else if (g === 5) {
          const u3 = mesh[off + 12];
          const v3 = mesh[off + 13];
          const r0 = mesh[off + 16];
          const g0 = mesh[off + 17];
          const b0 = mesh[off + 18];
          const code = mesh[off + 19];
          const r1 = mesh[off + 20];
          const g1 = mesh[off + 21];
          const b1 = mesh[off + 22];
          const r2 = mesh[off + 24];
          const g2 = mesh[off + 25];
          const b2 = mesh[off + 26];
          const r3 = mesh[off + 28];
          const g3 = mesh[off + 29];
          const b3 = mesh[off + 30];
          const vi0 = u16(mesh, off + 32);
          const vi1 = u16(mesh, off + 34);
          const vi2 = u16(mesh, off + 36);
          const vi3 = u16(mesh, off + 38);
          const p0 = getVert(vi0);
          const p1 = getVert(vi1);
          const p2 = getVert(vi2);
          const p3 = getVert(vi3);
          const c0 = [Math.min(r0 * 2, 255), Math.min(g0 * 2, 255), Math.min(b0 * 2, 255)];
          const c1 = [Math.min(r1 * 2, 255), Math.min(g1 * 2, 255), Math.min(b1 * 2, 255)];
          const c2 = [Math.min(r2 * 2, 255), Math.min(g2 * 2, 255), Math.min(b2 * 2, 255)];
          const c3 = [Math.min(r3 * 2, 255), Math.min(g3 * 2, 255), Math.min(b3 * 2, 255)];
          const tk = decodeTexKey(clut, tpage, code);
          const fn0 = faceNormal(p0, p1, p2);
          const fn1 = faceNormal(p1, p3, p2);
          addTri(
            tk,
            [p0, p1, p2],
            [fn0, fn0, fn0],
            [[u0, v0], [u1, v1], [u2, v2]],
            [c0, c1, c2]
          );
          addTri(
            tk,
            [p1, p3, p2],
            [fn1, fn1, fn1],
            [[u1, v1], [u3, v3], [u2, v2]],
            [c1, c3, c2]
          );
        }
      }
      q += cnt * psz;
    }
    parts.push({ buckets });
  }
  return parts;
}

function isAnimPacketWords(b1) {
  const ptype = b1 & 0x0f;
  if (ptype === 1) return ST1_WORDS[b1 >> 5];
  if (ptype === 10) return ST10_WORDS[b1 >> 5];
  if (ptype === 9) return 2;
  return b1 >> 5;
}

function isValidAnimation(buf) {
  if (buf.length < 8) return false;
  const nframes = u16(buf, 0);
  if (nframes === 0 || nframes > 2000) return false;
  let pos = 2;
  for (let f = 0; f < nframes; f++) {
    if (pos + 6 > buf.length) return false;
    const flen = u16(buf, pos);
    const npkts = u16(buf, pos + 2);
    if (flen < 6 || pos + flen > buf.length) return false;
    let p = pos + 6;
    for (let k = 0; k < npkts; k++) {
      if (p + 2 > pos + flen) return false;
      const words = isAnimPacketWords(buf[p + 1]);
      p += words * 2;
      if (p > pos + flen) return false;
    }
    pos += flen;
  }
  return true;
}

function parseAnimation(buf) {
  if (!isValidAnimation(buf)) return null;
  const nframes = u16(buf, 0);
  let pos = 2;
  const bones = new Map();
  const frames = [];

  const ensureBone = (oid) => {
    let b = bones.get(oid);
    if (!b) {
      b = {
        parent: 0,
        part_idx: oid > 0 ? oid - 1 : 0,
        rot: [0, 0, 0],
        scale: [4096, 4096, 4096],
        trans: [0, 0, 0],
      };
      bones.set(oid, b);
    }
    return b;
  };

  for (let f = 0; f < nframes; f++) {
    const flen = u16(buf, pos);
    const npkts = u16(buf, pos + 2);
    let p = pos + 6;
    let s5 = 0;
    for (let k = 0; k < npkts; k++) {
      const oid = buf[p];
      const b1 = buf[p + 1];
      const ptype = b1 & 0x0f;
      const words = isAnimPacketWords(b1);

      if (ptype === 8) {
        if ((b1 & 0x10) === 0) ensureBone(oid);
      } else if (ptype === 3) {
        const b = ensureBone(oid);
        b.parent = buf[p + 2];
        b.part_idx = s5;
        s5++;
      } else if (ptype === 1 || ptype === 10) {
        const b = ensureBone(oid);
        const isDelta = (b1 & 0x10) !== 0;
        let q = p + 2;
        for (const [flag, field] of [
          [0x20, "rot"],
          [0x40, "scale"],
          [0x80, "trans"],
        ]) {
          if (!(b1 & flag)) continue;
          let vals;
          if (ptype === 1) {
            vals = [i16(buf, q), i16(buf, q + 2), i16(buf, q + 4)];
            q += 6;
          } else {
            const ref = u16(buf, q);
            q += 2;
            vals =
              ref + 6 <= buf.length
                ? [i16(buf, ref), i16(buf, ref + 2), i16(buf, ref + 4)]
                : [0, 0, 0];
          }
          const cur = b[field];
          if (isDelta) {
            if (field === "scale") {
              for (let ax = 0; ax < 3; ax++) {
                let prod = cur[ax] * (vals[ax] & 0xffff);
                if (prod < 0) prod += 4095;
                cur[ax] = toI16(Math.floor(prod / 4096));
              }
            } else {
              for (let ax = 0; ax < 3; ax++) {
                cur[ax] = toI16(cur[ax] + vals[ax]);
              }
            }
          } else {
            b[field] = [vals[0], vals[1], vals[2]];
          }
        }
      }
      p += words * 2;
    }

    const snap = new Map();
    for (const [oid, b] of bones) {
      snap.set(oid, {
        rot: b.rot.slice(),
        scale: b.scale.slice(),
        trans: b.trans.slice(),
      });
    }
    frames.push(snap);
    pos += flen;
  }

  const partParent = new Map();
  const oidToPart = new Map();
  for (const [oid, b] of bones) {
    const pid = b.part_idx;
    oidToPart.set(oid, pid);
    const parOid = b.parent;
    partParent.set(pid, bones.has(parOid) ? bones.get(parOid).part_idx : -1);
  }

  const partFrames = [];
  for (const snap of frames) {
    const pf = new Map();
    for (const [oid, trs] of snap) {
      pf.set(oidToPart.get(oid), trs);
    }
    partFrames.push(pf);
  }

  return { nframes, part_parent: partParent, frames: partFrames };
}

async function sha256Hex(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const data = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    data.set(c, off);
    off += c.length;
  }
  if (globalThis.crypto && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (const b of bytes) hex += b.toString(16).padStart(2, "0");
    return hex;
  }
  // Fallback only when SubtleCrypto is unavailable (for example file://).
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    h1 = Math.imul(h1 ^ data[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 + data[i] + i, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}${data.length.toString(16)}`;
}

function yieldToMain() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function extractWa2Models(file, options = {}) {
  const onProgress = options.onProgress || (() => {});
  const onModel = options.onModel || (async () => {});
  const fieldItemSpots = options.fieldItemSpots || [];
  const itemTables = options.itemTables || null;

  onProgress("Opening disc image…", 0.01);
  const disc = await openDisc(file);
  const files = await listIsoFiles(disc);

  const required = [
    "EXE/WILDARM2.EXE",
    "BTL/BATL.BIN",
    "STG/STGMAP.BIN",
    "STG/OUTMAP.BIN",
    "STG/STGEVT.BIN",
  ];
  for (const path of required) {
    if (!files.has(path)) {
      throw new Error(`Disc image is missing ${path}.`);
    }
  }

  onProgress("Reading disc archives…", 0.03);
  const exe = await readIsoFile(disc, files.get("EXE/WILDARM2.EXE"));
  if (exe.length < STGMAP_TOC_OFFSET_IN_EXE + STGMAP_TOC_COUNT * 2) {
    throw new Error("WILDARM2.EXE is too small to hold the STGMAP TOC.");
  }
  const stgToc = [];
  for (let i = 0; i < STGMAP_TOC_COUNT; i++) {
    stgToc.push(u16(exe, STGMAP_TOC_OFFSET_IN_EXE + i * 2));
  }
  if (
    stgToc[0] !== 0 ||
    stgToc[stgToc.length - 1] * STGMAP_UNIT_SIZE >
      files.get("STG/STGMAP.BIN").size
  ) {
    throw new Error("WILDARM2.EXE carries an invalid STGMAP TOC.");
  }

  const stg = await readIsoFile(disc, files.get("STG/STGMAP.BIN"));
  const outmap = await readIsoFile(disc, files.get("STG/OUTMAP.BIN"));
  const evtFull = await readIsoFile(disc, files.get("STG/STGEVT.BIN"));
  const evt = evtFull.subarray(0, STGEVT_IMAGE_SIZE);
  const batl = await readIsoFile(disc, files.get("BTL/BATL.BIN"));
  const resolvedStages = resolveStageConnections({
    exe,
    stg,
    stgToc,
    evt: evtFull,
    itemTables,
  });
  await yieldToMain();

  const modelsMeta = [];
  const counts = {
    worldmap: 0,
    stage: 0,
    character: 0,
    large: 0,
    arena: 0,
  };
  let totalAnimations = 0;

  const emit = async (result) => {
    modelsMeta.push(result.meta);
    counts[result.meta.category] =
      (counts[result.meta.category] || 0) + 1;
    totalAnimations += (result.meta.animations || []).length;
    await onModel(result);
  };

  // World maps
  onProgress("Extracting world maps…", 0.05);
  const stageRange = (index) => ({
    offset: stgToc[index] * STGMAP_UNIT_SIZE,
    length: (stgToc[index + 1] - stgToc[index]) * STGMAP_UNIT_SIZE,
  });
  const range0 = stageRange(0);
  const range5 = stageRange(5);
  const stage0 = stg.subarray(range0.offset, range0.offset + range0.length);
  const stage5 = stg.subarray(range5.offset, range5.offset + range5.length);
  const worldmaps = await extractWorldmapModelsFromArchives({
    stage0,
    stage5,
    outmap,
    evt,
    fieldItemSpots,
    onProgress,
    progressRange: [0.05, 0.13],
  });
  for (const result of worldmaps) {
    await emit(result);
    await yieldToMain();
  }

  // Battle models and animations
  onProgress("Scanning BATL models…", 0.14);
  const batlToc = loadBatlToc(exe, batl);
  const sharedVram = buildSharedVram(batl, batlToc);
  const entries = discoverModels(batl, batlToc);
  const seenBattle = new Map();
  const battleResults = [];
  const battleStart = 0.15;
  const battleEnd = 0.7;

  for (let ei = 0; ei < entries.length; ei++) {
    const entry = entries[ei];
    const idx = entry.tocIndex;
    const cat = entry.category;
    const slots = entry.slots;
    const [monsterId, actorName] =
      cat === "character" ? readBattleActorName(batl, slots) : [null, ""];

    const digestChunks = [slots[entry.meshSlot].data];
    for (const s of entry.animSlots) {
      const marker = new Uint8Array(8);
      const view = new DataView(marker.buffer);
      view.setUint32(0, s, true);
      view.setUint32(4, slots[s].size, true);
      digestChunks.push(marker, slots[s].data);
    }
    for (const pair of entry.texPairs) {
      digestChunks.push(pair.rect, pair.payload);
    }
    const digest = await sha256Hex(digestChunks);

    if (seenBattle.has(digest)) {
      const primary = seenBattle.get(digest);
      primary.duplicate_tocs.push(idx);
      if (
        actorName &&
        actorName !== primary.monster_name &&
        !(primary.alias_names || []).includes(actorName)
      ) {
        if (!primary.alias_names) primary.alias_names = [];
        primary.alias_names.push(actorName);
      }
      continue;
    }

    const vram = new Uint8Array(sharedVram);
    for (const pair of entry.texPairs) {
      uploadVramRect(vram, pair.rect, pair.payload);
    }

    const parts = parseMesh(slots[entry.meshSlot].data);
    const parsedAnims = [];
    const animMeta = [];
    for (const s of entry.animSlots) {
      const anim = parseAnimation(slots[s].data);
      if (anim !== null) {
        parsedAnims.push({ slot: s, anim });
        const nf = anim.nframes;
        animMeta.push({
          name: `slot_${pad2(s)}`,
          slot: s,
          frames: nf,
          duration: Math.round((nf / 30.0) * 10000) / 10000,
        });
      }
    }

    const modelId = `${cat}_${pad4(idx)}`;
    const { glb, stats } = await buildGlb(
      parts,
      vram,
      parsedAnims,
      modelId,
      0.01
    );
    const label = actorName
      ? `${actorName} (#${pad4(idx)})`
      : `${cat.charAt(0).toUpperCase()}${cat.slice(1)} #${pad4(idx)}`;
    const rec = {
      id: modelId,
      toc_index: idx,
      category: cat,
      label,
      file: `models/${modelId}.glb`,
      size_bytes: glb.byteLength,
      parts: stats.parts,
      triangles: stats.triangles,
      textures: stats.textures,
      animations: animMeta,
      source_discs: ["wa2-1", "wa2-2"],
      duplicate_tocs: [],
    };
    if (actorName) {
      rec.monster_id = monsterId;
      rec.monster_name = actorName;
      rec.alias_names = [];
    }
    seenBattle.set(digest, rec);
    const result = {
      id: modelId,
      label,
      bytes: glb,
      stats,
      meta: rec,
    };
    battleResults.push(result);
    await emit(result);
    if (ei % 8 === 7) {
      onProgress(
        `Extracting ${modelId}… (${ei + 1}/${entries.length})`,
        battleStart + ((battleEnd - battleStart) * (ei + 1)) / entries.length
      );
      await yieldToMain();
    }
  }

  battleResults.sort(
    (a, b) =>
      (CATEGORY_ORDER[a.meta.category] ?? 9) -
        (CATEGORY_ORDER[b.meta.category] ?? 9) ||
      a.meta.toc_index - b.meta.toc_index
  );

  // STGMAP stages and rooms
  onProgress("Scanning STGMAP stages…", 0.71);
  const seenStages = new Map();
  const stageResults = [];
  const stageTotal = stgToc.length - 1;
  let scannedStages = 0;
  for (let si = 0; si < stageTotal; si++) {
    const off = stgToc[si] * STGMAP_UNIT_SIZE;
    const nxt = stgToc[si + 1] * STGMAP_UNIT_SIZE;
    if (nxt <= off) continue;
    const ptrInfo = getStagePointers(stg, off);
    if (!ptrInfo) continue;
    const { ptrs, nptrs } = ptrInfo;
    const s19Off = off + (ptrs[19] - STAGE_RAM_BASE);
    const s19Sz = ptrs[20] - ptrs[19];
    if (s19Sz <= 8) continue;
    scannedStages++;

    const s1Off = off + (ptrs[1] - STAGE_RAM_BASE);
    const s1Sz = ptrs[2] - ptrs[1];
    const s20Off = off + (ptrs[20] - STAGE_RAM_BASE);
    const digest = await sha256Hex([
      stg.subarray(s19Off, s19Off + s19Sz),
      stg.subarray(s1Off, s1Off + s1Sz),
      stg.subarray(s20Off, nxt),
    ]);

    if (seenStages.has(digest)) {
      seenStages.get(digest).duplicate_tocs.push(si);
      continue;
    }

    const vram = loadStageVram(stg, off, nxt, ptrs, nptrs);
    const raw = decompressLzss(stg.subarray(s19Off, s19Off + s19Sz));
    const buckets = new Map();
    parseTilegridChunk(raw, 0, 0, buckets, 0, true);
    const modelId = `stage_${pad4(si)}`;
    const { glb, stats } = await buildGlb(
      [{ buckets }],
      vram,
      [],
      modelId,
      0.01
    );
    let stageAreaName = "";
    if (resolvedStages) {
      for (const im of resolvedStages.stageToImages.get(si) || []) {
        const nm = resolvedStages.imageInfo[im]?.areaName || "";
        if (nm) {
          stageAreaName = nm;
          break;
        }
      }
    }
    const stageLabel = stageAreaName
      ? `${stageAreaName} (#${pad4(si)})`
      : `Stage #${pad4(si)}`;
    const rec = {
      id: modelId,
      toc_index: si,
      category: "stage",
      label: stageLabel,
      file: `models/${modelId}.glb`,
      size_bytes: glb.byteLength,
      parts: stats.parts,
      triangles: stats.triangles,
      textures: stats.textures,
      animations: [],
      source_discs: ["wa2-1", "wa2-2"],
      duplicate_tocs: [],
    };
    if (stageAreaName) rec.area_name = stageAreaName;
    seenStages.set(digest, rec);
    const result = {
      id: modelId,
      label: rec.label,
      bytes: glb,
      stats,
      meta: rec,
    };
    stageResults.push(result);
    await emit(result);
    if (si % 16 === 15) {
      onProgress(
        `Extracting ${modelId}… (${scannedStages} staged)`,
        0.71 + (0.27 * (si + 1)) / stageTotal
      );
      await yieldToMain();
    }
  }

  attachResolvedStageMeta(
    worldmaps.map((r) => r.meta),
    stageResults.map((r) => r.meta),
    resolvedStages
  );

  const orderedMeta = [
    ...worldmaps.map((r) => r.meta),
    ...battleResults.map((r) => r.meta),
    ...stageResults.map((r) => r.meta),
  ];
  const manifest = {
    version: 2,
    parser_version: PARSER_VERSION,
    generated_at: new Date().toISOString(),
    discs: ["wa2-1", "wa2-2"],
    counts,
    total_models: orderedMeta.length,
    total_animations: totalAnimations,
    models: orderedMeta,
  };

  onProgress("Finished building model manifest…", 0.995);
  return manifest;
}
