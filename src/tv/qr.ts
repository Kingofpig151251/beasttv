/**
 * 零依賴、純本地 QR Code 生成器（回傳模組矩陣同 SVG 字串）。
 *
 * 規格：QR Model 2、Byte mode（UTF-8）、Error Correction Level M、Version 1–10。
 * 唔需要外網、Canvas、字型或任何套件；只靠純數學（Reed–Solomon over GF(256)、
 * BCH 格式／版本資訊、8 種遮罩 penalty 計分）就可以喺離線環境畫出可掃 QR。
 *
 * Version 1–10 / EC M 嘅 Byte mode 容量：14、26、42、62、84、106、122、152、180、213 bytes，
 * 足夠編碼 `http://192.168.151.102:8787/control` 呢類區網控制網址。
 */

export type QrEcLevel = "M";

export interface QrMatrix {
  version: number;
  size: number;
  ecLevel: QrEcLevel;
  /** size × size；true = 深色模組（未計 quiet zone）。 */
  modules: boolean[][];
  /** 原本輸入文字（非字串會正規化為空字串）。 */
  text: string;
}

export interface QrSvgOptions {
  /** 四周留白模組數，預設 4（QR 規格建議）。 */
  quietZone?: number;
  className?: string;
  /** SVG aria-label／輪廓描述，預設 "QR code"。 */
  title?: string;
  darkColor?: string;
  lightColor?: string;
}

interface QrVersionSpec {
  version: number;
  ecPerBlock: number;
  /** [區塊數, 每區塊資料碼字數]；Version 8+ 有兩個群組。 */
  groups: readonly (readonly [number, number])[];
  /** 定位圖案中心座標（0-based）。 */
  alignment: readonly number[];
}

const QR_VERSIONS: readonly QrVersionSpec[] = [
  { version: 1, ecPerBlock: 10, groups: [[1, 16]], alignment: [] },
  { version: 2, ecPerBlock: 16, groups: [[1, 28]], alignment: [6, 18] },
  { version: 3, ecPerBlock: 26, groups: [[1, 44]], alignment: [6, 22] },
  { version: 4, ecPerBlock: 18, groups: [[2, 32]], alignment: [6, 26] },
  { version: 5, ecPerBlock: 24, groups: [[2, 43]], alignment: [6, 30] },
  { version: 6, ecPerBlock: 16, groups: [[4, 27]], alignment: [6, 34] },
  { version: 7, ecPerBlock: 18, groups: [[4, 31]], alignment: [6, 22, 38] },
  { version: 8, ecPerBlock: 22, groups: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { version: 9, ecPerBlock: 22, groups: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { version: 10, ecPerBlock: 26, groups: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
];

export const QR_EC_LEVEL: QrEcLevel = "M";
export const QR_MAX_VERSION = QR_VERSIONS.length;
export const QR_DEFAULT_QUIET_ZONE = 4;

function qrDataCodewords(spec: QrVersionSpec): number {
  let total = 0;
  for (const [count, dataWords] of spec.groups) total += count * dataWords;
  return total;
}

function qrCountBits(version: number): number {
  // Byte mode 字元計數器：Version 1–9 用 8 bits，Version 10–26 用 16 bits。
  return version <= 9 ? 8 : 16;
}

/** 指定版本（EC M / Byte mode）最多可裝幾多個 UTF-8 bytes。 */
export function qrByteCapacity(version = QR_MAX_VERSION): number {
  const spec = QR_VERSIONS.find((entry) => entry.version === version);
  if (!spec) return 0;
  const availableBits = qrDataCodewords(spec) * 8 - 4 - qrCountBits(version);
  return Math.max(0, Math.floor(availableBits / 8));
}

export const QR_MAX_BYTES = qrByteCapacity(QR_MAX_VERSION);

/** 將字串轉 UTF-8 bytes（唔靠 TextEncoder，任何 JS 環境都行）。 */
function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return out;
}

function appendBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
}

/* ---------- Reed–Solomon over GF(256)，primitive polynomial 0x11D ---------- */

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = (byte ^ result[0]!) & 0xff;
    result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i += 1) {
      result[i]! ^= gfMultiply(divisor[i]!, factor);
    }
  }
  return result;
}

function pickVersion(byteLength: number): QrVersionSpec | null {
  for (const spec of QR_VERSIONS) {
    const capacityBits = qrDataCodewords(spec) * 8;
    const neededBits = 4 + qrCountBits(spec.version) + byteLength * 8;
    if (neededBits <= capacityBits) return spec;
  }
  return null;
}

