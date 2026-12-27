// Browser-side Wild Arms 2 patch applier. It verifies every old byte in a
// patches.txt manifest against the dropped disc image, writes the same-size
// edits into a new Blob, and rebuilds EDC/ECC for touched raw sectors.

import {
  openDisc,
  listIsoFiles,
  readIsoFile,
} from "../js/wa2_core.js";
import { regenerateMode2Form1EdcEcc } from "./psx_edc.js";

const BLOCK = 2048;
const RAW_SECTOR = 2352;
const RAW_DATA_OFFSET = 24;
const RAW_SECTOR_READ_LIMIT = 512;

const HEX_DIGITS = (() => {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < 10; i++) table[48 + i] = i;
  for (let i = 0; i < 6; i++) {
    table[65 + i] = 10 + i;
    table[97 + i] = 10 + i;
  }
  return table;
})();

function normalizePath(path) {
  return String(path || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split(";")[0]
    .toUpperCase();
}

function hexToBytes(text, line, field) {
  const clean = String(text || "").trim();
  if (!clean || clean.length % 2) {
    throw new Error(`patches.txt:${line}: invalid ${field} hex`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = HEX_DIGITS[clean.charCodeAt(i * 2)];
    const lo = HEX_DIGITS[clean.charCodeAt(i * 2 + 1)];
    if (hi < 0 || lo < 0) {
      throw new Error(`patches.txt:${line}: invalid ${field} hex`);
    }
    out[i] = (hi << 4) | lo;
  }
  return out;
}

function parseOffset(text, line) {
  const clean = String(text || "").trim();
  let value;
  if (/^0x[0-9a-f]+$/i.test(clean)) value = parseInt(clean.slice(2), 16);
  else if (/^0o[0-7]+$/i.test(clean)) value = parseInt(clean.slice(2), 8);
  else if (/^0b[01]+$/i.test(clean)) value = parseInt(clean.slice(2), 2);
  else if (/^[0-9]+$/.test(clean)) value = parseInt(clean, 10);
  else value = NaN;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`patches.txt:${line}: invalid offset: ${text}`);
  }
  return value;
}

export function parsePatchManifest(text) {
  const byFile = new Map();
  const lines = String(text || "").split(/\r?\n/);
  let editCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    const fields = raw.split(/\s+/);
    const line = i + 1;
    if (fields.length === 5 && fields[1].toLowerCase() === "replace") {
      throw new Error(
        `patches.txt:${line}: whole-file replacements are not included in this page`
      );
    }
    if (fields.length !== 4) {
      throw new Error(`patches.txt:${line}: unrecognized line`);
    }
    const path = fields[0];
    const offset = parseOffset(fields[1], line);
    const oldBytes = hexToBytes(fields[2], line, "old");
    const newBytes = hexToBytes(fields[3], line, "new");
    if (oldBytes.length !== newBytes.length) {
      throw new Error(`patches.txt:${line}: old and new lengths differ`);
    }
    const edit = { line, path, offset, old: oldBytes, new: newBytes };
    const key = normalizePath(path);
    let group = byFile.get(key);
    if (!group) {
      group = { key, path, edits: [] };
      byFile.set(key, group);
    }
    group.edits.push(edit);
    editCount++;
  }
  if (!editCount) throw new Error("patches.txt: no patch entries");
  return { edits: editCount, files: Array.from(byFile.values()) };
}

export function combinePatchManifests(manifests) {
  const byFile = new Map();
  let editCount = 0;
  for (const manifest of manifests) {
    for (const group of manifest.files) {
      let merged = byFile.get(group.key);
      if (!merged) {
        merged = { key: group.key, path: group.path, edits: [] };
        byFile.set(group.key, merged);
      }
      for (const edit of group.edits) {
        merged.edits.push(edit);
        editCount++;
      }
    }
  }
  if (!editCount) throw new Error("patches.txt: no patch entries");

  // Keep all edits for a shared file in one group and reject overlapping
  // ranges so two selected patches cannot silently overwrite each other.
  for (const group of byFile.values()) {
    const ranges = group.edits.slice().sort((a, b) => a.offset - b.offset);
    for (let i = 1; i < ranges.length; i++) {
      const previous = ranges[i - 1];
      const current = ranges[i];
      if (current.offset < previous.offset + previous.new.length) {
        throw new Error(
          `Selected patches overlap in ${group.path} at 0x${current.offset.toString(16)}.`
        );
      }
    }
  }

  return { edits: editCount, files: Array.from(byFile.values()) };
}

