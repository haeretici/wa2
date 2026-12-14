// Shared browser-side Wild Arms 2 disc primitives: ISO-9660 access, LZSS,
// PSX VRAM/texture decoding, PNG encoding, tile-grid parsing, and GLB export
// for world maps, stages, and battle models with animations.

export const STGMAP_TOC_OFFSET_IN_EXE = 0x15944;
export const STGMAP_TOC_COUNT = 1483;
export const STGMAP_UNIT_SIZE = 4096;
export const STAGE_RAM_BASE = 0x8015b000;
export const STAGE_HEADER_MAGIC = 0x8015b100;
export const STGEVT_IMAGE0_BASE = 0;
export const STGEVT_OBJECT_TABLE_OFF = 0x48;
export const STGEVT_LINK = 0x80145000;
export const STGEVT_IMAGE_SIZE = 0x16000;

export const OUTMAP_BLOCK_STRIDE = 0x7000;
export const OUTMAP_BLOCK_UNITS = 1280;
export const OUTMAP_WORLD_SPAN = 20480;

export const VRAM_WIDTH_BYTES = 2048;
export const VRAM_HEIGHT = 512;
export const SECTOR_BYTES = 2048;

const HIDDEN_SHELL_MAX_SPAN = 128;

export const POLY_SIZES = {
  0x20: 12,
  0x24: 24,
  0x28: 12,
  0x2c: 28,
  0x30: 20,
  0x34: 32,
  0x38: 24,
  0x3c: 40,
};