function buildDataCodewords(spec: QrVersionSpec, bytes: readonly number[]): number[] {
  const capacityBits = qrDataCodewords(spec) * 8;
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4); // Byte mode indicator
  appendBits(bits, bytes.length, qrCountBits(spec.version));
  for (const byte of bytes) appendBits(bits, byte, 8);
  const terminator = Math.min(4, Math.max(0, capacityBits - bits.length));
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let word = 0;
    for (let j = 0; j < 8; j += 1) word = (word << 1) | (bits[i + j] ?? 0);
    words.push(word);
  }
  for (let pad = 0; words.length < qrDataCodewords(spec); pad += 1) {
    words.push(pad % 2 === 0 ? 0xec : 0x11);
  }
  return words;
}

function interleaveWithEc(spec: QrVersionSpec, dataWords: readonly number[]): number[] {
  const divisor = rsDivisor(spec.ecPerBlock);
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const [count, wordsPerBlock] of spec.groups) {
    for (let i = 0; i < count; i += 1) {
      const block = dataWords.slice(offset, offset + wordsPerBlock);
      offset += wordsPerBlock;
      dataBlocks.push(block);
      ecBlocks.push(rsRemainder(block, divisor));
    }
  }
  const out: number[] = [];
  const longest = Math.max(0, ...dataBlocks.map((block) => block.length));
  for (let i = 0; i < longest; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i]!);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) out.push(block[i]!);
  }
  return out;
}

/* ---------- QR 矩陣 ---------- */

function formatBits(mask: number): number {
  // EC M 指示位 = 00；5-bit 資料 + 10-bit BCH(15,5)，再 XOR 0x5412。
  const data = mask & 0b111;
  let rem = data;
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function formatPlacements(size: number, bits: number): Array<[number, number, boolean]> {
  const out: Array<[number, number, boolean]> = [];
  const bit = (index: number) => ((bits >>> index) & 1) !== 0;
  const push = (x: number, y: number, index: number) => out.push([x, y, bit(index)]);
  for (let i = 0; i <= 5; i += 1) push(i, 8, i);
  push(7, 8, 6);
  push(8, 8, 7);
  push(8, 7, 8);
  for (let i = 9; i < 15; i += 1) push(8, 14 - i, i);
  for (let i = 0; i < 8; i += 1) push(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i += 1) push(8, size - 15 + i, i);
  out.push([8, size - 8, true]); // dark module
  return out;
}

function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0;
  }
}

function penaltyScore(modules: readonly boolean[][], size: number): number {
  let penalty = 0;
  // N1：同一行／列連續 ≥5 個同色模組
  for (let y = 0; y < size; y += 1) {
    let run = 1;
    for (let x = 1; x < size; x += 1) {
      if (modules[y]![x] === modules[y]![x - 1]) {
        run += 1;
      } else {
        if (run >= 5) penalty += 3 + run - 5;
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + run - 5;
  }
  for (let x = 0; x < size; x += 1) {
    let run = 1;
    for (let y = 1; y < size; y += 1) {
      if (modules[y]![x] === modules[y - 1]![x]) {
        run += 1;
      } else {
        if (run >= 5) penalty += 3 + run - 5;
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + run - 5;
  }
  // N2：2×2 同色方塊
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y]![x];
      if (
        modules[y]![x + 1] === color
        && modules[y + 1]![x] === color
        && modules[y + 1]![x + 1] === color
      ) {
        penalty += 3;
      }
    }
  }
  // N3：1:1:3:1:1 finder-like 圖案（前後 4 個淺色）
  const patternA = "10111010000";
  const patternB = "00001011101";
  for (let y = 0; y < size; y += 1) {
    let row = "";
    for (let x = 0; x < size; x += 1) row += modules[y]![x] ? "1" : "0";
    for (let i = 0; i + 11 <= size; i += 1) {
      const window = row.slice(i, i + 11);
      if (window === patternA || window === patternB) penalty += 40;
    }
  }
  for (let x = 0; x < size; x += 1) {
    let col = "";
    for (let y = 0; y < size; y += 1) col += modules[y]![x] ? "1" : "0";
    for (let i = 0; i + 11 <= size; i += 1) {
      const window = col.slice(i, i + 11);
      if (window === patternA || window === patternB) penalty += 40;
    }
  }
  // N4：深色比例偏離 50%
  let dark = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) if (modules[y]![x]) dark += 1;
  }
  const percent = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return penalty;
}