function ascii(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

async function readSlice(file, offset, length) {
  const buffer = await file.slice(offset, offset + length).arrayBuffer();
  return new Uint8Array(buffer);
}

async function readVolumeLabel(disc) {
  const pvdOffset = 16 * disc.sectorSize + disc.dataOffset;
  const pvd = await readSlice(disc.file, pvdOffset, BLOCK);
  if (pvd[0] !== 1 || ascii(pvd, 1, 5) !== "CD001") {
    throw new Error("Invalid ISO-9660 primary volume descriptor.");
  }
  return ascii(pvd, 40, 32).trim();
}

function checkRawLayout(disc, head) {
  if (disc.sectorSize !== RAW_SECTOR) return;
  if (head[15] !== 2) {
    throw new Error("Unsupported raw disc image: expected MODE2/2352.");
  }
}

function bytesEqualAt(fileBytes, offset, expected) {
  if (offset < 0 || offset + expected.length > fileBytes.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (fileBytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

function markTouchedBlocks(touched, edits) {
  for (const edit of edits) {
    const first = Math.floor(edit.offset / BLOCK);
    const last = Math.floor((edit.offset + edit.new.length - 1) / BLOCK);
    for (let block = first; block <= last; block++) touched.add(block);
  }
}

function rawRuns(lbas) {
  const runs = [];
  let start = null;
  let prev = null;
  for (const lba of lbas) {
    if (start === null) {
      start = lba;
      prev = lba;
      continue;
    }
    if (lba === prev + 1) {
      prev = lba;
      continue;
    }
    runs.push([start, prev]);
    start = lba;
    prev = lba;
  }
  if (start !== null) runs.push([start, prev]);
  return runs;
}

async function buildRawSectorPatches(disc, touches, onProgress) {
  const lbas = Array.from(touches.keys()).sort((a, b) => a - b);
  const patches = new Map();
  const runs = rawRuns(lbas);
  let runOffset = 0;
  for (const [startLba, endLba] of runs) {
    for (
      let chunkStart = startLba;
      chunkStart <= endLba;
      chunkStart += RAW_SECTOR_READ_LIMIT
    ) {
      const chunkEnd = Math.min(
        endLba,
        chunkStart + RAW_SECTOR_READ_LIMIT - 1
      );
      const chunkCount = chunkEnd - chunkStart + 1;
      const raw = await readSlice(
        disc.file,
        chunkStart * RAW_SECTOR,
        chunkCount * RAW_SECTOR
      );
      for (let lba = chunkStart; lba <= chunkEnd; lba++) {
        const item = touches.get(lba);
        if (!item) continue;
        const local = (lba - chunkStart) * RAW_SECTOR;
        const sector = raw.slice(local, local + RAW_SECTOR);
        if ((sector[18] & 0x20) !== 0) {
          throw new Error(
            `LBA ${lba} is Mode 2 Form 2; only Form 1 data files can be patched.`
          );
        }
        sector.set(item.bytes, RAW_DATA_OFFSET);
        regenerateMode2Form1EdcEcc(sector);
        patches.set(lba * RAW_SECTOR, sector);
      }
      runOffset += chunkCount;
      if (onProgress) {
        const ratio = lbas.length ? runOffset / lbas.length : 1;
        onProgress(
          `Rebuilding EDC/ECC for ${lbas.length} sectors…`,
          0.72 + 0.2 * Math.min(1, ratio)
        );
      }
    }
  }
  return patches;
}

export async function patchDiscImage({
  file,
  manifest,
  expectedVolume = "",
  onProgress = null,
  fileTransforms = [],
}) {
  const report = (message, ratio) => {
    if (onProgress) onProgress(message, ratio);
  };

  report("Reading disc layout…", 0.02);
  const disc = await openDisc(file);
  const head = await readSlice(file, 0, 16);
  checkRawLayout(disc, head);
  const volume = await readVolumeLabel(disc);
  if (expectedVolume && volume !== expectedVolume) {
    throw new Error(
      `This disc reports volume "${volume || "(empty)"}", but the patch expects "${expectedVolume}" (Wild Arms 2 USA).`
    );
  }

  report("Reading ISO-9660 tree…", 0.06);
  const isoFiles = await listIsoFiles(disc);

  const rawTouches = new Map();
  const cookedPatches = new Map();
  const isRaw = disc.sectorSize === RAW_SECTOR;
  const groups = manifest.files.slice();
  let extraEditCount = 0;

  for (const transform of fileTransforms) {
    const key = normalizePath(transform.path);
    if (groups.some((group) => group.key === key)) {
      throw new Error(
        `Custom patch transform for ${transform.path} overlaps a manifest edit.`
      );
    }
    const entry = isoFiles.get(key);
    if (!entry) {
      throw new Error(
        `File not found in the disc image: ${transform.path}. Make sure this is a Wild Arms 2 (USA) disc image.`
      );
    }
    report(`Preparing ${transform.label || transform.path}…`, 0.07);
    const original = await readIsoFile(disc, entry);
    const result = await transform.apply(original);
    if (!result || !result.bytes || !result.bytes.length) {
      throw new Error(
        `Custom patch transform for ${transform.path} produced no bytes.`
      );
    }
    const offset = result.offset ?? 0;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset + result.bytes.length > original.length
    ) {
      throw new Error(
        `Custom patch transform for ${transform.path} returned an invalid range.`
      );
    }
    const old = original.slice(offset, offset + result.bytes.length);
    groups.push({
      key,
      path: transform.path,
      edits: [
        {
          line: 0,
          source: transform.label || "custom patch",
          offset,
          old,
          new: result.bytes,
        },
      ],
    });
    extraEditCount += 1;
  }

  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    const entry = isoFiles.get(group.key);
    if (!entry) {
      throw new Error(
        `File not found in the disc image: ${group.path}. Make sure this is a Wild Arms 2 (USA) disc image.`
      );
    }

    const baseRatio = 0.08 + 0.62 * (index / groups.length);
    report(
      `Verifying ${group.edits.length} edits in ${group.path}…`,
      baseRatio
    );
    const fileBytes = await readIsoFile(disc, entry);

    for (const edit of group.edits) {
      if (!bytesEqualAt(fileBytes, edit.offset, edit.old)) {
        const where = edit.line
          ? ` (patches.txt:${edit.line})`
          : edit.source
          ? ` (${edit.source})`
          : "";
        throw new Error(
          `Verification failed in ${group.path} at 0x${edit.offset.toString(16)}${where}. This image does not match the pristine US disc or is already patched.`
        );
      }
    }
    for (const edit of group.edits) {
      fileBytes.set(edit.new, edit.offset);
    }

    const touched = new Set();
    markTouchedBlocks(touched, group.edits);
    if (isRaw) {
      for (const block of touched) {
        const lba = entry.lba + block;
        const blockOffset = block * BLOCK;
        const end = Math.min(fileBytes.length, blockOffset + BLOCK);
        const bytes = fileBytes.slice(blockOffset, end);
        if (rawTouches.has(lba)) {
          throw new Error(`Internal error: duplicate raw sector ${lba}.`);
        }
        rawTouches.set(lba, { path: group.path, bytes });
      }
    } else {
      for (const block of touched) {
        const blockOffset = block * BLOCK;
        const end = Math.min(fileBytes.length, blockOffset + BLOCK);
        const absolute = entry.lba * BLOCK + blockOffset;
        cookedPatches.set(absolute, fileBytes.slice(blockOffset, end));
      }
    }
    report(
      `${group.path}: ${group.edits.length} edits verified`,
      0.08 + 0.62 * ((index + 1) / groups.length)
    );
  }

  let patches = cookedPatches;
  if (isRaw) {
    report(`Rebuilding EDC/ECC for ${rawTouches.size} sectors…`, 0.72);
    patches = await buildRawSectorPatches(disc, rawTouches, onProgress);
  }

  report("Building patched image…", 0.94);
  const sorted = Array.from(patches.entries()).sort((a, b) => a[0] - b[0]);
  const parts = [];
  let cursor = 0;
  for (const [start, bytes] of sorted) {
    if (start < cursor) {
      throw new Error("Internal error: overlapping patched ranges.");
    }
    if (start > cursor) parts.push(file.slice(cursor, start));
    parts.push(bytes);
    cursor = start + bytes.length;
  }
  if (cursor < file.size) parts.push(file.slice(cursor, file.size));
  const blob = new Blob(parts, {
    type: file.type || "application/octet-stream",
  });
  if (blob.size !== file.size) {
    throw new Error("Internal error: patched image size changed.");
  }
  report("Patched image ready.", 1);
  return {
    blob,
    volume,
    raw: isRaw,
    layout: isRaw ? "MODE2/2352" : "ISO 2048",
    edits: (manifest.edits || 0) + extraEditCount,
    files: groups.length,
    touched: patches.size,
  };
}

export function makeCueText(outputName) {
  return [
    `FILE "${outputName}" BINARY`,
    "  TRACK 01 MODE2/2352",
    "    INDEX 01 00:00:00",
    "",
  ].join("\r\n");
}