export function u16(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

export function i16(bytes, off) {
  const value = u16(bytes, off);
  return value & 0x8000 ? value - 0x10000 : value;
}

export function u32(bytes, off) {
  return (
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  );
}

function ascii(bytes, start, length) {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

function normalize3(x, y, z) {
  const len = Math.sqrt(x * x + y * y + z * z);
  if (len < 1e-8 || !Number.isFinite(len)) return [0, 1, 0];
  return [x / len, y / len, z / len];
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

export function decompressLzss(buf) {
  if (buf.length < 4) return buf.slice();
  const uncompSize = u32(buf, 0);
  const ring = new Uint8Array(4096);
  const out = new Uint8Array(uncompSize);
  let outPos = 0;
  let r = 0xfee;
  let i = 4;

  while (outPos < uncompSize && i < buf.length) {
    const flags = buf[i++];
    for (let bit = 0; bit < 8; bit++) {
      if (outPos >= uncompSize || i >= buf.length) break;
      if ((flags >> bit) & 1) {
        const c = buf[i++];
        out[outPos++] = c;
        ring[r] = c;
        r = (r + 1) & 0xfff;
      } else {
        if (i + 1 >= buf.length) break;
        const b1 = buf[i++];
        const b2 = buf[i++];
        let pos = b1 | ((b2 & 0xf0) << 4);
        const length = (b2 & 0x0f) + 3;
        for (let k = 0; k < length && outPos < uncompSize; k++) {
          const c = ring[pos];
          out[outPos++] = c;
          ring[r] = c;
          pos = (pos + 1) & 0xfff;
          r = (r + 1) & 0xfff;
        }
      }
    }
  }
  return out;
}

async function readSlice(file, offset, length) {
  const buffer = await file.slice(offset, offset + length).arrayBuffer();
  return new Uint8Array(buffer);
}

export async function openDisc(file) {
  const cookedPvd = await readSlice(file, 16 * SECTOR_BYTES, 8);
  if (ascii(cookedPvd, 1, 5) === "CD001") {
    return { file, sectorSize: SECTOR_BYTES, dataOffset: 0 };
  }

  const rawPvd = await readSlice(file, 16 * 2352 + 24, 8);
  if (ascii(rawPvd, 1, 5) === "CD001") {
    return { file, sectorSize: 2352, dataOffset: 24 };
  }

  throw new Error(
    "Not a Wild Arms 2 disc image: CD001 volume descriptor not found."
  );
}

async function readIsoData(disc, lba, byteOffset, length) {
  if (length <= 0) return new Uint8Array(0);
  const startSector = lba + Math.floor(byteOffset / SECTOR_BYTES);
  const inSector = byteOffset % SECTOR_BYTES;
  const totalBytes = inSector + length;
  const sectors = Math.ceil(totalBytes / SECTOR_BYTES);
  const raw = await readSlice(
    disc.file,
    startSector * disc.sectorSize,
    sectors * disc.sectorSize
  );
  const out = new Uint8Array(length);
  let outPos = 0;

  for (let s = 0; s < sectors && outPos < length; s++) {
    const skip = s === 0 ? inSector : 0;
    const src = s * disc.sectorSize + disc.dataOffset + skip;
    const available = SECTOR_BYTES - skip;
    const copy = Math.min(available, length - outPos);
    out.set(raw.subarray(src, src + copy), outPos);
    outPos += copy;
  }
  return out;
}

function parseDirRecord(bytes, off, allowSpecial = false) {
  if (off + 34 > bytes.length) return null;
  const length = bytes[off];
  if (!length) return null;
  if (off + length > bytes.length) return null;
  const nameLength = bytes[off + 32];
  if (nameLength < 1 || off + 33 + nameLength > off + length) return null;
  // ISO-9660 uses a single 0x00 / 0x01 byte for "." and "..".
  const firstNameByte = bytes[off + 33];
  if (
    !allowSpecial &&
    nameLength === 1 &&
    (firstNameByte === 0 || firstNameByte === 1)
  ) {
    return null;
  }
  let name = ascii(bytes, off + 33, nameLength);
  name = name.replace(/;.*$/, "").replace(/\.$/, "");
  if (!name || name === "." || name === "..") return null;
  const flags = bytes[off + 25];
  return {
    name,
    lba: u32(bytes, off + 2),
    size: u32(bytes, off + 10),
    isDirectory: (flags & 0x02) !== 0,
  };
}

async function readDirectory(disc, lba, size) {
  const data = await readIsoData(disc, lba, 0, size);
  const entries = [];
  for (let sector = 0; sector * SECTOR_BYTES < size; sector++) {
    let off = sector * SECTOR_BYTES;
    const end = Math.min(off + SECTOR_BYTES, size);
    while (off + 34 <= end) {
      const length = data[off];
      if (!length) break;
      if (off + length > end) break;
      const record = parseDirRecord(data, off);
      if (record) entries.push(record);
      off += length;
    }
  }
  return entries;
}

export async function listIsoFiles(disc) {
  const pvd = await readIsoData(disc, 16, 0, SECTOR_BYTES);
  if (pvd[0] !== 1 || ascii(pvd, 1, 5) !== "CD001") {
    throw new Error("Invalid ISO-9660 primary volume descriptor.");
  }
  const root = parseDirRecord(pvd, 156, true);
  if (!root || !root.isDirectory) {
    throw new Error("Invalid ISO-9660 root directory.");
  }

  const files = new Map();
  async function walk(lba, size, prefix) {
    const entries = await readDirectory(disc, lba, size);
    for (const entry of entries) {
      const name = entry.name.toUpperCase();
      const path = prefix ? `${prefix}/${name}` : name;
      if (entry.isDirectory) {
        await walk(entry.lba, entry.size, path);
      } else {
        files.set(path, entry);
      }
    }
  }
  await walk(root.lba, root.size, "");
  return files;
}

// Read large archives in chunks so raw 2352-byte sectors do not duplicate the
// whole file in memory at once (BATL.BIN is the biggest archive on the disc).
export async function readIsoFile(disc, entry) {
  const chunkSize = 512 * SECTOR_BYTES;
  const out = new Uint8Array(entry.size);
  for (let off = 0; off < entry.size; off += chunkSize) {
    const part = await readIsoData(
      disc,
      entry.lba,
      off,
      Math.min(chunkSize, entry.size - off)
    );
    out.set(part, off);
  }
  return out;
}

export async function readIsoFileRange(disc, entry, offset, length) {
  if (offset < 0 || length < 0 || offset + length > entry.size) {
    throw new Error("Requested range is outside the disc file.");
  }
  return readIsoData(disc, entry.lba, offset, length);
}

export function uploadVramRect(vram, rectBytes, payload) {
  let x = i16(rectBytes, 0);
  const y = i16(rectBytes, 2);
  let w = i16(rectBytes, 4);
  let h = i16(rectBytes, 6);
  if (payload.length === 512 && w === 16 && h === 16) {
    w = 256;
    h = 1;
  }
  const expected = w * 2 * h;
  if (expected <= 0) return;

  let raw = payload;
  if (
    payload.length >= 4 &&
    u32(payload, 0) === expected &&
    payload.length !== expected
  ) {
    raw = decompressLzss(payload);
  }

  const rowBytes = w * 2;
  for (let row = 0; row < h; row++) {
    const vy = y + row;
    if (vy < 0 || vy >= VRAM_HEIGHT) continue;
    let srcOff = row * rowBytes;
    if (srcOff >= raw.length) break;
    let dstXBytes = x * 2;
    let copyLen = Math.min(
      rowBytes,
      raw.length - srcOff,
      VRAM_WIDTH_BYTES - dstXBytes
    );
    if (dstXBytes < 0) {
      const skip = -dstXBytes;
      srcOff += skip;
      copyLen -= skip;
      dstXBytes = 0;
    }
    if (copyLen > 0) {
      vram.set(
        raw.subarray(srcOff, srcOff + copyLen),
        vy * VRAM_WIDTH_BYTES + dstXBytes
      );
    }
  }
}

export function getStagePointers(stg, off) {
  if (off + 256 > stg.length || u32(stg, off) !== STAGE_HEADER_MAGIC) {
    return null;
  }
  const ptrs = [];
  for (let i = 0; i < 64; i++) ptrs.push(u32(stg, off + i * 4));
  let nptrs = 0;
  while (
    nptrs < 64 &&
    ptrs[nptrs] >= STAGE_RAM_BASE &&
    ptrs[nptrs] <= 0x80200000
  ) {
    nptrs++;
  }
  if (nptrs <= 21) return null;
  return { ptrs, nptrs };
}

export function loadStageVram(stg, off, nxt, ptrs, nptrs) {
  const vram = new Uint8Array(VRAM_WIDTH_BYTES * VRAM_HEIGHT);
  const s1Off = off + (ptrs[1] - STAGE_RAM_BASE);
  const s1Size = ptrs[2] - ptrs[1];
  const s20Off = off + (ptrs[20] - STAGE_RAM_BASE);
  const maxPairs = Math.min(18, Math.max(0, Math.floor((s1Size - 8) / 16)));
  const activePairs = [];

  for (let k = 0; k < maxPairs; k++) {
    const pairOff = s1Off + 8 + k * 16;
    if (pairOff + 16 > stg.length) break;
    const r0 = stg.subarray(pairOff, pairOff + 8);
    const r1 = stg.subarray(pairOff + 8, pairOff + 16);
    if (i16(r0, 0) === 0) activePairs.push({ r0, r1 });
  }

  for (let i = 0; i < activePairs.length; i++) {
    const clutOff = s20Off + i * 512;
    if (clutOff + 512 <= nxt && clutOff + 512 <= stg.length) {
      uploadVramRect(
        vram,
        activePairs[i].r0,
        stg.subarray(clutOff, clutOff + 512)
      );
    }
    const slotIdx = 21 + i;
    if (slotIdx < nptrs) {
      const tOff = off + (ptrs[slotIdx] - STAGE_RAM_BASE);
      const tEnd =
        slotIdx + 1 < nptrs
          ? off + (ptrs[slotIdx + 1] - STAGE_RAM_BASE)
          : nxt;
      if (tOff >= 0 && tOff < tEnd && tEnd <= nxt && tEnd <= stg.length) {
        uploadVramRect(
          vram,
          activePairs[i].r1,
          stg.subarray(tOff, tEnd)
        );
      }
    }
  }
  return vram;
}

export function decodeTexKey(clut, tpage, code) {
  const tx = (tpage & 0x0f) * 64;
  const ty = ((tpage >> 4) & 1) * 256;
  const abr = (tpage >> 5) & 3;
  const tp = (tpage >> 7) & 3;
  const cx = (clut & 0x3f) * 16;
  const cy = (clut >> 6) & 0x1ff;
  const isSemi = (code & 0x02) !== 0;
  return { tx, ty, tp, cx, cy, isSemi, abr: isSemi ? abr : 0 };
}

export function getBucket(buckets, key, texKey) {
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { texKey, pos: [], nrm: [], uv: [], col: [] };
    buckets.set(key, bucket);
  }
  return bucket;
}

export function addTriangle(bucket, pts, uvs, cols) {
  const normal = faceNormal(pts[0], pts[1], pts[2]);
  for (let i = 0; i < 3; i++) {
    bucket.pos.push(pts[i][0], pts[i][1], pts[i][2]);
    bucket.nrm.push(normal[0], normal[1], normal[2]);
    if (uvs) {
      bucket.uv.push(
        (uvs[i][0] + 0.5) / 256.0,
        (uvs[i][1] + 0.5) / 256.0
      );
    }
    bucket.col.push(cols[i][0], cols[i][1], cols[i][2]);
  }
}

export function brightColor(r, g, b) {
  return [Math.min(r * 2, 255), Math.min(g * 2, 255), Math.min(b * 2, 255)];
}

export function untexturedKey(isSemi) {
  return `untextured:${isSemi ? 1 : 0}`;
}

export function texturedKey(texKey) {
  return `${texKey.tx},${texKey.ty},${texKey.tp},${texKey.cx},${texKey.cy},${texKey.isSemi ? 1 : 0},${texKey.abr}`;
}

// Stage rooms store invisible collision boxes in Slot 19: small untextured
// shells whose faces all point at the shell center. Collapse each same-color
// component and skip the ones wound inward, so back-face-culling-disabled
// glTF viewers do not draw them as solid blocks.
export function findHiddenUntexturedPolys(raw) {
  if (raw.length < 16) return new Set();
  const gw = raw[0];
  const gh = raw[1];
  const voff = u32(raw, 8);
  const vcnt = u32(raw, 12);
  const vbase = 0x10 + voff;
  if (vbase + vcnt * 8 > raw.length) return new Set();

  const verts = new Array(vcnt);
  for (let k = 0; k < vcnt; k++) {
    const off = vbase + k * 8;
    verts[k] = [i16(raw, off), i16(raw, off + 2), i16(raw, off + 4)];
  }

  const polys = [];
  for (let ti = 0; ti < gw * gh; ti++) {
    const ent = u32(raw, 0x10 + ti * 4);
    const poff = ent & 0xfffff;
    const pcnt = ent >>> 20;
    let p = 0x10 + poff;
    for (let poly = 0; poly < pcnt; poly++) {
      if (p + 12 > raw.length) break;
      const code = raw[p + 11];
      const bc = code & 0xfd;
      const sz = POLY_SIZES[bc];
      if (!sz || p + sz > raw.length) break;
      if (bc === 0x20 || bc === 0x28) {
        const n = bc === 0x20 ? 3 : 4;
        const vi = [];
        for (let k = 0; k < n; k++) vi.push(u16(raw, p + k * 2));
        polys.push({ p, vi, col: [raw[p + 8], raw[p + 9], raw[p + 10]] });
      }
      p += sz;
    }
  }

  const byColor = new Map();
  for (let i = 0; i < polys.length; i++) {
    const key = polys[i].col.join(",");
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key).push(i);
  }

  const skip = new Set();
  for (const idxs of byColor.values()) {
    const parent = new Map();
    for (const i of idxs) parent.set(i, i);
    const find = (a) => {
      while (parent.get(a) !== a) {
        parent.set(a, parent.get(parent.get(a)));
        a = parent.get(a);
      }
      return a;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };
    const owner = new Map();
    for (const i of idxs) {
      for (const v of polys[i].vi) {
        if (owner.has(v)) union(i, owner.get(v));
        else owner.set(v, i);
      }
    }
    const components = new Map();
    for (const i of idxs) {
      const root = find(i);
      if (!components.has(root)) components.set(root, []);
      components.get(root).push(i);
    }
    for (const comp of components.values()) {
      if (comp.length < 4) continue;
      const vs = new Set();
      for (const i of comp) for (const v of polys[i].vi) vs.add(v);
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const v of vs) {
        for (let axis = 0; axis < 3; axis++) {
          const value = verts[v][axis];
          if (value < lo[axis]) lo[axis] = value;
          if (value > hi[axis]) hi[axis] = value;
        }
      }
      if (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > HIDDEN_SHELL_MAX_SPAN) {
        continue;
      }
      const center = [0, 0, 0];
      for (const v of vs) {
        for (let axis = 0; axis < 3; axis++) center[axis] += verts[v][axis];
      }
      for (let axis = 0; axis < 3; axis++) center[axis] /= vs.size;
      let inward = true;
      for (const i of comp) {
        const pts = polys[i].vi.map((v) => verts[v]);
        const normal = faceNormal(pts[0], pts[1], pts[2]);
        const faceMid = [0, 0, 0];
        for (const pt of pts) {
          for (let axis = 0; axis < 3; axis++) faceMid[axis] += pt[axis];
        }
        for (let axis = 0; axis < 3; axis++) faceMid[axis] /= pts.length;
        const dot =
          normal[0] * (faceMid[0] - center[0]) +
          normal[1] * (faceMid[1] - center[1]) +
          normal[2] * (faceMid[2] - center[2]);
        if (dot >= -1e-6) {
          inward = false;
          break;
        }
      }
      if (inward) {
        for (const i of comp) skip.add(polys[i].p);
      }
    }
  }
  return skip;
}