/**
 * 將文字編碼成 QR 模組矩陣（Byte mode / EC M）。
 * 空字串會編碼成零長度 payload（version 1）；超過 213 bytes 會拋 RangeError。
 */
export function encodeQrMatrix(text: string): QrMatrix {
  const input = typeof text === "string" ? text : String(text ?? "");
  const bytes = utf8Bytes(input);
  const spec = pickVersion(bytes.length);
  if (!spec) {
    throw new RangeError(`QR payload too long: ${bytes.length} bytes (max ${QR_MAX_BYTES})`);
  }
  const dataWords = buildDataCodewords(spec, bytes);
  const codewords = interleaveWithEc(spec, dataWords);
  const size = spec.version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  const setFunction = (x: number, y: number, dark: boolean): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y]![x] = dark;
    isFunction[y]![x] = true;
  };

  // Finder patterns + separators（中心 (3,3)、(size-4,3)、(3,size-4)，連外圍一圈白邊）
  const drawFinder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Timing patterns（第 6 行／第 6 列）
  for (let i = 8; i < size - 8; i += 1) {
    setFunction(i, 6, i % 2 === 0);
    setFunction(6, i, i % 2 === 0);
  }

  // Alignment patterns（避開三個 finder 角落）
  const centers = spec.alignment;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if (
        (i === 0 && j === 0)
        || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      const cy = centers[i]!;
      const cx = centers[j]!;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Version information（Version 7+）
  if (spec.version >= 7) {
    const bits = versionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }

  // 預留格式資訊位置（先用 mask 0 佔位；之後每個候選 mask 會覆寫）
  const placeholder = formatPlacements(size, formatBits(0));
  for (const [x, y, dark] of placeholder) setFunction(x, y, dark);

  // 資料位元：由右下角開始、兩柱一組蛇形向上／落，跳過 function 模組同第 6 列
  const totalDataBits = codewords.length * 8;
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upwards = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upwards ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (isFunction[y]![x]) continue;
        let dark = false;
        if (bitIndex < totalDataBits) {
          const word = codewords[bitIndex >>> 3] ?? 0;
          dark = ((word >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex += 1;
        }
        modules[y]![x] = dark;
      }
    }
  }

  // 8 個候選遮罩：只反轉資料模組、寫入對應格式資訊，揀 penalty 最低嘅
  let best: boolean[][] | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row) => row.slice());
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!isFunction[y]![x] && maskBit(mask, x, y)) candidate[y]![x] = !candidate[y]![x];
      }
    }
    for (const [x, y, dark] of formatPlacements(size, formatBits(mask))) candidate[y]![x] = dark;
    const score = penaltyScore(candidate, size);
    if (score < bestPenalty) {
      bestPenalty = score;
      best = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    ecLevel: QR_EC_LEVEL,
    modules: best ?? modules,
    text: input,
  };
}

function escapeAttribute(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

/**
 * 產生純向量 QR Code SVG 字串（包含 quiet zone 同白底，無外鏈、無腳本）。
 * 空字串會照樣畫出有效 SVG（零長度 payload）；太長（>213 bytes）會拋 RangeError。
 */
export function renderQrSvg(text: string, options: QrSvgOptions = {}): string {
  const matrix = encodeQrMatrix(text);
  const rawQuiet = options.quietZone;
  const quietZone = typeof rawQuiet === "number" && Number.isFinite(rawQuiet)
    ? Math.max(0, Math.min(16, Math.trunc(rawQuiet)))
    : QR_DEFAULT_QUIET_ZONE;
  const total = matrix.size + quietZone * 2;
  const commands: string[] = [];
  for (let y = 0; y < matrix.size; y += 1) {
    let x = 0;
    while (x < matrix.size) {
      if (!matrix.modules[y]![x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < matrix.size && matrix.modules[y]![x]) x += 1;
      const length = x - start;
      commands.push(`M${start + quietZone} ${y + quietZone}h${length}v1h-${length}z`);
    }
  }
  const className = options.className ? ` class="${escapeAttribute(options.className)}"` : "";
  const label = escapeAttribute(options.title ?? "QR code");
  const dark = escapeAttribute(options.darkColor ?? "#0B1020");
  const light = escapeAttribute(options.lightColor ?? "#FFFFFF");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}"${className} role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${light}"/><path d="${commands.join("")}" fill="${dark}"/></svg>`;
}
