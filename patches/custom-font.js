// Browser-side custom font patch for Wild Arms 2 SYS/SY0.BIN.
// Rasterizes an open-source Google Font into the 8x12 glyph page, recompresses
// section 1 in place, and keeps the retail 0x04180 section size unchanged.

export const SY0_SECTION1_OFFSET = 0x01b00;
export const SY0_SECTION1_SIZE = 0x04180;
export const SY0_PAGE_SIZE = 0x8000;
export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 16;

const SY0_PAGE_STRIDE = 128;
const CELL_WIDTH = 8;
const CELL_HEIGHT = 12;
const CELL_ADVANCE = 7;
const MAX_INK_WIDTH = 6.85;
const GLYPH_THRESHOLD = 80;
const PREVIEW_PADDING = 4;
const PREVIEW_LINE_GAP = 3;
const PRISTINE_SY0_SHA256 =
  "d7e4c677738b01d40a3f4863e441ad37d66093772a46e2011ffa935e1658ab41";

// Retail code 0x40 is a special symbol, not an at sign. Keep its visible
// 0xF mask for the preview; applyFontToSy0 leaves the full original cell intact.
const RETAIL_GLYPH_40_ROWS = [
  "........",
  "...####.",
  "...##...",
  "...##...",
  "...##...",
  "...##...",
  "...##...",
  "...#....",
  "........",
  "........",
  "........",
  "........",
];
const RETAIL_GLYPH_40 = new Uint8Array(CELL_WIDTH * CELL_HEIGHT);
for (let dy = 0; dy < CELL_HEIGHT; dy++) {
  for (let dx = 0; dx < CELL_WIDTH; dx++) {
    if (RETAIL_GLYPH_40_ROWS[dy][dx] === "#") {
      RETAIL_GLYPH_40[dy * CELL_WIDTH + dx] = 1;
    }
  }
}