export function parseTilegridChunk(
  raw,
  xOffset,
  zOffset,
  buckets,
  yOffset = 0,
  dropHidden = true
) {
  if (raw.length < 16) return;
  const gw = raw[0];
  const gh = raw[1];
  const voff = u32(raw, 8);
  const vcnt = u32(raw, 12);
  const vbase = 0x10 + voff;
  if (vbase + vcnt * 8 > raw.length) return;
  const hidden = dropHidden ? findHiddenUntexturedPolys(raw) : new Set();

  const verts = new Array(vcnt);
  for (let k = 0; k < vcnt; k++) {
    const off = vbase + k * 8;
    verts[k] = [
      i16(raw, off) + xOffset,
      i16(raw, off + 2) + yOffset,
      i16(raw, off + 4) + zOffset,
    ];
  }
  const getV = (vi) => (vi >= 0 && vi < verts.length ? verts[vi] : [0, 0, 0]);
  const addTri = (bucketKey, texKey, pts, uvs, cols) => {
    const bucket = getBucket(buckets, bucketKey, texKey);
    addTriangle(bucket, pts, uvs, cols);
  };

  for (let ti = 0; ti < gw * gh; ti++) {
    const tableOff = 0x10 + ti * 4;
    if (tableOff + 4 > raw.length) break;
    const ent = u32(raw, tableOff);
    const poff = ent & 0xfffff;
    const pcnt = ent >>> 20;
    let p = 0x10 + poff;
    for (let poly = 0; poly < pcnt; poly++) {
      if (p + 12 > raw.length) break;
      const code = raw[p + 11];
      const bc = code & 0xfd;
      const isSemi = (code & 0x02) !== 0;
      const sz = POLY_SIZES[bc];
      if (!sz || p + sz > raw.length) break;
      if (hidden.has(p)) {
        p += sz;
        continue;
      }
      const vi0 = u16(raw, p);
      const vi1 = u16(raw, p + 2);
      const vi2 = u16(raw, p + 4);
      const vi3 = u16(raw, p + 6);
      const utk = untexturedKey(isSemi);

      if (bc === 0x20) {
        const c = [raw[p + 8], raw[p + 9], raw[p + 10]];
        addTri(utk, "untextured", [getV(vi0), getV(vi1), getV(vi2)], null, [c, c, c]);
      } else if (bc === 0x28) {
        const c = [raw[p + 8], raw[p + 9], raw[p + 10]];
        const p0 = getV(vi0);
        const p1 = getV(vi1);
        const p2 = getV(vi2);
        const p3 = getV(vi3);
        addTri(utk, "untextured", [p0, p1, p2], null, [c, c, c]);
        addTri(utk, "untextured", [p1, p3, p2], null, [c, c, c]);
      } else if (bc === 0x30) {
        const c0 = [raw[p + 8], raw[p + 9], raw[p + 10]];
        const c1 = [raw[p + 12], raw[p + 13], raw[p + 14]];
        const c2 = [raw[p + 16], raw[p + 17], raw[p + 18]];
        addTri(
          utk,
          "untextured",
          [getV(vi0), getV(vi1), getV(vi2)],
          null,
          [c0, c1, c2]
        );
      } else if (bc === 0x38) {
        const c0 = [raw[p + 8], raw[p + 9], raw[p + 10]];
        const c1 = [raw[p + 12], raw[p + 13], raw[p + 14]];
        const c2 = [raw[p + 16], raw[p + 17], raw[p + 18]];
        const c3 = [raw[p + 20], raw[p + 21], raw[p + 22]];
        const p0 = getV(vi0);
        const p1 = getV(vi1);
        const p2 = getV(vi2);
        const p3 = getV(vi3);
        addTri(utk, "untextured", [p0, p1, p2], null, [c0, c1, c2]);
        addTri(utk, "untextured", [p1, p3, p2], null, [c1, c3, c2]);
      } else if (bc === 0x24) {
        const c = brightColor(raw[p + 8], raw[p + 9], raw[p + 10]);
        const u0 = raw[p + 12];
        const v0 = raw[p + 13];
        const clut = u16(raw, p + 14);
        const u1 = raw[p + 16];
        const v1 = raw[p + 17];
        const tpage = u16(raw, p + 18);
        const u2 = raw[p + 20];
        const v2 = raw[p + 21];
        const texKey = decodeTexKey(clut, tpage, code);
        addTri(
          texturedKey(texKey),
          texKey,
          [getV(vi0), getV(vi1), getV(vi2)],
          [[u0, v0], [u1, v1], [u2, v2]],
          [c, c, c]
        );
      } else if (bc === 0x2c) {
        const c = brightColor(raw[p + 8], raw[p + 9], raw[p + 10]);
        const u0 = raw[p + 12];
        const v0 = raw[p + 13];
        const clut = u16(raw, p + 14);
        const u1 = raw[p + 16];
        const v1 = raw[p + 17];
        const tpage = u16(raw, p + 18);
        const u2 = raw[p + 20];
        const v2 = raw[p + 21];
        const u3 = raw[p + 24];
        const v3 = raw[p + 25];
        const p0 = getV(vi0);
        const p1 = getV(vi1);
        const p2 = getV(vi2);
        const p3 = getV(vi3);
        const texKey = decodeTexKey(clut, tpage, code);
        const tk = texturedKey(texKey);
        addTri(
          tk,
          texKey,
          [p0, p1, p2],
          [[u0, v0], [u1, v1], [u2, v2]],
          [c, c, c]
        );
        addTri(
          tk,
          texKey,
          [p1, p3, p2],
          [[u1, v1], [u3, v3], [u2, v2]],
          [c, c, c]
        );
      } else if (bc === 0x34) {
        const c0 = brightColor(raw[p + 8], raw[p + 9], raw[p + 10]);
        const c1 = brightColor(raw[p + 12], raw[p + 13], raw[p + 14]);
        const c2 = brightColor(raw[p + 16], raw[p + 17], raw[p + 18]);
        const u0 = raw[p + 20];
        const v0 = raw[p + 21];
        const clut = u16(raw, p + 22);
        const u1 = raw[p + 24];
        const v1 = raw[p + 25];
        const tpage = u16(raw, p + 26);
        const u2 = raw[p + 28];
        const v2 = raw[p + 29];
        const texKey = decodeTexKey(clut, tpage, code);
        addTri(
          texturedKey(texKey),
          texKey,
          [getV(vi0), getV(vi1), getV(vi2)],
          [[u0, v0], [u1, v1], [u2, v2]],
          [c0, c1, c2]
        );
      } else if (bc === 0x3c) {
        const c0 = brightColor(raw[p + 8], raw[p + 9], raw[p + 10]);
        const c1 = brightColor(raw[p + 12], raw[p + 13], raw[p + 14]);
        const c2 = brightColor(raw[p + 16], raw[p + 17], raw[p + 18]);
        const c3 = brightColor(raw[p + 20], raw[p + 21], raw[p + 22]);
        const u0 = raw[p + 24];
        const v0 = raw[p + 25];
        const clut = u16(raw, p + 26);
        const u1 = raw[p + 28];
        const v1 = raw[p + 29];
        const tpage = u16(raw, p + 30);
        const u2 = raw[p + 32];
        const v2 = raw[p + 33];
        const u3 = raw[p + 36];
        const v3 = raw[p + 37];
        const p0 = getV(vi0);
        const p1 = getV(vi1);
        const p2 = getV(vi2);
        const p3 = getV(vi3);
        const texKey = decodeTexKey(clut, tpage, code);
        const tk = texturedKey(texKey);
        addTri(
          tk,
          texKey,
          [p0, p1, p2],
          [[u0, v0], [u1, v1], [u2, v2]],
          [c0, c1, c2]
        );
        addTri(
          tk,
          texKey,
          [p1, p3, p2],
          [[u1, v1], [u3, v3], [u2, v2]],
          [c1, c3, c2]
        );
      }
      p += sz;
    }
  }
}


