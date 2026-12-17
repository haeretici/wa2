// PlayStation raw MODE2/2352 Form 1 EDC/ECC regeneration.
// Ported from the cdrdao/EDCRE algorithm used by bin/edcre so downloaded
// patched images keep valid sector checksums on real hardware and burners.

const SECTOR_BYTES = 2352;
const DATA_BYTES = 2048;
const EDC_OFFSET = 2072;
const P_PARITY_OFFSET = 2076;
const Q_PARITY_OFFSET = 2248;
const GF8_PRIM_POLY = 0x11d;
const EDC_POLY = 0x8001801b;

let tables = null;

function buildGfTables() {
  const log = new Uint8Array(256);
  const ilog = new Uint8Array(256);
  let b = 1;
  for (let exponent = 0; exponent < 255; exponent++) {
    log[b] = exponent;
    ilog[exponent] = b;
    b <<= 1;
    if (b & 0x100) b ^= GF8_PRIM_POLY;
  }
  return { log, ilog };
}

function gfDiv(a, b, log, ilog) {
  if (a === 0) return 0;
  let sum = log[a] - log[b];
  if (sum < 0) sum += 255;
  return ilog[sum];
}

function buildEccTable(log, ilog) {
  const help0 = new Uint8Array(45);
  const help1 = new Uint8Array(45);
  for (let j = 0; j < 45; j++) {
    help0[j] = 1;
    help1[j] = ilog[44 - j];
  }

  const coeff0 = new Uint8Array(45);
  const coeff1 = new Uint8Array(45);
  for (let j = 0; j < 45; j++) {
    coeff1[j] = help1[j] ^ help0[j];
  }
  for (let j = 0; j < 45; j++) {
    coeff1[j] = gfDiv(coeff1[j], coeff1[43], log, ilog);
  }
  for (let j = 0; j < 45; j++) {
    coeff0[j] = help0[j] ^ gfDiv(help1[j], ilog[1], log, ilog);
  }
  for (let j = 0; j < 45; j++) {
    coeff0[j] = gfDiv(coeff0[j], coeff0[44], log, ilog);
  }

  // Each entry packs the products with coeff0 (low byte) and coeff1 (high byte).
  const table = new Uint16Array(43 * 256);
  for (let j = 0; j < 43; j++) {
    const base = j * 256;
    table[base] = 0;
    for (let i = 1; i < 256; i++) {
      let c = log[i] + log[coeff0[j]];
      if (c >= 255) c -= 255;
      const low = ilog[c];
      c = log[i] + log[coeff1[j]];
      if (c >= 255) c -= 255;
      table[base + i] = low | (ilog[c] << 8);
    }
  }
  return table;
}

function mirrorBits(value, bits) {
  let d = value;
  let r = 0;
  for (let i = 0; i < bits; i++) {
    r = ((r << 1) | (d & 1)) >>> 0;
    d >>>= 1;
  }
  return r >>> 0;
}

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = mirrorBits(i, 8) << 24;
    for (let j = 0; j < 8; j++) {
      if (r & 0x80000000) {
        r = ((r << 1) ^ EDC_POLY) >>> 0;
      } else {
        r = (r << 1) >>> 0;
      }
    }
    table[i] = mirrorBits(r, 32);
  }
  return table;
}

function ensureTables() {
  if (tables) return tables;
  const { log, ilog } = buildGfTables();
  tables = {
    ecc: buildEccTable(log, ilog),
    crc: buildCrcTable(),
  };
  return tables;
}

function calcEdc(sector, crcTable) {
  let crc = 0;
  const end = 16 + 8 + DATA_BYTES;
  for (let i = 16; i < end; i++) {
    crc = (crcTable[(crc ^ sector[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  sector[EDC_OFFSET] = crc & 0xff;
  sector[EDC_OFFSET + 1] = (crc >>> 8) & 0xff;
  sector[EDC_OFFSET + 2] = (crc >>> 16) & 0xff;
  sector[EDC_OFFSET + 3] = (crc >>> 24) & 0xff;
}

function calcP(sector, eccTable) {
  const p0Start = P_PARITY_OFFSET + 2 * 43;
  for (let i = 0; i <= 42; i++) {
    let p01Lsb = 0;
    let p01Msb = 0;
    let pos = 12 + 2 * i;
    for (let j = 19; j <= 42; j++) {
      const base = j * 256;
      p01Lsb ^= eccTable[base + sector[pos]];
      p01Msb ^= eccTable[base + sector[pos + 1]];
      pos += 2 * 43;
    }
    sector[p0Start + 2 * i] = p01Lsb & 0xff;
    sector[p0Start + 2 * i + 1] = p01Msb & 0xff;
    sector[P_PARITY_OFFSET + 2 * i] = (p01Lsb >>> 8) & 0xff;
    sector[P_PARITY_OFFSET + 2 * i + 1] = (p01Msb >>> 8) & 0xff;
  }
}

function calcQ(sector, eccTable) {
  const q0Start = Q_PARITY_OFFSET + 2 * 26;
  for (let i = 0; i <= 25; i++) {
    let q01Lsb = 0;
    let q01Msb = 0;
    let pos = 12 + 2 * 43 * i;
    for (let j = 0; j <= 42; j++) {
      const base = j * 256;
      q01Lsb ^= eccTable[base + sector[pos]];
      q01Msb ^= eccTable[base + sector[pos + 1]];
      pos += 2 * 44;
      if (pos >= Q_PARITY_OFFSET) pos -= 2 * 1118;
    }
    sector[q0Start + 2 * i] = q01Lsb & 0xff;
    sector[q0Start + 2 * i + 1] = q01Msb & 0xff;
    sector[Q_PARITY_OFFSET + 2 * i] = (q01Lsb >>> 8) & 0xff;
    sector[Q_PARITY_OFFSET + 2 * i + 1] = (q01Msb >>> 8) & 0xff;
  }
}

export function regenerateMode2Form1EdcEcc(sector) {
  if (sector.length !== SECTOR_BYTES) {
    throw new Error(`Expected a ${SECTOR_BYTES}-byte raw sector.`);
  }
  const { ecc, crc } = ensureTables();
  calcEdc(sector, crc);

  // The P/Q parity calculation starts at the sector header, which is zeroed
  // for Mode 2 Form 1 and restored afterwards.
  const header = [sector[12], sector[13], sector[14], sector[15]];
  sector[12] = 0;
  sector[13] = 0;
  sector[14] = 0;
  sector[15] = 0;
  calcP(sector, ecc);
  calcQ(sector, ecc);
  sector[12] = header[0];
  sector[13] = header[1];
  sector[14] = header[2];
  sector[15] = header[3];
}
