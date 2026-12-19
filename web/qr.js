// QR codes, drawn in the page so what's in them is never sent to a QR service. Text as bytes, error
// correction level M, versions 1 to 20 (up to 666 bytes). Follows ISO/IEC 18004.
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]; // error-correction bytes per block
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
const rawBits = v => { let n = (16 * v + 128) * v + 64; if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; } return n; };
export const capacity = v => (rawBits(v) >> 3) - ECC[v] * BLOCKS[v] - (v < 10 ? 2 : 3);

const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
const generator = n => { const g = new Uint8Array(n); g[n - 1] = 1; let r = 1; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { g[j] = mul(g[j], r); if (j + 1 < n) g[j] ^= g[j + 1]; } r = mul(r, 2); } return g; };
const remainder = (data, g) => { const r = [...g].map(() => 0); for (const b of data) { const f = b ^ r.shift(); r.push(0); g.forEach((c, i) => { r[i] ^= mul(c, f); }); } return r; };

// Returns the code as rows of true (dark) and false.
export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  let v = 1; while (v <= 20 && capacity(v) < bytes.length) v++;
  if (v > 20) throw new Error("Too long for a QR code");
  // the data: mode, length, bytes, padding
  const bits = [], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
  const room = ((rawBits(v) >> 3) - ECC[v] * BLOCKS[v]) * 8;
  put(0, Math.min(4, room - bits.length)); put(0, (8 - bits.length % 8) % 8);
  for (let p = 0xec; bits.length < room; p ^= 0xec ^ 0x11) put(p, 8);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  // split into blocks, add error correction, interleave
  const nb = BLOCKS[v], raw = rawBits(v) >> 3, short = nb - raw % nb, len = Math.floor(raw / nb) - ECC[v], g = generator(ECC[v]), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) { const d = data.slice(k, k += len + (i < short ? 0 : 1)); blocks.push({ d, e: remainder(d, g) }); }
  const all = [];
  for (let i = 0; i <= len; i++) for (const b of blocks) if (i < b.d.length) all.push(b.d[i]);
  for (let i = 0; i < ECC[v]; i++) for (const b of blocks) all.push(b.e[i]);

  const n = v * 4 + 17, m = Array.from({ length: n }, () => Array(n).fill(false)), fixed = Array.from({ length: n }, () => Array(n).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = !!on; fixed[y][x] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  if (v > 1) {
    const k = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (k * 2 - 2)) * 2, at = [6];
    for (let p = n - 7; at.length < k; p -= step) at.splice(1, 0, p);
    at.forEach((cx, i) => at.forEach((cy, j) => { if ((i === 0 && j === 0) || (i === 0 && j === k - 1) || (i === k - 1 && j === 0)) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1); }));
  }
  if (v > 6) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const b = v << 12 | r; for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, c = Math.floor(i / 3), on = (b >>> i) & 1; set(a, c, on); set(c, a, on); } }
  const format = mask => {
    let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); // level M is 00, so the data is just the mask
    const b = (mask << 10 | r) ^ 0x5412, on = i => (b >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, on(i));
    set(8, 7, on(6)); set(8, 8, on(7)); set(7, 8, on(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, on(i));
    set(8, n - 8, 1);
  };
  format(0);
  for (let right = n - 1, i = 0; right >= 1; right -= 2) { // up and down in pairs of columns
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = !!((all[i >>> 3] >>> (7 - (i & 7))) & 1); i++; }
    }
  }
  const MASK = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
  const flip = k => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASK[k](x, y) === 0) m[y][x] = !m[y][x]; };
  const score = () => { // long runs, solid squares and finder look-alikes make a code harder to scan
    let s = 0, dark = 0;
    for (let a = 0; a < n; a++) for (const at of [i => m[a][i], i => m[i][a]]) {
      let line = ""; for (let i = 0; i < n; i++) line += at(i) ? 1 : 0;
      for (const r of line.match(/0+|1+/g)) if (r.length >= 5) s += r.length - 2;
      s += 40 * (line.match(/(?=00001011101|10111010000)/g) || []).length;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (m[y][x]) dark++; if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) s += 3; }
    return s + Math.floor(Math.abs(dark / n / n - 0.5) * 20) * 10;
  };
  let best = 0, low = Infinity;
  for (let k = 0; k < 8; k++) { flip(k); format(k); const s = score(); if (s < low) { low = s; best = k; } flip(k); }
  flip(best); format(best);
  return m;
}
// Always dark on white with its quiet border, in both themes: many scanners can't read light on dark.
export function qrSvg(text, label) {
  const m = qr(text), n = m.length + 8; let d = "";
  m.forEach((r, y) => r.forEach((on, x) => { if (on) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
}