export function bgr555ToRgba32(c, isSemi, abr) {
  if (c === 0) return 0;
  const r = Math.floor(((c & 0x1f) * 255) / 31);
  const g = Math.floor((((c >> 5) & 0x1f) * 255) / 31);
  const b = Math.floor((((c >> 10) & 0x1f) * 255) / 31);
  const stp = (c >> 15) & 1;
  const a = isSemi && stp === 1 ? (abr === 1 ? 160 : 128) : 255;
  return (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
}

export function decodeVramTextureRgba(vram, tx, ty, tp, cx, cy, isSemi, abr) {
  const rgba = new Uint8Array(256 * 256 * 4);
  const out32 = new Uint32Array(rgba.buffer);
  const palOff = cy * VRAM_WIDTH_BYTES + cx * 2;

  if (tp === 0) {
    const pal = new Uint32Array(16);
    for (let k = 0; k < 16; k++) {
      const off = palOff + k * 2;
      pal[k] = off >= 0 && off + 2 <= vram.length
        ? bgr555ToRgba32(u16(vram, off), isSemi, abr)
        : 0;
    }
    for (let row = 0; row < 256; row++) {
      const vy = ty + row;
      if (vy < 0 || vy >= VRAM_HEIGHT) continue;
      const srcRow = vy * VRAM_WIDTH_BYTES + tx * 2;
      const endRow = Math.min(srcRow + 128, (vy + 1) * VRAM_WIDTH_BYTES);
      if (srcRow < 0 || srcRow >= endRow) continue;
      const dstRow = row * 256;
      const cols = endRow - srcRow;
      for (let col = 0; col < cols; col++) {
        const b = vram[srcRow + col];
        out32[dstRow + col * 2] = pal[b & 0x0f];
        out32[dstRow + col * 2 + 1] = pal[b >> 4];
      }
    }
  } else if (tp === 1) {
    const pal = new Uint32Array(256);
    for (let k = 0; k < 256; k++) {
      const off = palOff + k * 2;
      pal[k] = off >= 0 && off + 2 <= vram.length
        ? bgr555ToRgba32(u16(vram, off), isSemi, abr)
        : 0;
    }
    for (let row = 0; row < 256; row++) {
      const vy = ty + row;
      if (vy < 0 || vy >= VRAM_HEIGHT) continue;
      const srcRow = vy * VRAM_WIDTH_BYTES + tx * 2;
      const endRow = Math.min(srcRow + 256, (vy + 1) * VRAM_WIDTH_BYTES);
      if (srcRow < 0 || srcRow >= endRow) continue;
      const dstRow = row * 256;
      const cols = endRow - srcRow;
      for (let col = 0; col < cols; col++) {
        out32[dstRow + col] = pal[vram[srcRow + col]];
      }
    }
  } else {
    for (let row = 0; row < 256; row++) {
      const vy = ty + row;
      if (vy < 0 || vy >= VRAM_HEIGHT) continue;
      const srcRow = vy * VRAM_WIDTH_BYTES + tx * 2;
      const dstRow = row * 256;
      for (let col = 0; col < 256; col++) {
        const idx = srcRow + col * 2;
        if (idx + 2 > (vy + 1) * VRAM_WIDTH_BYTES) break;
        out32[dstRow + col] = bgr555ToRgba32(u16(vram, idx), isSemi, abr);
      }
    }
  }
  return rgba;
}

let crcTable = null;

function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  return crcTable;
}