export const CUSTOM_FONTS = [
  {
    id: "press-start-2p",
    name: "Press Start 2P",
    family: "Press Start 2P",
    weight: 400,
    weights: [400],
    category: "Pixel & Retro",
  },
  {
    id: "vt323",
    name: "VT323",
    family: "VT323",
    weight: 400,
    weights: [400],
    category: "Pixel & Retro",
  },
  {
    id: "silkscreen",
    name: "Silkscreen",
    family: "Silkscreen",
    weight: 400,
    weights: [400, 700],
    category: "Pixel & Retro",
  },
  {
    id: "pixelify-sans",
    name: "Pixelify Sans",
    family: "Pixelify Sans",
    weight: 500,
    weights: [400, 500, 600, 700],
    category: "Pixel & Retro",
  },
  {
    id: "orbitron",
    name: "Orbitron",
    family: "Orbitron",
    weight: 600,
    weights: [400, 500, 600, 700, 800, 900],
    category: "Sci-Fi & Tech",
  },
  {
    id: "oxanium",
    name: "Oxanium",
    family: "Oxanium",
    weight: 600,
    weights: [200, 300, 400, 500, 600, 700, 800],
    category: "Sci-Fi & Tech",
  },
  {
    id: "rajdhani",
    name: "Rajdhani",
    family: "Rajdhani",
    weight: 600,
    weights: [300, 400, 500, 600, 700],
    category: "Sci-Fi & Tech",
  },
  {
    id: "audiowide",
    name: "Audiowide",
    family: "Audiowide",
    weight: 400,
    weights: [400],
    category: "Sci-Fi & Tech",
  },
  {
    id: "cinzel",
    name: "Cinzel",
    family: "Cinzel",
    weight: 700,
    weights: [400, 500, 600, 700, 800, 900],
    category: "Fantasy & Display",
  },
  {
    id: "medievalsharp",
    name: "MedievalSharp",
    family: "MedievalSharp",
    weight: 400,
    weights: [400],
    category: "Fantasy & Display",
  },
  {
    id: "almendra",
    name: "Almendra",
    family: "Almendra",
    weight: 700,
    weights: [400, 700],
    category: "Fantasy & Display",
  },
  {
    id: "grenze-gotisch",
    name: "Grenze Gotisch",
    family: "Grenze Gotisch",
    weight: 600,
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    category: "Fantasy & Display",
  },
  {
    id: "roboto",
    name: "Roboto",
    family: "Roboto",
    weight: 500,
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    category: "Sans Serif",
  },
  {
    id: "open-sans",
    name: "Open Sans",
    family: "Open Sans",
    weight: 600,
    weights: [300, 400, 500, 600, 700, 800],
    category: "Sans Serif",
  },
  {
    id: "montserrat",
    name: "Montserrat",
    family: "Montserrat",
    weight: 600,
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    category: "Sans Serif",
  },
  {
    id: "lato",
    name: "Lato",
    family: "Lato",
    weight: 700,
    weights: [100, 300, 400, 700, 900],
    category: "Sans Serif",
  },
  {
    id: "poppins",
    name: "Poppins",
    family: "Poppins",
    weight: 500,
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    category: "Sans Serif",
  },
  {
    id: "inter",
    name: "Inter",
    family: "Inter",
    weight: 500,
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    category: "Sans Serif",
  },
  {
    id: "oswald",
    name: "Oswald",
    family: "Oswald",
    weight: 500,
    weights: [200, 300, 400, 500, 600, 700],
    category: "Sans Serif",
  },
  {
    id: "merriweather",
    name: "Merriweather",
    family: "Merriweather",
    weight: 700,
    weights: [300, 400, 500, 600, 700, 800, 900],
    category: "Serif",
  },
  {
    id: "playfair-display",
    name: "Playfair Display",
    family: "Playfair Display",
    weight: 700,
    weights: [400, 500, 600, 700, 800, 900],
    category: "Serif",
  },
  {
    id: "jetbrains-mono",
    name: "JetBrains Mono",
    family: "JetBrains Mono",
    weight: 500,
    weights: [100, 200, 300, 400, 500, 600, 700, 800],
    category: "Monospace",
  },
  {
    id: "fira-code",
    name: "Fira Code",
    family: "Fira Code",
    weight: 500,
    weights: [300, 400, 500, 600, 700],
    category: "Monospace",
  },
  {
    id: "share-tech-mono",
    name: "Share Tech Mono",
    family: "Share Tech Mono",
    weight: 400,
    weights: [400],
    category: "Monospace",
  },
];

export const FONT_PIXEL_LINES = {
  en: [
    "The quick brown dog",
    "jumps over the lazy fox",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz @ 0123456789",
  ],
  pt: [
    "Ação, coração, jogo!",
    "Você já vê o pássaro?",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ ÁÀÂÃÇÉÊÍÓÔÕÚÜ",
    "abcdefghijklmnopqrstuvwxyz @ 0123456789",
  ],
};

// Same one-byte mapping as
// projects/wa2/patches/translations/tools/charsets/pt_font.json.
const PT_ACCENTS = [
  ["á", 0xa0],
  ["à", 0xa1],
  ["â", 0xa2],
  ["ã", 0xa3],
  ["ç", 0xa4],
  ["é", 0xa5],
  ["ê", 0xa6],
  ["í", 0xa7],
  ["ó", 0xa8],
  ["ô", 0xa9],
  ["õ", 0xaa],
  ["ú", 0xab],
  ["ü", 0xac],
  ["Á", 0xad],
  ["À", 0xae],
  ["Â", 0xaf],
  ["Ã", 0xb0],
  ["Ç", 0xb1],
  ["É", 0xb2],
  ["Ê", 0xb3],
  ["Í", 0xb4],
  ["Ó", 0xb5],
  ["Ô", 0xb6],
  ["Õ", 0xb7],
  ["Ú", 0xb8],
  ["Ü", 0xb9],
];

