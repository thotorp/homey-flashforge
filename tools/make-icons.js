'use strict';

// Builds the app and driver images without external dependencies. The motif is
// the printer as drawn in FlashPrint, placed on a dark background with an orange
// light strip underneath: enough contrast for the dark machine to stand out from
// the background in both the light and dark Homey app.
//
//   App:     250x175, 500x350, 1000x700
//   Driver:   75x75,  500x500, 1000x1000
//
// Run: node tools/make-icons.js

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const KILDE = path.join(__dirname, '..', 'assets/source/adventurer4.png');
const AKSENT = [0xf4, 0x7b, 0x20];   // brandColor #F47B20
const TOPP = [0x33, 0x38, 0x3d];
const BUNN = [0x14, 0x17, 0x1a];

// ------------------------------------------------------------------ PNG out
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolor
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ PNG in
/** Reads an 8-bit RGBA PNG without interlacing, like the one FlashPrint uses. */
function decodePng(buf) {
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const dybde = buf[24];
  const type = buf[25];
  if (dybde !== 8 || type !== 6) throw new Error(`Only 8-bit RGBA is supported, got depth ${dybde} type ${type}`);
  if (buf[28] !== 0) throw new Error('Interlaced PNG is not supported');

  const biter = [];
  let o = 8;
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const t = buf.toString('latin1', o + 4, o + 8);
    if (t === 'IDAT') biter.push(buf.subarray(o + 8, o + 8 + len));
    if (t === 'IEND') break;
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(biter));

  const bpp = 4;
  const linje = w * bpp;
  const ut = Buffer.alloc(h * linje);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (linje + 1)];
    const inn = raw.subarray(y * (linje + 1) + 1, y * (linje + 1) + 1 + linje);
    const rad = ut.subarray(y * linje, (y + 1) * linje);
    const over = y > 0 ? ut.subarray((y - 1) * linje, y * linje) : null;

    for (let x = 0; x < linje; x++) {
      const a = x >= bpp ? rad[x - bpp] : 0;
      const b = over ? over[x] : 0;
      const c = over && x >= bpp ? over[x - bpp] : 0;
      let v = inn[x];
      switch (filter) {
        case 0: break;
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`Unknown filter ${filter}`);
      }
      rad[x] = v & 0xff;
    }
  }
  return { width: w, height: h, data: ut };
}

// ---------------------------------------------------------------- drawing
/** Bilinear lookup in the source image, with alpha. */
function sample(img, u, v) {
  const x = Math.max(0, Math.min(img.width - 1.001, u));
  const y = Math.max(0, Math.min(img.height - 1.001, v));
  const x0 = Math.floor(x); const y0 = Math.floor(y);
  const fx = x - x0; const fy = y - y0;
  const ut = [0, 0, 0, 0];
  for (const [dx, dy, vekt] of [
    [0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy], [1, 1, fx * fy],
  ]) {
    const i = ((y0 + dy) * img.width + (x0 + dx)) * 4;
    for (let k = 0; k < 4; k++) ut[k] += img.data[i + k] * vekt;
  }
  return ut;
}

function komponer(w, h, kilde, { dekning, senterY }) {
  const buf = Buffer.alloc(w * h * 3);

  // The printer is scaled to cover a given share of the shortest edge, and
  // centred slightly above the middle so that the light strip below fits.
  const maalBredde = w * dekning;
  const maalHoyde = h * dekning * (h > w ? 0.75 : 1);
  const skala = Math.min(maalBredde / kilde.width, maalHoyde / kilde.height);
  const bw = kilde.width * skala;
  const bh = kilde.height * skala;
  const bx = (w - bw) / 2;
  const by = h * senterY - bh / 2;

  // The light strip: a soft orange glow just below the machine.
  const stripeY = by + bh + h * 0.035;
  const stripeBredde = bw * 0.62;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = y / (h - 1);
      let r = TOPP[0] + (BUNN[0] - TOPP[0]) * t;
      let g = TOPP[1] + (BUNN[1] - TOPP[1]) * t;
      let b = TOPP[2] + (BUNN[2] - TOPP[2]) * t;

      // Glow
      const dx = (x - w / 2) / (stripeBredde / 2);
      const dy = (y - stripeY) / (h * 0.045);
      const glod = Math.exp(-(dx * dx * 1.6 + dy * dy * 3.0));
      r += (AKSENT[0] - r) * glod * 0.85;
      g += (AKSENT[1] - g) * glod * 0.85;
      b += (AKSENT[2] - b) * glod * 0.85;

      // The printer, with 2x2 supersampling so the edges do not stair-step.
      let sr = 0; let sg = 0; let sb = 0; let sa = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const u = (x + ox - bx) / skala;
          const v = (y + oy - by) / skala;
          if (u < 0 || v < 0 || u >= kilde.width || v >= kilde.height) continue;
          const [cr, cg, cb, ca] = sample(kilde, u, v);
          const a = ca / 255;
          sr += cr * a; sg += cg * a; sb += cb * a; sa += a;
        }
      }
      if (sa > 0) {
        const a = sa / 4;
        const nr = sr / sa; const ng = sg / sa; const nb = sb / sa;
        r += (nr - r) * a; g += (ng - g) * a; b += (nb - b) * a;
      }

      const i = (y * w + x) * 3;
      buf[i] = Math.round(Math.max(0, Math.min(255, r)));
      buf[i + 1] = Math.round(Math.max(0, Math.min(255, g)));
      buf[i + 2] = Math.round(Math.max(0, Math.min(255, b)));
    }
  }
  return buf;
}

// ---------------------------------------------------------------- run
const kilde = decodePng(fs.readFileSync(KILDE));

const jobber = [
  ['assets/images/small.png', 250, 175, { dekning: 0.76, senterY: 0.44 }],
  ['assets/images/large.png', 500, 350, { dekning: 0.76, senterY: 0.44 }],
  ['assets/images/xlarge.png', 1000, 700, { dekning: 0.76, senterY: 0.44 }],
  ['drivers/adventurer/assets/images/small.png', 75, 75, { dekning: 0.9, senterY: 0.46 }],
  ['drivers/adventurer/assets/images/large.png', 500, 500, { dekning: 0.9, senterY: 0.46 }],
  ['drivers/adventurer/assets/images/xlarge.png', 1000, 1000, { dekning: 0.9, senterY: 0.46 }],
];

for (const [rel, w, h, opt] of jobber) {
  const ut = path.join(__dirname, '..', rel);
  fs.mkdirSync(path.dirname(ut), { recursive: true });
  fs.writeFileSync(ut, encodePng(w, h, komponer(w, h, kilde, opt)));
  console.log(`${rel}  ${w}x${h}`);
}