function crc32(bytes) {
  const table = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  const mod = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % mod;
    b = (b + a) % mod;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibStored(bytes) {
  const blocks = [];
  let pos = 0;
  do {
    const chunk = bytes.subarray(pos, Math.min(pos + 65535, bytes.length));
    const len = chunk.length;
    const header = new Uint8Array(5);
    header[0] = pos + len >= bytes.length ? 0x01 : 0x00;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = ~len & 0xff;
    header[4] = (~len >>> 8) & 0xff;
    blocks.push(header, chunk);
    pos += len;
  } while (pos < bytes.length);
  const out = new Uint8Array(2 + blocks.reduce((n, b) => n + b.length, 0) + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let off = 2;
  for (const block of blocks) {
    out.set(block, off);
    off += block.length;
  }
  const adler = adler32(bytes);
  out[off] = (adler >>> 24) & 0xff;
  out[off + 1] = (adler >>> 16) & 0xff;
  out[off + 2] = (adler >>> 8) & 0xff;
  out[off + 3] = adler & 0xff;
  return out;
}

async function deflateZlib(bytes) {
  if (typeof CompressionStream === "undefined" || typeof Blob === "undefined") {
    return zlibStored(bytes);
  }
  try {
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new CompressionStream("deflate"));
    const compressed = await new Response(stream).arrayBuffer();
    return new Uint8Array(compressed);
  } catch {
    return zlibStored(bytes);
  }
}

function writeU32BE(bytes, off, value) {
  bytes[off] = (value >>> 24) & 0xff;
  bytes[off + 1] = (value >>> 16) & 0xff;
  bytes[off + 2] = (value >>> 8) & 0xff;
  bytes[off + 3] = value & 0xff;
}

function concatBytes(list) {
  let length = 0;
  for (const part of list) length += part.length;
  const out = new Uint8Array(length);
  let off = 0;
  for (const part of list) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

function pngChunk(tag, data) {
  const tagBytes = new Uint8Array([
    tag.charCodeAt(0),
    tag.charCodeAt(1),
    tag.charCodeAt(2),
    tag.charCodeAt(3),
  ]);
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  out.set(tagBytes, 4);
  out.set(data, 8);
  writeU32BE(out, 8 + data.length, crc32(concatBytes([tagBytes, data])));
  return out;
}

async function encodePngRgba(width, height, rgba) {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let row = 0; row < height; row++) {
    const dst = row * (stride + 1);
    const src = row * stride;
    raw[dst] = 0;
    raw.set(rgba.subarray(src, src + stride), dst + 1);
  }
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = await deflateZlib(raw);
  return concatBytes([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}


// --- PSX skeleton / animation math (ported from projects/wa2/bin/battle.py) ---

function texKeyMaterialId(key, texKey) {
  return texKey === "untextured" ? key : texturedKey(texKey);
}

export function psxRotMatrix(rx, ry, rz) {
  const scale = (2.0 * Math.PI) / 4096.0;
  const ax = rx * scale;
  const ay = ry * scale;
  const az = rz * scale;
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  return [
    cy * cz, -cy * sz, sy,
    cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy,
    sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy,
  ];
}

export function mat3ToQuat(m) {
  const m00 = m[0], m01 = m[1], m02 = m[2];
  const m10 = m[3], m11 = m[4], m12 = m[5];
  const m20 = m[6], m21 = m[7], m22 = m[8];
  const tr = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (tr > 0.0) {
    const s = Math.sqrt(tr + 1.0) * 2.0;
    qw = 0.25 * s;
    qx = (m21 - m12) / s;
    qy = (m02 - m20) / s;
    qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m00 - m11 - m22)) * 2.0;
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m11 - m00 - m22)) * 2.0;
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + m22 - m00 - m11)) * 2.0;
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }
  const ln = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
  if (ln < 1e-8 || !Number.isFinite(ln)) return [0.0, 0.0, 0.0, 1.0];
  return [qx / ln, qy / ln, qz / ln, qw / ln];
}