const PT_ACCENT_CHARS = PT_ACCENTS.map(([char]) => char);
const ASCII_CHARS = Array.from(
  { length: 0x7e - 0x21 + 1 },
  (_, index) => String.fromCharCode(0x21 + index)
);
const ALL_CHARS = ASCII_CHARS.concat(PT_ACCENT_CHARS);
const ALL_CHARS_TEXT = ALL_CHARS.join("") + " ";

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotateRight(value, bits) {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(bytes) {
  const length = bytes.length;
  const bitLength = length * 8;
  const paddedLength = (((length + 9 + 63) >> 6) << 6);
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const words = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      words[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = words[i - 15];
      const w2 = words[i - 2];
      const s0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3);
      const s1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + words[i]) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((value) => value.toString(16).padStart(8, "0"))
    .join("");
}

function readU32(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function bytesEqual(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

export function decompressLzss(source, outSize = null) {
  const size = outSize === null ? readU32(source, 0) : outSize;
  const ring = new Uint8Array(0x1000);
  const out = new Uint8Array(size);
  let outPos = 0;
  let cursor = 0xfee;
  let pos = 4;
  let flags = 0;

  while (outPos < size) {
    flags >>= 1;
    if (!(flags & 0x100)) {
      if (pos >= source.length) {
        throw new Error("SYS/SY0.BIN section 1 LZSS stream is truncated.");
      }
      flags = source[pos++] | 0xff00;
    }
    if (flags & 1) {
      if (pos >= source.length) {
        throw new Error("SYS/SY0.BIN section 1 LZSS stream is truncated.");
      }
      const byte = source[pos++];
      out[outPos++] = byte;
      ring[cursor] = byte;
      cursor = (cursor + 1) & 0xfff;
    } else {
      if (pos + 1 >= source.length) {
        throw new Error("SYS/SY0.BIN section 1 LZSS stream is truncated.");
      }
      const b1 = source[pos++];
      const b2 = source[pos++];
      let sourcePos = b1 | ((b2 & 0xf0) << 4);
      let run = (b2 & 0x0f) + 3;
      while (run && outPos < size) {
        const byte = ring[sourcePos];
        out[outPos++] = byte;
        ring[cursor] = byte;
        cursor = (cursor + 1) & 0xfff;
        sourcePos = (sourcePos + 1) & 0xfff;
        run -= 1;
      }
    }
  }
  return out;
}

function bestMatches(data) {
  const length = data.length;
  const maxLengths = new Uint8Array(length);
  const distances = new Uint16Array(length);
  const positions = new Map();

  for (let index = 0; index < length; index++) {
    let bestLength = 0;
    let bestDistance = 0;
    let key = 0;
    if (index + 2 < length) {
      key = (data[index] << 16) | (data[index + 1] << 8) | data[index + 2];
      const candidates = positions.get(key);
      if (candidates) {
        const oldest = index - 4095;
        for (let c = candidates.length - 1; c >= 0; c--) {
          const previous = candidates[c];
          if (previous < oldest) break;
          const maxMatch = Math.min(18, length - index);
          let match = 3;
          while (
            match < maxMatch &&
            data[previous + match] === data[index + match]
          ) {
            match += 1;
          }
          if (match > bestLength) {
            bestLength = match;
            bestDistance = index - previous;
            if (bestLength === 18) break;
          }
        }
      }
    }
    if (bestLength >= 3) {
      maxLengths[index] = bestLength;
      distances[index] = bestDistance;
    }
    if (index + 2 < length) {
      let list = positions.get(key);
      if (!list) {
        list = [];
        positions.set(key, list);
      }
      list.push(index);
    }
  }
  return { maxLengths, distances };
}

export function compressLzss(data) {
  const length = data.length;
  const { maxLengths, distances } = bestMatches(data);
  const stateCount = (length + 1) * 8;
  const infinity = 1_000_000_000;
  const costs = new Int32Array(stateCount);
  costs.fill(infinity);
  const previousIndex = new Int32Array(stateCount);
  previousIndex.fill(-1);
  const previousMod = new Uint8Array(stateCount);
  const previousRun = new Uint8Array(stateCount);
  const previousDistance = new Uint16Array(stateCount);
  costs[0] = 0;

  for (let index = 0; index < length; index++) {
    const base = index * 8;
    const maxLength = maxLengths[index];
    const distance = distances[index];
    for (let mod = 0; mod < 8; mod++) {
      const cost = costs[base + mod];
      if (cost >= infinity) continue;
      const flagCost = mod === 0 ? 1 : 0;
      const nextMod = (mod + 1) & 7;
      const literalCost = cost + flagCost + 1;
      const literalTarget = (index + 1) * 8 + nextMod;
      if (literalCost < costs[literalTarget]) {
        costs[literalTarget] = literalCost;
        previousIndex[literalTarget] = index;
        previousMod[literalTarget] = mod;
        previousRun[literalTarget] = 0;
        previousDistance[literalTarget] = 0;
      }
      if (maxLength >= 3) {
        const matchCost = cost + flagCost + 2;
        for (let run = 3; run <= maxLength; run++) {
          const target = (index + run) * 8 + nextMod;
          if (matchCost < costs[target]) {
            costs[target] = matchCost;
            previousIndex[target] = index;
            previousMod[target] = mod;
            previousRun[target] = run;
            previousDistance[target] = distance;
          }
        }
      }
    }
  }

  const endBase = length * 8;
  let endMod = 0;
  let bestCost = costs[endBase];
  for (let mod = 1; mod < 8; mod++) {
    if (costs[endBase + mod] < bestCost) {
      bestCost = costs[endBase + mod];
      endMod = mod;
    }
  }
  if (bestCost >= infinity) {
    throw new Error("Internal error: LZSS parse has no solution.");
  }

  const tokens = [];
  let index = length;
  let mod = endMod;
  while (index > 0) {
    const state = index * 8 + mod;
    const prev = previousIndex[state];
    if (prev < 0) {
      throw new Error("Internal error: LZSS parse has no predecessor.");
    }
    tokens.push([previousRun[state], previousDistance[state]]);
    index = prev;
    mod = previousMod[state];
  }
  tokens.reverse();

  const out = new Uint8Array(4 + Math.ceil(length / 8) + length * 2);
  out[0] = length & 0xff;
  out[1] = (length >>> 8) & 0xff;
  out[2] = (length >>> 16) & 0xff;
  out[3] = (length >>> 24) & 0xff;
  let outPos = 4;
  let flagPos = outPos++;
  out[flagPos] = 0;
  let bit = 0;
  let dataIndex = 0;

  for (const [run, distance] of tokens) {
    if (run === 0) {
      out[flagPos] |= 1 << bit;
      out[outPos++] = data[dataIndex++];
    } else {
      const source = (0xfee + dataIndex - distance) & 0xfff;
      out[outPos++] = source & 0xff;
      out[outPos++] = ((source >> 4) & 0xf0) | (run - 3);
      dataIndex += run;
    }
    bit += 1;
    if (bit === 8) {
      bit = 0;
      if (dataIndex < length) {
        flagPos = outPos++;
        out[flagPos] = 0;
      }
    }
  }
  return out.slice(0, outPos);
}

function paintGlyph(page, code, pixels) {
  const u = (code & 31) * 8;
  const v = (((code >> 5) * 12) - 128) & 0xff;
  if (u + CELL_WIDTH > 256 || v + CELL_HEIGHT > 256) {
    throw new Error(`Font glyph code 0x${code.toString(16)} is outside the page.`);
  }
  for (let dy = 0; dy < CELL_HEIGHT; dy++) {
    for (let dx = 0; dx < CELL_WIDTH; dx++) {
      const offset = (v + dy) * SY0_PAGE_STRIDE + ((u + dx) >> 1);
      const on = pixels && pixels[dy * CELL_WIDTH + dx] ? 0x0f : 0;
      if ((u + dx) & 1) {
        page[offset] = (page[offset] & 0x0f) | (on << 4);
      } else {
        page[offset] = (page[offset] & 0xf0) | on;
      }
    }
  }
}

function paintBlank(page, code) {
  paintGlyph(page, code, null);
}

export function applyFontToSy0(sy0Bytes, { glyphs, language = "en" }) {
  const bytes =
    sy0Bytes instanceof Uint8Array ? sy0Bytes : new Uint8Array(sy0Bytes);
  if (sha256Hex(bytes) !== PRISTINE_SY0_SHA256) {
    throw new Error(
      "Custom Font requires a pristine US SYS/SY0.BIN. This disc is already patched or from another region."
    );
  }
  if (bytes.length < SY0_SECTION1_OFFSET + SY0_SECTION1_SIZE) {
    throw new Error(
      "SYS/SY0.BIN is too short for the 8x12 font section (offset 0x1B00)."
    );
  }
  const originalSection = bytes.subarray(
    SY0_SECTION1_OFFSET,
    SY0_SECTION1_OFFSET + SY0_SECTION1_SIZE
  );
  if (readU32(originalSection, 0) !== SY0_PAGE_SIZE) {
    throw new Error("SYS/SY0.BIN section 1 does not decode to 0x8000 bytes.");
  }
  const page = decompressLzss(originalSection, SY0_PAGE_SIZE);
  if (page.length !== SY0_PAGE_SIZE) {
    throw new Error("SYS/SY0.BIN section 1 decoded to an unexpected size.");
  }

  for (let code = 0x20; code <= 0x7f; code++) {
    if (code === 0x20 || code === 0x7f) {
      paintBlank(page, code);
      continue;
    }
    // Preserve the retail 0x40 symbol cell, including its shade indices.
    if (code === 0x40) continue;
    const char = String.fromCharCode(code);
    const pixels = glyphs.get(char);
    if (!pixels) {
      throw new Error(`Custom font is missing glyph ${JSON.stringify(char)}.`);
    }
    paintGlyph(page, code, pixels);
  }

  if (language === "pt") {
    for (let code = 0xa0; code <= 0xbf; code++) paintBlank(page, code);
    for (const [char, code] of PT_ACCENTS) {
      const pixels = glyphs.get(char);
      if (!pixels) {
        throw new Error(
          `Custom font is missing Portuguese glyph ${JSON.stringify(char)}.`
        );
      }
      paintGlyph(page, code, pixels);
    }
  }

  const compressed = compressLzss(page);
  if (compressed.length > SY0_SECTION1_SIZE) {
    throw new Error(
      `Custom font data is too large for SYS/SY0.BIN section 1 (${compressed.length} > ${SY0_SECTION1_SIZE} bytes).`
    );
  }
  const newSection = new Uint8Array(SY0_SECTION1_SIZE);
  newSection.set(originalSection);
  newSection.set(compressed, 0);
  if (!bytesEqual(decompressLzss(newSection, SY0_PAGE_SIZE), page)) {
    throw new Error("Internal error: custom font LZSS round trip failed.");
  }
  return newSection;
}

const fontLoadPromises = new Map();
const glyphMapPromises = new Map();

export function getFontWeights(font) {
  if (Array.isArray(font.weights) && font.weights.length) return font.weights;
  return [font.weight || 400];
}

function normalizeFontWeight(font, weight) {
  const fallback = font.weight || 400;
  if (weight === null || weight === undefined || weight === "") return fallback;
  const numeric = Number(weight);
  return getFontWeights(font).includes(numeric) ? numeric : fallback;
}

function normalizeFontSize(size) {
  if (size === null || size === undefined || size === "") return null;
  const numeric = Number(size);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(
    FONT_SIZE_MIN,
    Math.min(FONT_SIZE_MAX, Math.round(numeric))
  );
}

function fontCssUrl(font, weight) {
  const family = font.family
    .trim()
    .split(/\s+/)
    .map((part) => encodeURIComponent(part))
    .join("+");
  const axis = weight === 400 ? "" : `:wght@${weight}`;
  return `https://fonts.googleapis.com/css2?family=${family}${axis}&display=swap`;
}

function fontCss(font, size, weight = font.weight || 400) {
  return `${weight} ${size}px "${font.family}", sans-serif`;
}

export function loadGoogleFont(font, weight = font.weight || 400) {
  const resolvedWeight = normalizeFontWeight(font, weight);
  const key = `${font.id}:${resolvedWeight}`;
  if (fontLoadPromises.has(key)) return fontLoadPromises.get(key);
  const promise = (async () => {
    if (typeof document === "undefined") {
      throw new Error("Google Fonts can only be loaded in a browser.");
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = fontCssUrl(font, resolvedWeight);
    link.dataset.customFont = `${font.id}:${resolvedWeight}`;
    const loaded = new Promise((resolve, reject) => {
      link.onload = () => resolve();
      link.onerror = () =>
        reject(
          new Error(
            `Could not load ${font.name} (${resolvedWeight}) from Google Fonts. Check your internet connection and try again.`
          )
        );
    });
    document.head.appendChild(link);
    try {
      await loaded;
    } catch (err) {
      link.remove();
      throw err;
    }
    const css = fontCss(font, 16, resolvedWeight);
    const faces = await document.fonts.load(css, ALL_CHARS_TEXT);
    if (!faces.length || !document.fonts.check(css, ALL_CHARS_TEXT)) {
      link.remove();
      throw new Error(
        `Could not load ${font.name} (${resolvedWeight}) from Google Fonts. Check your internet connection and try again.`
      );
    }
    return true;
  })();
  fontLoadPromises.set(key, promise);
  promise.catch(() => fontLoadPromises.delete(key));
  return promise;
}

function renderGlyphMap(font, language, weight, fontSizeOverride) {
  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  const referenceSize = 64;
  measureCtx.font = fontCss(font, referenceSize, weight);

  let maxAscent = 0;
  let maxDescent = 0;
  for (const char of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") {
    const metrics = measureCtx.measureText(char);
    if (metrics.actualBoundingBoxAscent > maxAscent) {
      maxAscent = metrics.actualBoundingBoxAscent;
    }
  }
  for (const char of "abcdefghijklmnopqrstuvwxyz") {
    const metrics = measureCtx.measureText(char);
    if (metrics.actualBoundingBoxDescent > maxDescent) {
      maxDescent = metrics.actualBoundingBoxDescent;
    }
  }
  const ascentRatio = maxAscent / referenceSize || 0.75;
  const descentRatio = maxDescent / referenceSize;
  const heightLimit = 9.6 / ascentRatio;
  const descentLimit =
    descentRatio > 0 ? 3.1 / descentRatio : Number.POSITIVE_INFINITY;
  const autoFontSize = Math.max(
    FONT_SIZE_MIN,
    Math.min(
      FONT_SIZE_MAX,
      Math.floor(Math.min(heightLimit, descentLimit))
    )
  );
  const fontSize = fontSizeOverride ?? autoFontSize;
  const baseline = 10;

  const canvas = document.createElement("canvas");
  canvas.width = CELL_WIDTH;
  canvas.height = CELL_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  measureCtx.font = fontCss(font, fontSize, weight);

  const glyphs = new Map();
  const chars = language === "pt" ? ALL_CHARS : ASCII_CHARS;
  for (const char of chars) {
    // Keep the retail 0x40 symbol instead of rasterizing the Google Font '@'.
    if (char === "@") {
      glyphs.set(char, RETAIL_GLYPH_40);
      continue;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, CELL_WIDTH, CELL_HEIGHT);
    ctx.font = fontCss(font, fontSize, weight);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#fff";

    const metrics = measureCtx.measureText(char);
    const left = metrics.actualBoundingBoxLeft;
    const right = metrics.actualBoundingBoxRight;
    const ascent = metrics.actualBoundingBoxAscent;
    const descent = metrics.actualBoundingBoxDescent;
    const inkWidth = left + right;
    const pixels = new Uint8Array(CELL_WIDTH * CELL_HEIGHT);
    if (inkWidth > 0.01) {
      const scaleX = inkWidth > MAX_INK_WIDTH ? MAX_INK_WIDTH / inkWidth : 1;
      let scaleY = 1;
      if (ascent > 10.1) scaleY = Math.min(scaleY, 10.1 / ascent);
      if (descent > 3.1) scaleY = Math.min(scaleY, 3.1 / descent);
      const originX = (CELL_ADVANCE - inkWidth * scaleX) / 2 + left * scaleX;
      if (scaleX === 1 && scaleY === 1) {
        const x = Math.max(0, Math.min(CELL_WIDTH, Math.round(originX)));
        ctx.fillText(char, x, baseline);
      } else {
        ctx.save();
        ctx.translate(originX, baseline);
        ctx.scale(scaleX, scaleY);
        ctx.fillText(char, 0, 0);
        ctx.restore();
      }
      const image = ctx.getImageData(0, 0, CELL_WIDTH, CELL_HEIGHT).data;
      for (let dy = 0; dy < CELL_HEIGHT; dy++) {
        for (let dx = 0; dx < CELL_ADVANCE; dx++) {
          if (image[(dy * CELL_WIDTH + dx) * 4 + 3] >= GLYPH_THRESHOLD) {
            pixels[dy * CELL_WIDTH + dx] = 1;
          }
        }
      }
    }
    glyphs.set(char, pixels);
  }
  return glyphs;
}

export function loadGlyphMap(font, language = "en", options = {}) {
  const weight = normalizeFontWeight(font, options.weight);
  const size = normalizeFontSize(options.size);
  const key = `${font.id}:${language}:${weight}:${size === null ? "auto" : size}`;
  if (glyphMapPromises.has(key)) return glyphMapPromises.get(key);
  const promise = (async () => {
    await loadGoogleFont(font, weight);
    return renderGlyphMap(font, language, weight, size);
  })();
  glyphMapPromises.set(key, promise);
  promise.catch(() => glyphMapPromises.delete(key));
  return promise;
}

export function drawFontPreview(canvas, glyphs, lines) {
  const textLines = Array.isArray(lines) ? lines : [String(lines)];
  const advanceFor = (char) => (char === " " ? 6 : CELL_ADVANCE);
  let maxWidth = 1;
  for (const line of textLines) {
    let width = 0;
    for (const char of line) width += advanceFor(char);
    if (width > maxWidth) maxWidth = width;
  }
  const width = maxWidth + PREVIEW_PADDING * 2;
  const height =
    textLines.length * CELL_HEIGHT +
    Math.max(0, textLines.length - 1) * PREVIEW_LINE_GAP +
    PREVIEW_PADDING * 2;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(width, height);
  const data = image.data;
  textLines.forEach((line, lineIndex) => {
    let cursor = PREVIEW_PADDING;
    const top = PREVIEW_PADDING + lineIndex * (CELL_HEIGHT + PREVIEW_LINE_GAP);
    for (const char of line) {
      if (char === " ") {
        cursor += 6;
        continue;
      }
      const pixels = glyphs.get(char);
      if (pixels) {
        for (let dy = 0; dy < CELL_HEIGHT; dy++) {
          for (let dx = 0; dx < CELL_ADVANCE; dx++) {
            if (!pixels[dy * CELL_WIDTH + dx]) continue;
            const x = cursor + dx;
            if (x < 0 || x >= width) continue;
            const y = top + dy;
            if (y < 0 || y >= height) continue;
            const index = (y * width + x) * 4;
            data[index] = 229;
            data[index + 1] = 236;
            data[index + 2] = 255;
            data[index + 3] = 255;
          }
        }
      }
      cursor += CELL_ADVANCE;
    }
  });
  ctx.putImageData(image, 0, 0);
}
