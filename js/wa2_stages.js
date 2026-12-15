// Browser-side Wild Arms 2 STGEVT Event VM & room-connection resolver.
// Mirrors projects/wa2/bin/room_connections.py so browser-extracted STGMAP
// models get the exact retail save-file area names (SYS/UTIL.OVR +0x2EF70 ->
// WILDARM2.EXE @ 0x152F0), soundtrack bank IDs, and room connection links.

import {
  STAGE_HEADER_MAGIC,
  STAGE_RAM_BASE,
  STGEVT_IMAGE_SIZE,
  STGEVT_LINK,
  STGMAP_UNIT_SIZE,
  i16,
  u16,
  u32,
} from "./wa2_core.js";

const STGEVT_IMAGE_COUNT = 120;
const ITEM_SLOT_COUNT = 384;
const STGEVT_BRANCH_BASE = 0x80140000;
const LOCATIONS_TABLE_OFF = 0x152f0;
const EXE_LOAD_ADDR = 0x80011124;
const EXE_TEXT_OFFSET = 0x800;

const SIG_SET_STAGE_IMG_TOC = [
  0x84620806, 0x00000000, 0x00021040, 0x00621821, 0xa4640010,
];
const SIG_SET_AUX_TOCS = [0x8c620018, 0x00000000, 0xa444000a, 0x8c620018];
const SIG_NATIVE_WARP_6ARG = [0xa4460028, 0xa466081c];

const EXPR_BINARY_TAGS = new Set([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x0a, 0x0b, 0x0c, 0x0d,
  0x0e,
]);
const EXPR_UNARY_TAGS = new Set([
  0x09, 0x12, 0x13, 0x14, 0x22, 0x26, 0x28, 0x2a,
]);
const SETTER_INDEXED_TAGS = new Set([0x13, 0x14, 0x22, 0x26, 0x28, 0x2a]);
const TRANSIENT_ENTRY_FLAGS = new Set([
  960, 961, 962, 963, 964, 969, 972, 973,
]);

function i8(bytes, off) {
  const v = bytes[off];
  return v & 0x80 ? v - 0x100 : v;
}

function ramToExeOff(va) {
  return (va >>> 0) - EXE_LOAD_ADDR + EXE_TEXT_OFFSET;
}