export function trsToMat4(rot, scale, trans) {
  const r = psxRotMatrix(rot[0], rot[1], rot[2]);
  const sx = scale[0] / 4096.0;
  const sy = scale[1] / 4096.0;
  const sz = scale[2] / 4096.0;
  return [
    r[0] * sx, r[1] * sy, r[2] * sz, trans[0],
    r[3] * sx, r[4] * sy, r[5] * sz, trans[1],
    r[6] * sx, r[7] * sy, r[8] * sz, trans[2],
    0.0, 0.0, 0.0, 1.0,
  ];
}

export function mat4Mul(a, b) {
  const out = new Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      out[i * 4 + j] =
        a[i * 4] * b[j] +
        a[i * 4 + 1] * b[4 + j] +
        a[i * 4 + 2] * b[8 + j] +
        a[i * 4 + 3] * b[12 + j];
    }
  }
  return out;
}

export function mat4Inv(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const c00 = a11 * a22 - a12 * a21;
  const c01 = a12 * a20 - a10 * a22;
  const c02 = a10 * a21 - a11 * a20;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (Math.abs(det) < 1e-10) {
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }
  const invD = 1.0 / det;
  const r00 = c00 * invD;
  const r01 = (a02 * a21 - a01 * a22) * invD;
  const r02 = (a01 * a12 - a02 * a11) * invD;
  const r10 = c01 * invD;
  const r11 = (a00 * a22 - a02 * a20) * invD;
  const r12 = (a02 * a10 - a00 * a12) * invD;
  const r20 = c02 * invD;
  const r21 = (a01 * a20 - a00 * a21) * invD;
  const r22 = (a00 * a11 - a01 * a10) * invD;
  const tx = m[3], ty = m[7], tz = m[11];
  return [
    r00, r01, r02, -(r00 * tx + r01 * ty + r02 * tz),
    r10, r11, r12, -(r10 * tx + r11 * ty + r12 * tz),
    r20, r21, r22, -(r20 * tx + r21 * ty + r22 * tz),
    0, 0, 0, 1,
  ];
}

export function decomposeMat4(m) {
  const trans = [m[3], m[7], m[11]];
  let sx = Math.sqrt(m[0] ** 2 + m[4] ** 2 + m[8] ** 2);
  const sy = Math.sqrt(m[1] ** 2 + m[5] ** 2 + m[9] ** 2);
  const sz = Math.sqrt(m[2] ** 2 + m[6] ** 2 + m[10] ** 2);
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8]);
  if (det < 0.0) sx = -sx;
  const r = [
    Math.abs(sx) > 1e-8 ? m[0] / sx : 1.0,
    Math.abs(sy) > 1e-8 ? m[1] / sy : 0.0,
    Math.abs(sz) > 1e-8 ? m[2] / sz : 0.0,
    Math.abs(sx) > 1e-8 ? m[4] / sx : 0.0,
    Math.abs(sy) > 1e-8 ? m[5] / sy : 1.0,
    Math.abs(sz) > 1e-8 ? m[6] / sz : 0.0,
    Math.abs(sx) > 1e-8 ? m[8] / sx : 0.0,
    Math.abs(sy) > 1e-8 ? m[9] / sy : 0.0,
    Math.abs(sz) > 1e-8 ? m[10] / sz : 1.0,
  ];
  return { trans, quat: mat3ToQuat(r), scale: [sx, sy, sz] };
}

const DEFAULT_TRS = {
  rot: [0, 0, 0],
  scale: [4096, 4096, 4096],
  trans: [0, 0, 0],
};

export function computeWorldMatrices(partParent, frameTrs) {
  const world = new Map();
  const ident = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  function resolve(pid, visiting) {
    if (world.has(pid)) return world.get(pid);
    if (visiting.has(pid)) return ident;
    visiting.add(pid);
    const trs = frameTrs.get(pid) || DEFAULT_TRS;
    const local = trsToMat4(trs.rot, trs.scale, trs.trans);
    const par = partParent.has(pid) ? partParent.get(pid) : -1;
    let w;
    if (par >= 0 && par !== pid && partParent.has(par)) {
      w = mat4Mul(resolve(par, visiting), local);
    } else {
      w = local;
    }
    world.set(pid, w);
    return w;
  }

  for (const pid of partParent.keys()) resolve(pid, new Set());
  return world;
}

