// 生成市场图标：512x512 PNG，蓝底圆角方块 + 白色锚形。
// 纯 Node（zlib 内置），无第三方依赖，4x4 超采样抗锯齿。
//
// 用法：node scripts/make-icon.js
// 产出：vscode-extension/media/icon-marketplace.png 与仓库根 icon.png（同一份）。

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const S = 512;
const SAMPLES = 4;

// ---------- 基础图形距离 ----------
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}
function sdSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const apx = px - ax, apy = py - ay;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / (abx * abx + aby * aby)));
  return Math.hypot(apx - abx * t, apy - aby * t);
}

// ---------- 锚形几何（像素坐标） ----------
const cx = S / 2;
const arcY = 332, arcR = 90, arcW = 23;
const ringY = 122, ringR = 48, ringW = 15;
// 锚杆一直延伸到底弧的弧冠内沿，避免杆和弧之间出现断口
const stemTop = ringY + ringR;
const stemEnd = arcY + arcR - arcW / 2;
const stockY = 176, stockHalf = 66, stockW = 23;

function anchorCoverage(px, py) {
  if (Math.abs(sdCircle(px, py, cx, ringY, ringR)) - ringW <= 0) return 1;
  if (sdSegment(px, py, cx, stemTop, cx, stemEnd) - stockW / 2 <= 0) return 1;
  if (sdSegment(px, py, cx - stockHalf, stockY, cx + stockHalf, stockY) - stockW / 2 <= 0) return 1;
  if (py >= arcY) {
    if (Math.abs(sdCircle(px, py, cx, arcY, arcR)) - arcW <= 0) return 1;
  }
  return 0;
}

function bgCoverage(px, py) {
  const m = 40;
  return sdRoundRect(px, py, cx, cx, S / 2 - m, S / 2 - m, 96) <= 0 ? 1 : 0;
}

// 背景渐变：#3b82f6 -> #1d4ed8
function colorAt(y) {
  const t = Math.max(0, Math.min(1, (y - 40) / (S - 80)));
  const r = Math.round(59 + (29 - 59) * t);
  const g = Math.round(130 + (78 - 130) * t);
  const b = Math.round(246 + (216 - 246) * t);
  return [r, g, b];
}

// ---------- 渲染 RGBA ----------
const buf = Buffer.alloc(S * S * 4);
const n = SAMPLES * SAMPLES;
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const px = x + (sx + 0.5) / SAMPLES;
        const py = y + (sy + 0.5) / SAMPLES;
        if (bgCoverage(px, py)) {
          bg++;
          if (anchorCoverage(px, py)) fg++;
        }
      }
    }
    const aBg = bg / n, aFg = fg / n;
    const c = colorAt(y);
    const R = Math.round(c[0] + (255 - c[0]) * aFg);
    const G = Math.round(c[1] + (255 - c[1]) * aFg);
    const B = Math.round(c[2] + (255 - c[2]) * aFg);
    const idx = (y * S + x) * 4;
    buf[idx] = R; buf[idx + 1] = G; buf[idx + 2] = B; buf[idx + 3] = Math.round(aBg * 255);
  }
}

// ---------- PNG 编码 ----------
let crcTable;
function crc32(b) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < b.length; i++) crc = crcTable[(crc ^ b[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(buf, w, h) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8bit, RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    buf.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

const png = encodePng(buf, S, S);
const extDir = path.join(__dirname, '..');
const outMarket = path.join(extDir, 'media', 'icon-marketplace.png');
const outRoot = path.join(extDir, '..', 'icon.png');
fs.writeFileSync(outMarket, png);
fs.writeFileSync(outRoot, png);
console.log('wrote', outMarket, png.length, 'bytes');
console.log('wrote', outRoot, png.length, 'bytes');