function readCString(bytes, off) {
  let end = off;
  while (end < bytes.length && bytes[end] !== 0) end++;
  let out = "";
  for (let i = off; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export function loadLocationsFromExe(exe) {
  const locations = new Map();
  if (exe.length < LOCATIONS_TABLE_OFF + 8) return locations;
  const firstTarget = ramToExeOff(u32(exe, LOCATIONS_TABLE_OFF + 4));
  let idx = 0;
  for (
    let pos = LOCATIONS_TABLE_OFF + 4;
    pos + 4 <= firstTarget && pos + 4 <= exe.length;
    pos += 4, idx++
  ) {
    const strOff = ramToExeOff(u32(exe, pos));
    if (strOff >= 0 && strOff < exe.length) {
      locations.set(idx, readCString(exe, strOff).trim());
    }
  }
  return locations;
}

function resolveU16Target(low16) {
  let va = (STGEVT_BRANCH_BASE + low16) >>> 0;
  if (va < STGEVT_LINK) va = (va + 0x10000) >>> 0;
  return va - STGEVT_LINK;
}

function parseExpr(img, pc) {
  const tag = img[pc++];
  if (EXPR_BINARY_TAGS.has(tag)) {
    const [left, p1] = parseExpr(img, pc);
    const [right, p2] = parseExpr(img, p1);
    return [{ kind: "bin", tag, left, right }, p2];
  }
  if (EXPR_UNARY_TAGS.has(tag)) {
    const [sub, p1] = parseExpr(img, pc);
    return [{ kind: "un", tag, sub }, p1];
  }
  if (tag === 0x10) {
    return [{ kind: "imm16", val: i16(img, pc) }, pc + 2];
  }
  if (tag === 0x11 || tag === 0x21) {
    return [{ kind: "reg", tag }, pc];
  }
  if (tag === 0x15) {
    return [{ kind: "ptr16", val: resolveU16Target(u16(img, pc)) }, pc + 2];
  }
  if (tag === 0x16) {
    return [{ kind: "loc", val: img[pc] }, pc + 1];
  }
  throw new Error(`Unknown VM expr tag 0x${tag.toString(16)}`);
}

function parseAssign(img, pc) {
  const [val, p1] = parseExpr(img, pc);
  const stag = img[p1];
  let p = p1 + 1;
  if (stag === 0x11 || stag === 0x21) return [{ stag, val }, p];
  if (stag === 0x16) return [{ stag, idx: img[p - 1], val }, p + 1];
  if (SETTER_INDEXED_TAGS.has(stag)) {
    const [arg, p2] = parseExpr(img, p);
    return [{ stag, arg, val }, p2];
  }
  throw new Error(`Unknown VM setter tag 0x${stag.toString(16)}`);
}

function skipDialogString(img, pc) {
  if (img[pc] === 0x00 || img[pc] === 0xff || img[pc] === 0xfe) return pc + 1;
  while (pc < img.length) {
    const b = img[pc];
    if (b === 0xfd) break;
    if (((b + 0x7f) & 0xff) < 31 || ((b + 0x20) & 0xff) < 29) pc++;
    const oldPc = pc;
    pc++;
    const nxt = img[oldPc + 1];
    if (nxt === 0x00 || nxt === 0xff) return pc + 1;
    if (nxt === 0xfe) break;
  }
  return pc + 1;
}

function skipMoveBlock(img, pc) {
  while (pc < img.length) {
    const b = img[pc];
    if (b & 0x02) pc += 9;
    else if (b & 0x04) pc += 7;
    else pc += 3;
    if (((img[pc] + 2) & 0xff) < 2) return pc + 1;
  }
  return pc;
}

function decodeInsn(img, pc, ind4c) {
  const op = img[pc];
  let p = pc + 1;
  if (op === 0x00) return { kind: "ret", tgts: [], ft: false, next: p };
  if (op === 0x01) {
    const raw = u16(img, p);
    const tgt = raw === 0xfffe ? ind4c : resolveU16Target(raw);
    return { kind: "call", tgts: [tgt], ft: true, next: p + 2 };
  }
  if (op === 0x02) return { kind: "end", tgts: [], ft: false, next: p };
  if (op === 0x03) {
    const mode = img[p];
    p += 3 + (mode === 3 ? 10 : mode === 4 ? 6 : 0);
    return { kind: "win", tgts: [], ft: true, next: p };
  }
  if (
    op === 0x04 ||
    op === 0x05 ||
    op === 0x10 ||
    op === 0x11 ||
    op === 0x16 ||
    op === 0x27
  ) {
    return { kind: "nop0", tgts: [], ft: true, next: p };
  }
  if (op === 0x06 || op === 0x07) {
    return {
      kind: "text",
      tgts: [],
      ft: true,
      next: op === 0x06 ? skipDialogString(img, p) : p,
    };
  }
  if (op === 0x08) {
    const [ast, p1] = parseAssign(img, p);
    return { kind: "assign", pay: ast, tgts: [], ft: true, next: p1 };
  }
  if (op === 0x09 || op === 0x0a) {
    const tgt = resolveU16Target(u16(img, p));
    return { kind: "jmp", tgts: [tgt], ft: false, next: p + 2 };
  }
  if (op === 0x0b || op === 0x0c) {
    const [cond, p1] = parseExpr(img, p);
    const tgt = resolveU16Target(u16(img, p1));
    return { kind: "jz", pay: cond, tgts: [tgt], ft: true, next: p1 + 2 };
  }
  if (op === 0x0d) {
    const pay = [
      i16(img, p),
      i16(img, p + 2),
      i16(img, p + 4),
      i16(img, p + 6),
      i16(img, p + 8),
      i8(img, p + 10),
    ];
    return { kind: "warp", pay, tgts: [], ft: true, next: p + 11 };
  }
  if (op === 0x0e) {
    const mode = i16(img, p);
    p += 2 + (mode === -4 || mode === -13 || mode === -19 ? 2 : 0);
    return { kind: "wait", tgts: [], ft: true, next: p };
  }
  if (op === 0x0f) {
    const [, p1] = parseExpr(img, p);
    return { kind: "push", tgts: [], ft: true, next: p1 };
  }
  if (op === 0x12 || op === 0x13 || op === 0x14) {
    const fnVa = u32(img, p);
    const argc = img[p + 4];
    p += 5;
    const args = [];
    for (let i = 0; i < argc; i++) {
      const [e, pn] = parseExpr(img, p);
      args.push(e);
      p = pn;
    }
    return { kind: "native", pay: { fnVa, args }, tgts: [], ft: true, next: p };
  }
  if (op === 0x15) {
    const mode = i8(img, p);
    p += 1 + (mode === -1 ? 8 : mode === -12 ? 6 : 0);
    return { kind: "fade", tgts: [], ft: true, next: p };
  }
  if (op === 0x17 || op === 0x18) return { kind: "vis", tgts: [], ft: true, next: p + 2 };
  if (op === 0x19) return { kind: "place", tgts: [], ft: true, next: p + 12 };
  if (op === 0x1a) return { kind: "anim", tgts: [], ft: true, next: p + 5 };
  if (op === 0x1b) return { kind: "move", tgts: [], ft: true, next: skipMoveBlock(img, p + 2) };
  if (op === 0x1c || op === 0x1d) {
    const val = img[p] | (img[p + 1] << 8) | (img[p + 2] << 16);
    return { kind: "audio", pay: { op, val }, tgts: [], ft: true, next: p + 3 };
  }
  if (op === 0x1e) return { kind: "battle", tgts: [], ft: true, next: p + 4 };
  if (op === 0x1f) return { kind: "cam", tgts: [], ft: true, next: p + 8 };
  if (op === 0x20) return { kind: "camz", tgts: [], ft: true, next: p + 3 };
  if (op === 0x21) return { kind: "vfx", tgts: [], ft: true, next: p + 2 };
  if (op === 0x22 || op === 0x23 || op === 0x24) {
    return { kind: "op4", tgts: [], ft: true, next: p + 4 };
  }
  if (op === 0x25 || op === 0x28) return { kind: "op1", tgts: [], ft: true, next: p + 1 };
  if (op === 0x26) return { kind: "portrait", tgts: [], ft: true, next: p + 18 };
  if (op === 0x29) {
    const b = i8(img, p + 1);
    return { kind: "veh", tgts: [], ft: true, next: p + 2 + (b >= 0 ? 7 : 0) };
  }
  throw new Error(`Unknown VM opcode 0x${op.toString(16)}`);
}

function evalConstExpr(expr) {
  if (!expr) return null;
  if (expr.kind === "imm16") return expr.val;
  if (expr.kind === "bin" && expr.tag === 0x07) {
    const l = evalConstExpr(expr.left);
    const r = evalConstExpr(expr.right);
    if (l !== null && r !== null) return l | r;
  }
  return null;
}

function requiredTrueFlags(expr, truth) {
  const out = [];
  if (!expr) return out;
  if (expr.kind === "un" && expr.tag === 0x14) {
    const v = evalConstExpr(expr.sub);
    if (v !== null && v >= 0 && truth) out.push(v);
    return out;
  }
  if (expr.kind === "un" && expr.tag === 0x09) {
    return requiredTrueFlags(expr.sub, !truth);
  }
  if (expr.kind === "bin" && expr.tag === 0x06) {
    const a = requiredTrueFlags(expr.left, truth);
    const b = requiredTrueFlags(expr.right, truth);
    return truth ? [...new Set([...a, ...b])] : a.filter((x) => b.includes(x));
  }
  if (expr.kind === "bin" && expr.tag === 0x07) {
    const a = requiredTrueFlags(expr.left, truth);
    const b = requiredTrueFlags(expr.right, truth);
    return truth ? a.filter((x) => b.includes(x)) : [...new Set([...a, ...b])];
  }
  return out;
}

function findHelperVas(img, activeSize, sigWords, prologBytes) {
  const vas = new Set();
  const limit = Math.min(activeSize || img.length, img.length) - sigWords.length * 4;
  for (let off = 0; off <= limit; off += 4) {
    let ok = true;
    for (let k = 0; k < sigWords.length; k++) {
      if (u32(img, off + k * 4) !== sigWords[k]) {
        ok = false;
        break;
      }
    }
    if (ok) vas.add((STGEVT_LINK + off - prologBytes) >>> 0);
  }
  return vas;
}

function warpIsNoop(x, y, z) {
  const tx = x === -2 ? 0 : x;
  const ty = y === -2 ? 0 : y;
  const tz = z === -2 ? 0 : z;
  return (tx | ty | tz) === 0;
}

function objectRecordCount(img, p48, p40, activeSize) {
  const limit =
    p48 < p40
      ? Math.floor((p40 - p48) / 20)
      : Math.max(0, Math.floor((activeSize - p48) / 20));
  let maxMatch = -1;
  const cap = Math.min(limit, 256);
  for (let idx = 0; idx < cap; idx++) {
    if (p48 + (idx + 1) * 20 <= img.length && img[p48 + idx * 20 + 10] === idx) {
      maxMatch = idx;
    }
  }
  return maxMatch + 1;
}

function classifyTriggerMode(h14, h16, reqEntry) {
  const isAabb = Boolean(h14 & 0x0001);
  const isAuto = Boolean(h16 & 0x0001);
  if (reqEntry.includes(963) && !isAuto) return "tool_hit";
  if (reqEntry.includes(962) && !isAuto) return "menu_item";
  if (reqEntry.includes(964) && !isAuto) return "radar";
  if (isAuto && isAabb) return "touch";
  if (isAuto) return "touch_cone";
  if (isAabb) return "touch_confirm";
  return "confirm";
}

function collectStageItems(
  stageToc,
  zones,
  imgs,
  imageInfo,
  armGrants,
  evt,
  itemTables
) {
  const items = [];
  if (stageToc === 0 || stageToc === 5) return items;
  const itemRows = (itemTables && itemTables.items) || {};
  const armRows = (itemTables && itemTables.arms) || {};
  const seen = new Set();
  for (const imgIdx of imgs) {
    const info = imageInfo[imgIdx];
    if (!info) continue;
    const img = evt.subarray(
      imgIdx * STGEVT_IMAGE_SIZE,
      (imgIdx + 1) * STGEVT_IMAGE_SIZE
    );
    for (const z of zones) {
      const roff = info.byOid.get(z.oid);
      let flagB = -1;
      let b11 = 0;
      let item12 = 0xffff;
      let h14 = 0;
      let scriptOid = z.oid;
      if (roff !== undefined && roff + 20 <= img.length) {
        flagB = i16(img, roff + 2);
        scriptOid = img[roff + 10];
        b11 = img[roff + 11];
        item12 = u16(img, roff + 12);
        h14 = u16(img, roff + 14);
      }
      const grants = armGrants.get(`${imgIdx}:${scriptOid}`) || [];
      if (grants.length) {
        for (const gr of grants) {
          const key = `${z.zoneIndex}|arm|${gr.arm_id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const arm = armRows[String(gr.arm_id)] || {};
          items.push({
            reward_kind: "arm",
            container_kind: "special_arm_chest",
            zone_index: z.zoneIndex,
            xyz: z.xyz.slice(),
            object_id: z.oid,
            event_image: imgIdx,
            arm_id: gr.arm_id,
            arm_name: arm.name || "",
            arm_owner: arm.owner || "",
            flag_b: flagB,
          });
        }
      } else if (item12 < ITEM_SLOT_COUNT) {
        const key = `${z.zoneIndex}|item|${item12}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const row = itemRows[String(item12)] || {};
        const name = row.name || "";
        let containerKind = "chest";
        if (h14 & 0x0010 || b11 === 1) {
          containerKind = "crate";
        } else if (item12 === 46) {
          containerKind = "duplicator_chest";
        } else if (
          row.category === "Consumable/Key" &&
          (name.startsWith("Crest") || name === "High Crest")
        ) {
          containerKind = "crest_chest";
        }
        items.push({
          reward_kind: "item",
          container_kind: containerKind,
          zone_index: z.zoneIndex,
          xyz: z.xyz.slice(),
          object_id: z.oid,
          event_image: imgIdx,
          item_id: item12,
          item_name: name,
          flag_b: flagB,
        });
      }
    }
  }
  return items;
}

export function resolveStageConnections({
  exe,
  stg,
  stgToc,
  evt,
  itemTables = null,
}) {
  const locations = loadLocationsFromExe(exe);
  const imageCount = Math.min(
    STGEVT_IMAGE_COUNT,
    Math.floor(evt.length / STGEVT_IMAGE_SIZE)
  );
  if (imageCount < STGEVT_IMAGE_COUNT) return null;

  const stageToImages = new Map();
  const addStageImg = (st, im) => {
    if (!stageToImages.has(st)) stageToImages.set(st, new Set());
    stageToImages.get(st).add(im);
  };
  addStageImg(0, 0);
  addStageImg(5, 0);

  const scriptWarps = new Map();
  const armGrants = new Map();
  const seenArmPcs = new Set();
  const imageInfo = [];
  const imgIncomingAux = new Map();
  imgIncomingAux.set(0, new Set(["1,2", "1,3", "1,4"]));
  const crossImgAux = new Map();

  for (let imgIdx = 0; imgIdx < imageCount; imgIdx++) {
    const base = imgIdx * STGEVT_IMAGE_SIZE;
    const img = evt.subarray(base, base + STGEVT_IMAGE_SIZE);
    const activeSize = u32(img, 0x0c);
    const p40 = u32(img, 0x40) - STGEVT_LINK;
    const p48 = u32(img, 0x48) - STGEVT_LINK;
    const p4c = u32(img, 0x4c) - STGEVT_LINK;
    const ind4c = resolveU16Target(u16(img, p4c));
    const scriptCount = Math.floor((p4c - p40) / 2);
    const objCount = objectRecordCount(img, p48, p40, activeSize);

    const deferredVas = findHelperVas(img, activeSize, SIG_SET_STAGE_IMG_TOC, 20);
    const auxVas = findHelperVas(img, activeSize, SIG_SET_AUX_TOCS, 12);
    const warp6Vas = findHelperVas(img, activeSize, SIG_NATIVE_WARP_6ARG, 0x1c);

    const directAux = new Set();
    const bgmTracks = new Set();
    const byOid = new Map();
    for (let r = 0; r < objCount; r++) {
      const roff = p48 + r * 20;
      const oidB = img[roff + 10];
      if (!byOid.has(oidB)) byOid.set(oidB, roff);
    }

    const entries = [];
    for (let oid = 0; oid < scriptCount; oid++) {
      const raw = u16(img, p40 + oid * 2);
      if (raw !== 0) entries.push([oid, resolveU16Target(raw)]);
    }
    entries.push([-2, ind4c]);

    for (const [oid, startPc] of entries) {
      const q = [[startPc, [], null]];
      const seen = new Set();
      while (q.length) {
        const [pc, reqEntry, auxPair] = q.shift();
        if (seen.has(pc)) continue;
        seen.add(pc);

        let dec;
        try {
          dec = decodeInsn(img, pc, ind4c);
        } catch {
          break;
        }
        let ft = dec.ft;
        let ftEntry = reqEntry;
        let tgEntry = reqEntry;
        let curAux = auxPair;

        if (dec.kind === "jz") {
          const ftAdd = requiredTrueFlags(dec.pay, true).filter((f) =>
            TRANSIENT_ENTRY_FLAGS.has(f)
          );
          const tgAdd = requiredTrueFlags(dec.pay, false).filter((f) =>
            TRANSIENT_ENTRY_FLAGS.has(f)
          );
          if (ftAdd.length) ftEntry = [...new Set([...reqEntry, ...ftAdd])];
          if (tgAdd.length) tgEntry = [...new Set([...reqEntry, ...tgAdd])];
        } else if (dec.kind === "audio" && dec.pay.op === 0x1d) {
          const cmd = dec.pay.val;
          if ((cmd & 0x011000) === 0 && (cmd & 0xff) !== 0xff) {
            bgmTracks.add(cmd & 0xff);
          }
        } else if (dec.kind === "assign" && oid >= 0) {
          const ast = dec.pay;
          if (ast && ast.stag === 0x28) {
            const pcKey = `${oid}:${pc}`;
            if (!seenArmPcs.has(pcKey)) {
              const armOp = evalConstExpr(ast.val);
              const enVal = evalConstExpr(ast.arg);
              if (armOp !== null && (enVal === null || enVal !== 0)) {
                seenArmPcs.add(pcKey);
                const key = `${imgIdx}:${oid}`;
                if (!armGrants.has(key)) armGrants.set(key, []);
                armGrants.get(key).push({
                  arm_operand: armOp,
                  arm_id: armOp + 8,
                });
              }
            }
          }
        } else if (dec.kind === "native") {
          const { fnVa, args } = dec.pay;
          if (auxVas.has(fnVa) && args.length === 2) {
            const a0 = evalConstExpr(args[0]);
            const a1 = evalConstExpr(args[1]);
            if (a0 !== null && a1 !== null) {
              curAux = [a0, a1];
              directAux.add(`${a0},${a1}`);
            }
          } else if (warp6Vas.has(fnVa) && args.length === 6) {
            const vals = args.map(evalConstExpr);
            if (vals.every((v) => v !== null)) {
              const [nA, nB, nx, ny, nz, nf] = vals;
              const destImg = nA >= 0 ? nA : imgIdx;
              if (nB >= 0) addStageImg(nB, destImg);
              const key = `${imgIdx}:${oid}`;
              if (!scriptWarps.has(key)) scriptWarps.set(key, []);
              scriptWarps.get(key).push({
                mechanism: "native_warp_6arg",
                destKind: nB >= 0 ? "room" : "in_room",
                destToc: nB,
                destTocs: nB >= 0 ? [nB] : [],
                destImg,
                destXyz: [nx, ny, nz],
                destFacing: nf,
                aux: curAux,
                reqEntry,
              });
            }
          } else if (deferredVas.has(fnVa) && args.length === 2) {
            const a0 = evalConstExpr(args[0]);
            const a1 = evalConstExpr(args[1]);
            if (a0 !== null && a1 !== null) {
              const destImg = a0 & 0x7fff;
              const destToc = a1 & 0x7fff;
              addStageImg(destToc, destImg);
              const key = `${imgIdx}:${oid}`;
              if (!scriptWarps.has(key)) scriptWarps.set(key, []);
              scriptWarps.get(key).push({
                mechanism: "deferred_post_scene",
                destKind: "room",
                destToc,
                destTocs: [destToc],
                destImg,
                destXyz: null,
                destFacing: null,
                aux: curAux,
                reqEntry,
              });
            }
          }
        } else if (dec.kind === "warp") {
          const [A, B, x, y, z, f] = dec.pay;
          if (!warpIsNoop(x, y, z)) {
            let destKind = "in_room";
            let destToc = -1;
            let destTocs = [];
            let destImg = A >= 0 ? A : imgIdx;
            if (A === 0 && B >= 0) {
              destKind = "world_map";
              destToc = null;
              destTocs = [0, 5];
              destImg = 0;
            } else if (B >= 0) {
              destKind = "room";
              destToc = B;
              destTocs = [B];
              addStageImg(B, destImg);
            }
            const key = `${imgIdx}:${oid}`;
            if (!scriptWarps.has(key)) scriptWarps.set(key, []);
            scriptWarps.get(key).push({
              mechanism: "opcode_0d",
              destKind,
              destToc,
              destTocs,
              destImg,
              destXyz: [x, y, z],
              destFacing: f,
              aux: curAux,
              reqEntry,
            });
            if (B >= 0 && A >= 0) ft = false;
          }
        }

        for (const t of dec.tgts) {
          if (!seen.has(t)) q.push([t, tgEntry, curAux]);
        }
        if (ft && !seen.has(dec.next)) q.push([dec.next, ftEntry, curAux]);
      }
    }

    imageInfo.push({
      image: imgIdx,
      areaName: locations.get(imgIdx) || "",
      byOid,
      directAux,
      bgmTracks: [...bgmTracks].sort((a, b) => a - b),
      auxPairs: [],
      stageTocs: [],
    });
  }

  for (const [key, wlist] of scriptWarps) {
    const srcImg = Number(key.split(":")[0]);
    for (const w of wlist) {
      if (w.aux) {
        const pstr = `${w.aux[0]},${w.aux[1]}`;
        if (!imgIncomingAux.has(w.destImg)) imgIncomingAux.set(w.destImg, new Set());
        imgIncomingAux.get(w.destImg).add(pstr);
        if (w.destImg !== srcImg) {
          if (!crossImgAux.has(srcImg)) crossImgAux.set(srcImg, new Set());
          crossImgAux.get(srcImg).add(pstr);
        }
      }
    }
  }

  for (const info of imageInfo) {
    const inc = imgIncomingAux.get(info.image) || new Set();
    const cross = crossImgAux.get(info.image) || new Set();
    const pairs = new Set(inc);
    for (const p of info.directAux) {
      if (!cross.has(p)) pairs.add(p);
    }
    info.auxPairs = [...pairs].map((s) => s.split(",").map(Number));
  }

  for (const [st, imgs] of stageToImages) {
    for (const im of imgs) {
      if (imageInfo[im]) imageInfo[im].stageTocs.push(st);
    }
  }

  // Parse STGMAP stage headers & Slot 3 zones for connection linking
  const outgoingTocs = new Map();
  const incomingTocs = new Map();
  const returnsToWm = new Map();
  const outgoingConns = new Map();
  const stageDefaults = new Map();
  const stageItems = new Map();
  const stageEncounterTables = new Map();

  const addOutIn = (src, dst) => {
    if (!outgoingTocs.has(src)) outgoingTocs.set(src, new Set());
    if (!incomingTocs.has(dst)) incomingTocs.set(dst, new Set());
    outgoingTocs.get(src).add(dst);
    incomingTocs.get(dst).add(src);
  };

  for (let si = 0; si < stgToc.length - 1; si++) {
    const off = stgToc[si] * STGMAP_UNIT_SIZE;
    const nxt = stgToc[si + 1] * STGMAP_UNIT_SIZE;
    if (nxt <= off || off + 256 > stg.length || u32(stg, off) !== STAGE_HEADER_MAGIC) {
      continue;
    }
    const s0Off = off + (u32(stg, off) - STAGE_RAM_BASE);
    const pitfallOid = stg[s0Off + 1] || null;
    stageDefaults.set(si, {
      defaultSpawn: {
        xyz: [i16(stg, s0Off + 8), i16(stg, s0Off + 10), i16(stg, s0Off + 12)],
        facing: i16(stg, s0Off + 14),
      },
      pitfallOid,
    });

    // Slot 2 stores 24-byte placement/hitbox records indexed by object id;
    // bytes +6..+8 are the trigger AABB width/height/depth.
    const s2Off = off + (u32(stg, off + 8) - STAGE_RAM_BASE);
    const s2End = off + (u32(stg, off + 12) - STAGE_RAM_BASE);
    const slot2Count = Math.max(0, Math.floor((s2End - s2Off) / 24));
    const s3Off = off + (u32(stg, off + 12) - STAGE_RAM_BASE);
    const s3End = off + (u32(stg, off + 16) - STAGE_RAM_BASE);
    const zones = [];
    for (let p = s3Off; p + 8 <= s3End && zones.length < 128; p += 8) {
      const zFlg = stg[p + 7];
      if (zFlg === 0xff) break;
      const oid = stg[p + 6];
      let hitboxSize = [0, 0, 0];
      if (oid < slot2Count) {
        const r2 = s2Off + oid * 24;
        hitboxSize = [stg[r2 + 6], stg[r2 + 7], stg[r2 + 8]];
      }
      zones.push({
        zoneIndex: zones.length,
        xyz: [i16(stg, p), i16(stg, p + 2), i16(stg, p + 4)],
        oid,
        hitboxSize,
      });
    }

    if (si !== 0 && si !== 5) {
      const s16Off = off + (u32(stg, off + 16 * 4) - STAGE_RAM_BASE);
      const s17Off = off + (u32(stg, off + 17 * 4) - STAGE_RAM_BASE);
      const size = s17Off - s16Off;
      if (size > 0 && size % 100 === 0 && s17Off <= stg.length) {
        const tables = [];
        for (let recordIndex = 0; recordIndex < size / 100; recordIndex++) {
          const base = s16Off + recordIndex * 100;
          const slots = [];
          for (let slot = 0; slot < 6; slot++) {
            const sb = base + slot * 16;
            const ids = [];
            for (let w = 0; w < 3; w++) {
              const word = u32(stg, sb + w * 4);
              ids.push(
                word & 0x3ff,
                (word >>> 10) & 0x3ff,
                (word >>> 20) & 0x3ff
              );
            }
            const last = u32(stg, sb + 12);
            ids.push(last & 0x3ff, (last >>> 10) & 0x3ff);
            const weight = (last >>> 20) & 0x3ff;
            if (weight) slots.push({ weight, ids });
          }
          const meter = stg[base + 99];
          tables.push({
            record_index: recordIndex,
            gate: i16(stg, base + 96),
            byte_98: stg[base + 98],
            meter,
            chance_percent: (meter * 5) / 10,
            slots,
          });
        }
        stageEncounterTables.set(si, tables);
      }
    }

    const imgs = [...(stageToImages.get(si) || [])].sort((a, b) => a - b);
    const items = collectStageItems(
      si,
      zones,
      imgs,
      imageInfo,
      armGrants,
      evt,
      itemTables
    );
    if (items.length) stageItems.set(si, items);
    const conns = [];
    const seenConn = new Set();

    for (const imgIdx of imgs) {
      const base = imgIdx * STGEVT_IMAGE_SIZE;
      const img = evt.subarray(base, base + STGEVT_IMAGE_SIZE);
      const byOid = imageInfo[imgIdx].byOid;

      for (const z of zones) {
        const roff = byOid.get(z.oid);
        const h14 = roff !== undefined ? u16(img, roff + 14) : 0;
        const h16 = roff !== undefined ? u16(img, roff + 16) : 0;
        const scriptOid = roff !== undefined ? img[roff + 10] : z.oid;
        const wlist = scriptWarps.get(`${imgIdx}:${scriptOid}`) || [];
        for (const w of wlist) {
          if (w.destKind === "in_room") continue;
          const mode = classifyTriggerMode(h14, h16, w.reqEntry);
          const ckey = `${w.mechanism}|zone|${z.zoneIndex}|${w.destKind}|${w.destToc}|${(w.destXyz || []).join(",")}`;
          if (!seenConn.has(ckey)) {
            seenConn.add(ckey);
            conns.push({
              source_stage_toc: si,
              mechanism: w.mechanism,
              trigger_kind: "zone",
              trigger_mode: mode,
              source_zone_index: z.zoneIndex,
              source_trigger_xyz: z.xyz,
              hitbox_size_xyz: z.hitboxSize,
              source_object_id: z.oid,
              dest_kind: w.destKind,
              dest_stage_toc: w.destToc,
              dest_stage_tocs: w.destTocs,
              dest_event_images: [w.destImg],
              dest_xyz: w.destXyz,
              dest_facing: w.destFacing,
            });
          }
          if (w.destKind === "world_map") {
            returnsToWm.set(si, true);
            addOutIn(si, 0);
            addOutIn(si, 5);
          } else if (w.destToc !== null && w.destToc >= 0) {
            addOutIn(si, w.destToc);
          }
        }
      }

      if (pitfallOid !== null) {
        for (const w of scriptWarps.get(`${imgIdx}:${pitfallOid}`) || []) {
          if (w.destKind === "in_room") continue;
          conns.push({
            source_stage_toc: si,
            mechanism: w.mechanism,
            trigger_kind: "pitfall_slot0",
            trigger_mode: "pitfall",
            source_zone_index: null,
            source_trigger_xyz: null,
            hitbox_size_xyz: null,
            source_object_id: pitfallOid,
            dest_kind: w.destKind,
            dest_stage_toc: w.destToc,
            dest_stage_tocs: w.destTocs,
            dest_event_images: [w.destImg],
            dest_xyz: w.destXyz,
            dest_facing: w.destFacing,
          });
          if (w.destToc !== null && w.destToc >= 0) addOutIn(si, w.destToc);
        }
      }
    }
    outgoingConns.set(si, conns);
  }

  // Single-stage image-level warps
  for (const [key, wlist] of scriptWarps) {
    const [imgStr, oidStr] = key.split(":");
    const imgIdx = Number(imgStr);
    const oid = Number(oidStr);
    const stList = imageInfo[imgIdx]?.stageTocs || [];
    if (stList.length !== 1) continue;
    const singleSrc = stList[0];
    for (const w of wlist) {
      if (w.destKind === "world_map") {
        returnsToWm.set(singleSrc, true);
        addOutIn(singleSrc, 0);
        addOutIn(singleSrc, 5);
      } else if (w.destToc !== null && w.destToc >= 0 && w.destToc !== singleSrc) {
        addOutIn(singleSrc, w.destToc);
      }
      if (oid === 0 || oid === -2) {
        outgoingConns.get(singleSrc)?.push({
          source_stage_toc: singleSrc,
          mechanism: w.mechanism,
          trigger_kind: oid === 0 ? "image_init" : "indirect_4c",
          trigger_mode: "script",
          source_zone_index: null,
          source_trigger_xyz: null,
          hitbox_size_xyz: null,
          source_object_id: oid >= 0 ? oid : null,
          dest_kind: w.destKind,
          dest_stage_toc: w.destToc,
          dest_stage_tocs: w.destTocs,
          dest_event_images: [w.destImg],
          dest_xyz: w.destXyz,
          dest_facing: w.destFacing,
        });
      }
    }
  }

  return {
    stageToImages,
    imageInfo,
    outgoingTocs,
    incomingTocs,
    returnsToWm,
    outgoingConns,
    stageDefaults,
    stageItems,
    stageEncounterTables,
  };
}

export function attachResolvedStageMeta(worldmapEntries, stageEntries, resolved) {
  if (!resolved) return;
  const tocToModelId = new Map([
    [0, "worldmap_filgaia_1"],
    [5, "worldmap_filgaia_2"],
  ]);
  for (const entry of stageEntries) {
    tocToModelId.set(entry.toc_index, entry.id);
    for (const dt of entry.duplicate_tocs || []) {
      tocToModelId.set(dt, entry.id);
    }
  }

  const buildMeta = (tocs) => {
    const imgs = new Set();
    const areaNames = [];
    const sfxTocs = new Set();
    const bgmTocs = new Set();
    const scriptedTracks = new Set();
    const outTocs = new Set();
    const inTocs = new Set();
    let retWm = false;
    const conns = [];

    for (const t of tocs) {
      for (const im of resolved.stageToImages.get(t) || []) {
        imgs.add(im);
      }
      for (const ot of resolved.outgoingTocs.get(t) || []) outTocs.add(ot);
      for (const it of resolved.incomingTocs.get(t) || []) inTocs.add(it);
      if (resolved.returnsToWm.get(t)) retWm = true;
      for (const c of resolved.outgoingConns.get(t) || []) {
        const destModelId =
          c.dest_kind === "world_map"
            ? null
            : tocToModelId.get(c.dest_stage_toc) || null;
        const destModelIds =
          c.dest_kind === "world_map"
            ? ["worldmap_filgaia_1", "worldmap_filgaia_2"]
            : destModelId
              ? [destModelId]
              : [];
        conns.push({
          ...c,
          dest_model_id: destModelId,
          dest_model_ids: destModelIds,
        });
      }
    }

    const sortedImgs = [...imgs].sort((a, b) => a - b);
    for (const im of sortedImgs) {
      const info = resolved.imageInfo[im];
      if (!info) continue;
      if (info.areaName && !areaNames.includes(info.areaName)) {
        areaNames.push(info.areaName);
      }
      for (const tr of info.bgmTracks) scriptedTracks.add(tr);
      for (const [s, b] of info.auxPairs) {
        if (s >= 0) sfxTocs.add(s);
        if (b >= 0) bgmTocs.add(b);
      }
    }

    const sortedOut = [...outTocs].sort((a, b) => a - b);
    const sortedIn = [...inTocs].sort((a, b) => a - b);
    const outModels = [
      ...new Set(sortedOut.map((t) => tocToModelId.get(t)).filter(Boolean)),
    ].sort();
    const inModels = [
      ...new Set(sortedIn.map((t) => tocToModelId.get(t)).filter(Boolean)),
    ].sort();
    const defInfo = resolved.stageDefaults.get(tocs[0]);
    const placedItems = [];
    const encounterTables = [];
    for (const t of tocs) {
      for (const it of resolved.stageItems?.get(t) || []) {
        placedItems.push({ stage_toc: t, ...it });
      }
      for (const rec of resolved.stageEncounterTables?.get(t) || []) {
        encounterTables.push({ stage_toc: t, ...rec });
      }
    }

    return {
      area_name: areaNames[0] || "",
      area_names: areaNames,
      event_images: sortedImgs,
      default_spawn: defInfo?.defaultSpawn || null,
      pitfall_object_id: defInfo?.pitfallOid || null,
      soundtrack: {
        sfx_tocs: [...sfxTocs].sort((a, b) => a - b),
        bgm_tocs: [...bgmTocs].sort((a, b) => a - b),
        scripted_track_indices: [...scriptedTracks].sort((a, b) => a - b),
        bgm_tracks: [],
      },
      items: placedItems,
      encounter_tables: encounterTables,
      connected_stage_tocs: {
        outgoing: sortedOut,
        incoming: sortedIn,
        returns_to_world_map: retWm,
      },
      connected_models: {
        outgoing: outModels,
        incoming: inModels,
      },
      outgoing_connections: conns,
    };
  };

  for (const wm of worldmapEntries) {
    const stToc = wm.id === "worldmap_filgaia_2" ? 5 : 0;
    wm.stage_toc = stToc;
    wm.room_connections = buildMeta([stToc]);
  }

  for (const entry of stageEntries) {
    const tocs = [entry.toc_index, ...(entry.duplicate_tocs || [])];
    const meta = buildMeta(tocs);
    entry.room_connections = meta;
    if (meta.area_name) {
      entry.area_name = meta.area_name;
      const padToc = String(entry.toc_index).padStart(4, "0");
      entry.label = `${meta.area_name} (#${padToc})`;
    }
  }
}