export async function buildGlb(
  parts,
  vram,
  animations,
  modelName,
  rootScale = 0.01
) {
  const chunkParts = [];
  let binLength = 0;
  const bufferViews = [];
  const accessors = [];
  const images = [];
  const textures = [];
  const materials = [];
  const meshes = [];
  const materialCache = new Map();
  let totalTriangles = 0;

  const appendBytes = (data, target = null) => {
    while (binLength % 4 !== 0) {
      chunkParts.push(new Uint8Array(1));
      binLength++;
    }
    const offset = binLength;
    chunkParts.push(data);
    binLength += data.length;
    const view = {
      buffer: 0,
      byteOffset: offset,
      byteLength: data.length,
    };
    if (target !== null) view.target = target;
    const idx = bufferViews.length;
    bufferViews.push(view);
    return idx;
  };

  const addAccessor = (
    bvIdx,
    componentType,
    count,
    type,
    min = null,
    max = null,
    normalized = false
  ) => {
    const accessor = {
      bufferView: bvIdx,
      byteOffset: 0,
      componentType,
      count,
      type,
    };
    if (normalized) accessor.normalized = true;
    if (min !== null && max !== null) {
      accessor.min = min;
      accessor.max = max;
    }
    const idx = accessors.length;
    accessors.push(accessor);
    return idx;
  };

  const materialFor = async (key, bucket) => {
    const matKey = texKeyMaterialId(key, bucket.texKey);
    if (materialCache.has(matKey)) return materialCache.get(matKey);
    if (bucket.texKey === "untextured") {
      const isSemi = key === untexturedKey(true);
      const mat = {
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, isSemi ? 0.5 : 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
        doubleSided: true,
        alphaMode: isSemi ? "BLEND" : "OPAQUE",
      };
      const matIdx = materials.length;
      materials.push(mat);
      materialCache.set(matKey, matIdx);
      return matIdx;
    }
    const { tx, ty, tp, cx, cy, isSemi, abr } = bucket.texKey;
    const rgba = decodeVramTextureRgba(vram, tx, ty, tp, cx, cy, isSemi, abr);
    const png = await encodePngRgba(256, 256, rgba);
    const imgBv = appendBytes(png);
    const imgIdx = images.length;
    images.push({ bufferView: imgBv, mimeType: "image/png" });
    const texIdx = textures.length;
    textures.push({ sampler: 0, source: imgIdx });
    const mat = {
      pbrMetallicRoughness: {
        baseColorTexture: { index: texIdx },
        metallicFactor: 0,
        roughnessFactor: 1,
      },
      doubleSided: true,
    };
    if (isSemi) {
      mat.alphaMode = "BLEND";
    } else {
      mat.alphaMode = "MASK";
      mat.alphaCutoff = 0.5;
    }
    const matIdx = materials.length;
    materials.push(mat);
    materialCache.set(matKey, matIdx);
    return matIdx;
  };

  const partToMeshIdx = new Map();
  for (let pid = 0; pid < parts.length; pid++) {
    const buckets = parts[pid].buckets;
    if (!buckets || !buckets.size) continue;
    const primitives = [];
    for (const [key, bucket] of buckets) {
      const count = bucket.pos.length / 3;
      if (!count) continue;
      totalTriangles += Math.floor(count / 3);

      const posF32 = new Float32Array(bucket.pos);
      const nrmF32 = new Float32Array(bucket.nrm);
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < bucket.pos.length; i += 3) {
        const x = bucket.pos[i];
        const y = bucket.pos[i + 1];
        const z = bucket.pos[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }

      const posAcc = addAccessor(
        appendBytes(new Uint8Array(posF32.buffer), 34962),
        5126,
        count,
        "VEC3",
        [minX, minY, minZ],
        [maxX, maxY, maxZ]
      );
      const nrmAcc = addAccessor(
        appendBytes(new Uint8Array(nrmF32.buffer), 34962),
        5126,
        count,
        "VEC3"
      );
      const attrs = { POSITION: posAcc, NORMAL: nrmAcc };
      if (bucket.uv && bucket.uv.length === count * 2) {
        const uvF32 = new Float32Array(bucket.uv);
        attrs.TEXCOORD_0 = addAccessor(
          appendBytes(new Uint8Array(uvF32.buffer), 34962),
          5126,
          count,
          "VEC2"
        );
      }
      if (bucket.col && bucket.col.length === count * 3) {
        const colBytes = new Uint8Array(bucket.col);
        attrs.COLOR_0 = addAccessor(
          appendBytes(colBytes, 34962),
          5121,
          count,
          "VEC3",
          null,
          null,
          true
        );
      }

      const matIdx = await materialFor(key, bucket);
      primitives.push({ attributes: attrs, material: matIdx, mode: 4 });
    }
    if (primitives.length) {
      partToMeshIdx.set(pid, meshes.length);
      meshes.push({ name: `part_${pid}`, primitives });
    }
  }

  const nparts = parts.length;
  const canonicalParent = new Map();
  for (let pid = 0; pid < nparts; pid++) canonicalParent.set(pid, -1);
  const restTrs = new Map();
  if (animations && animations.length) {
    const firstAnim = animations[0].anim;
    for (const [pid, par] of firstAnim.part_parent) {
      if (pid >= 0 && pid < nparts) {
        canonicalParent.set(
          pid,
          par >= 0 && par < nparts && par !== pid ? par : -1
        );
      }
    }
    if (firstAnim.frames.length) {
      for (const [pid, trs] of firstAnim.frames[0]) {
        restTrs.set(pid, trs);
      }
    }
  }

  const nodes = [
    {
      name: modelName,
      rotation: [1, 0, 0, 0],
      scale: [rootScale, rootScale, rootScale],
      children: [],
    },
  ];
  const partToNode = new Map();
  for (let pid = 0; pid < nparts; pid++) {
    const node = { name: `bone_${pid}` };
    if (partToMeshIdx.has(pid)) node.mesh = partToMeshIdx.get(pid);
    if (restTrs.has(pid)) {
      const { rot, scale, trans } = restTrs.get(pid);
      node.translation = [trans[0], trans[1], trans[2]];
      node.rotation = mat3ToQuat(psxRotMatrix(rot[0], rot[1], rot[2]));
      node.scale = [scale[0] / 4096.0, scale[1] / 4096.0, scale[2] / 4096.0];
    }
    partToNode.set(pid, nodes.length);
    nodes.push(node);
  }
  for (let pid = 0; pid < nparts; pid++) {
    const par = canonicalParent.get(pid);
    const parentNodeIdx = partToNode.has(par) ? partToNode.get(par) : 0;
    if (!nodes[parentNodeIdx].children) nodes[parentNodeIdx].children = [];
    nodes[parentNodeIdx].children.push(partToNode.get(pid));
  }
  for (const node of nodes) {
    if (node.children && !node.children.length) delete node.children;
  }

  const gltfAnims = [];
  for (const { slot, anim } of animations || []) {
    const rawFrames = anim.frames;
    if (!rawFrames.length) continue;
    const evalFrames =
      rawFrames.length > 1 ? rawFrames : [rawFrames[0], rawFrames[0]];
    const nKf = evalFrames.length;
    const times = new Array(nKf);
    for (let f = 0; f < nKf; f++) times[f] = f / 30.0;
    const timeF32 = new Float32Array(times);
    const timeBv = appendBytes(new Uint8Array(timeF32.buffer));
    const timeAcc = addAccessor(
      timeBv,
      5126,
      nKf,
      "SCALAR",
      [times[0]],
      [times[nKf - 1]]
    );

    const animParent = anim.part_parent;
    let sameHier = true;
    for (const [pid, par] of animParent) {
      if (pid >= 0 && pid < nparts) {
        const canon = canonicalParent.get(pid);
        if (par !== canon) {
          sameHier = false;
          break;
        }
      }
    }

    const bonePids = Array.from(animParent.keys())
      .filter((pid) => pid >= 0 && pid < nparts)
      .sort((a, b) => a - b);
    const perT = new Map(bonePids.map((pid) => [pid, []]));
    const perR = new Map(bonePids.map((pid) => [pid, []]));
    const perS = new Map(bonePids.map((pid) => [pid, []]));

    for (const fTrs of evalFrames) {
      if (sameHier) {
        for (const pid of bonePids) {
          const trs = fTrs.get(pid) || DEFAULT_TRS;
          const r = trs.rot;
          const s = trs.scale;
          const t = trs.trans;
          perT.get(pid).push(t[0], t[1], t[2]);
          perR.get(pid).push(mat3ToQuat(psxRotMatrix(r[0], r[1], r[2])));
          perS.get(pid).push(s[0] / 4096.0, s[1] / 4096.0, s[2] / 4096.0);
        }
      } else {
        const world = computeWorldMatrices(animParent, fTrs);
        for (const pid of bonePids) {
          const par = canonicalParent.get(pid);
          const wNode = world.get(pid);
          if (!wNode) {
            perT.get(pid).push(0.0, 0.0, 0.0);
            perR.get(pid).push([0.0, 0.0, 0.0, 1.0]);
            perS.get(pid).push(1.0, 1.0, 1.0);
            continue;
          }
          const local =
            par >= 0 && world.has(par)
              ? mat4Mul(mat4Inv(world.get(par)), wNode)
              : wNode;
          const { trans, quat, scale } = decomposeMat4(local);
          perT.get(pid).push(trans[0], trans[1], trans[2]);
          perR.get(pid).push(quat);
          perS.get(pid).push(scale[0], scale[1], scale[2]);
        }
      }
    }

    const channels = [];
    const samplers = [];
    for (const pid of bonePids) {
      const nodeIdx = partToNode.get(pid);
      const ts = perT.get(pid);
      const rs = perR.get(pid);
      const ss = perS.get(pid);

      const fixedRs = [rs[0]];
      for (let k = 1; k < rs.length; k++) {
        const prev = fixedRs[fixedRs.length - 1];
        let cur = rs[k];
        const dot =
          prev[0] * cur[0] +
          prev[1] * cur[1] +
          prev[2] * cur[2] +
          prev[3] * cur[3];
        if (dot < 0.0) cur = [-cur[0], -cur[1], -cur[2], -cur[3]];
        fixedRs.push(cur);
      }

      const outputs = [
        ["translation", ts, "VEC3"],
        ["rotation", fixedRs.flat(), "VEC4"],
        ["scale", ss, "VEC3"],
      ];
      for (const [path, vals, atype] of outputs) {
        const f32 = new Float32Array(vals);
        const outBv = appendBytes(new Uint8Array(f32.buffer));
        const outAcc = addAccessor(outBv, 5126, nKf, atype);
        const sampIdx = samplers.length;
        samplers.push({
          input: timeAcc,
          interpolation: "LINEAR",
          output: outAcc,
        });
        channels.push({
          sampler: sampIdx,
          target: { node: nodeIdx, path },
        });
      }
    }

    if (channels.length) {
      gltfAnims.push({
        name: `slot_${String(slot).padStart(2, "0")}`,
        channels,
        samplers,
      });
    }
  }

  while (binLength % 4 !== 0) {
    chunkParts.push(new Uint8Array(1));
    binLength++;
  }
  const binBuf = concatBytes(chunkParts);

  const gltf = {
    asset: { version: "2.0", generator: "apps/js/wa2_core.js" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    buffers: [{ byteLength: binBuf.length }],
    bufferViews,
    accessors,
  };
  if (meshes.length) gltf.meshes = meshes;
  if (materials.length) gltf.materials = materials;
  if (textures.length) {
    gltf.textures = textures;
    gltf.samplers = [
      {
        magFilter: 9728,
        minFilter: 9728,
        wrapS: 33071,
        wrapT: 33071,
      },
    ];
  }
  if (images.length) gltf.images = images;
  if (gltfAnims.length) gltf.animations = gltfAnims;

  const jsonBytesRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonBytes = new Uint8Array(Math.ceil(jsonBytesRaw.length / 4) * 4);
  jsonBytes.set(jsonBytesRaw);
  jsonBytes.fill(0x20, jsonBytesRaw.length);

  const totalLen = 12 + 8 + jsonBytes.length + 8 + binBuf.length;
  const glb = new Uint8Array(totalLen);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.set(jsonBytes, 20);
  const binHeaderOff = 20 + jsonBytes.length;
  dv.setUint32(binHeaderOff, binBuf.length, true);
  dv.setUint32(binHeaderOff + 4, 0x004e4942, true);
  glb.set(binBuf, binHeaderOff + 8);

  return {
    glb: glb.buffer,
    stats: {
      parts: nparts,
      triangles: totalTriangles,
      textures: images.length,
    },
  };
}
