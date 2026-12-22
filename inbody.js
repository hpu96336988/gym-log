// InBody 270 報告辨識：全程在手機上執行，照片不會上傳，也不需要任何外部模組。
// 1. 對齊：用 inbody270.png（報告上固定的印刷文字，白色 = 會變動的區域，忽略）找出照片裡報告的位置與透視
// 2. 比對：每個欄位的位置已知，逐格跟 digits270.png（報告字型的 0–9）比對
// 3. 驗算：所有欄位一起挑出最像、且滿足下列關係的組合
//    除脂體重 = 體重 − 體脂肪重；體脂率 = 體脂肪重 ÷ 體重；BMR = 370 + 21.6 × 除脂體重
const InBody = (() => {
  const TW = 1000, TH = 1414, S = 2; // 版面座標；比對時每單位 2 像素
  // 欄位：x = 第一位數（left）或最後一位數（right）的中心，y = 中心，dec = 小數位，n = 小數點前可能的位數，k = 字寬比例
  const FIELDS = {
    fat1: { right: 519, y: 302, dec: 1, n: [1, 2], blk: 'comp' }, w1: { right: 519, y: 333, dec: 1, n: [2, 3], blk: 'comp' },
    w2: { bar: 471, dec: 1, n: [2, 3], blk: 'bar1' }, smm: { bar: 513, dec: 1, n: [2], blk: 'bar1' }, fat2: { bar: 554, dec: 1, n: [1, 2], blk: 'bar1' },
    pbf: { bar: 734, dec: 1, n: [1, 2], blk: 'bar2' },
    ffm: { right: 837.5, y: 803, dec: 1, n: [2, 3], k: .92, blk: 'res' }, bmr: { right: 837.8, y: 828, dec: 0, n: [3, 4], k: .92, blk: 'res' },
  };
  const BLOCKS = { comp: [55, 185, 470, 350], bar1: [50, 395, 640, 580], bar2: [50, 615, 640, 755], res: [665, 760, 800, 910], score: [665, 185, 900, 330], head: [50, 60, 640, 100] };
  const r1 = x => Math.round(x * 10) / 10;

  /* ---------- 影像 ---------- */
  function gray(bmp, width) {
    const c = document.createElement('canvas'), k = width / bmp.width, w = c.width = Math.round(width), h = c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h);
    const p = g.getImageData(0, 0, w, h).data, d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) / 256;
    return { d, w, h };
  }
  function box({ d, w, h }, R) { // 區域平均
    const I = new Float64Array((w + 1) * (h + 1)), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0, r = 0; x < w; x++) { r += d[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + r; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - R), b = Math.min(w, x + R + 1), c = Math.max(0, y - R), e = Math.min(h, y + R + 1);
      o[y * w + x] = (I[e * (w + 1) + b] - I[c * (w + 1) + b] - I[e * (w + 1) + a] + I[c * (w + 1) + a]) / ((b - a) * (e - c));
    }
    return { d: o, w, h };
  }
  const ink = (g, R) => { const m = box(g, R).d; return { w: g.w, h: g.h, d: g.d.map((v, i) => Math.min(1, Math.max(0, 1 - v / (m[i] || 1)) * 2)) }; };
  function shrink(g, w2) { // 面積平均縮小；mask 一起處理
    const k = g.w / w2, h2 = Math.round(g.h / k), d = new Float32Array(w2 * h2), m = g.m && new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
      let s = 0, n = 0, q = 0;
      for (let v = Math.floor(y * k); v < Math.min(g.h, Math.ceil((y + 1) * k)); v++) for (let u = Math.floor(x * k); u < Math.min(g.w, Math.ceil((x + 1) * k)); u++) { s += g.d[v * g.w + u]; n++; if (m) q += g.m[v * g.w + u]; }
      d[y * w2 + x] = s / n; if (m) m[y * w2 + x] = q / n;
    }
    return { d, w: w2, h: h2, m };
  }
  const at = ({ d, w, h }, x, y) => {
    if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return NaN;
    const i = x | 0, j = y | 0, a = x - i, b = y - j, k = j * w + i;
    return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + w] * (1 - a) + d[k + w + 1] * a) * b;
  };
  const map = (H, x, y) => { const q = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / q, (H[3] * x + H[4] * y + H[5]) / q]; };
  function solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; if (Math.abs(A[i][i]) < 1e-12) return null;
      for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
    }
    for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
    return b;
  }

  let tmplP;
  const getTemplate = () => tmplP ||= (async () => {
    const im = new Image(); im.src = 'inbody270.png'; await im.decode();
    const g = gray(im, 500), m = new Float32Array(g.d.length);
    for (let i = 0; i < m.length; i++) { m[i] = g.d[i] > 253.5 ? 0 : 1; g.d[i] = m[i] ? g.d[i] / 254 : 0; }
    return { ...g, m };
  })().catch(e => { tmplP = null; throw e; });

  let glyphP;
  const getGlyphs = () => glyphP ||= (async () => {
    const im = new Image(); im.src = 'digits270.png'; await im.decode();
    const g = gray(im, 240), out = {};
    for (const k of [1, .92, .88]) out[k] = Array.from({ length: 10 }, (_, c) => { // 每個字 20×40 像素，去平均並正規化
      const w = Math.round(20 * k), d = new Float32Array(w * 40); let m = 0, q = 0;
      for (let y = 0; y < 40; y++) for (let x = 0; x < w; x++) m += d[y * w + x] = at(g, c * 24 + 2 + (x + .5) / k - .5, y + 4) || 0;
      m /= d.length; for (let i = 0; i < d.length; i++) q += (d[i] -= m) ** 2; q = Math.sqrt(q); return { w, d: d.map(v => v / q) };
    });
    return out;
  })().catch(e => { glyphP = null; throw e; });

  // H 把「版面座標 0..1（x/1000, y/1000）」轉成「照片座標 0..1（除以照片寬）」
  function ncc(T, I, H, pts) {
    let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (const i of pts) { const [u, v] = map(H, (i % T.w + .5) / T.w, ((i / T.w | 0) + .5) / T.w), z = at(I, u * I.w - .5, v * I.w - .5); if (z !== z) continue; const t = T.d[i]; n++; a += t; b += z; aa += t * t; bb += z * z; ab += t * z; }
    if (n < pts.length * .8) return -1;
    return (ab - a * b / n) / Math.sqrt((aa - a * a / n) * (bb - b * b / n) + 1e-9);
  }
  function refine(T, I, H, pts, iters, dof) {
    let best = H, bs = ncc(T, I, H, pts), lam = 1e-3;
    for (let it = 0; it < iters; it++) {
      const S = []; let n = 0, mt = 0, mz = 0;
      for (const i of pts) {
        const x = (i % T.w + .5) / T.w, y = ((i / T.w | 0) + .5) / T.w, q = best[6] * x + best[7] * y + 1, u = (best[0] * x + best[1] * y + best[2]) / q, v = (best[3] * x + best[4] * y + best[5]) / q;
        const X = u * I.w - .5, Y = v * I.w - .5, z = at(I, X, Y), gx = (at(I, X + 1, Y) - at(I, X - 1, Y)) / 2 * I.w, gy = (at(I, X, Y + 1) - at(I, X, Y - 1)) / 2 * I.w;
        if (z !== z || gx !== gx || gy !== gy) continue;
        S.push([T.d[i], z, gx / q, gy / q, x, y, u, v]); n++; mt += T.d[i]; mz += z;
      }
      if (n < 60) return [best, bs]; mt /= n; mz /= n;
      let st = 0, sz = 0; for (const s of S) { st += (s[0] - mt) ** 2; sz += (s[1] - mz) ** 2; } const k = Math.sqrt(st / (sz + 1e-9));
      const A = Array.from({ length: dof }, () => new Float64Array(dof)), b = new Float64Array(dof);
      for (const [t, z, gx, gy, x, y, u, v] of S) {
        const e = (t - mt) - k * (z - mz), w = 1 / (1 + (e / .15) ** 2), J = [gx * x, gx * y, gx, gy * x, gy * y, gy, -(gx * u + gy * v) * x, -(gx * u + gy * v) * y];
        for (let r = 0; r < dof; r++) { b[r] += w * J[r] * k * e; for (let c = 0; c <= r; c++) A[r][c] += w * J[r] * J[c] * k * k; }
      }
      for (let r = 0; r < dof; r++) for (let c = 0; c < r; c++) A[c][r] = A[r][c];
      for (let r = 0; r < dof; r++) A[r][r] *= 1 + lam;
      const dx = solve(A.map(r => [...r]), [...b]); if (!dx) break;
      const H2 = best.slice(); for (let r = 0; r < dof; r++) H2[r] += dx[r];
      const s2 = ncc(T, I, H2, pts);
      if (s2 > bs) { const gain = s2 - bs; best = H2; bs = s2; lam = Math.max(lam / 4, 1e-6); if (gain < 1e-5) break; } else { lam *= 8; if (lam > 1e3) break; }
    }
    return [best, bs];
  }
  const pick = (T, max) => { // 挑有筆畫與其周圍的點，少算空白
    const a = [], b = []; const s = box(T, 2).d;
    for (let i = 0; i < T.d.length; i++) if (T.m[i] > .99) (s[i] > .06 ? a : b).push(i);
    const th = (x, n) => x.filter((_, i) => i % Math.max(1, Math.ceil(x.length / n)) === 0);
    return [...th(a, max * .8), ...th(b, max * .2)];
  };
  function align(T5, bmp) {
    const full = ink(gray(bmp, 1000), 17), lv = {}, soft = (g, R) => ({ ...g, d: box(box(g, R), R).d });
    for (const w of [100, 200, 400]) lv[w] = [soft({ ...shrink(T5, w) }, 1), soft(shrink(full, w), 1)];
    const [T, I] = lv[100], pts = pick(T, 700), ar = bmp.height / bmp.width, cand = [];
    // 粗搜尋：位置、大小、旋轉
    for (let s = .55; s <= 1.13; s += .045) for (const deg of [-12, -8, -4, 0, 4, 8, 12]) {
      const c = Math.cos(deg * Math.PI / 180) * s, q = Math.sin(deg * Math.PI / 180) * s, cx = .5, cy = TH / TW / 2;
      let top = null;
      for (let ox = .5 - .24; ox <= .5 + .24; ox += .02) for (let oy = ar / 2 - .3; oy <= ar / 2 + .3; oy += .02) {
        const H = [c, -q, ox - c * cx + q * cy, q, c, oy - q * cx - c * cy, 0, 0], v = ncc(T, I, H, pts.coarse ||= pts.filter((_, i) => i % 3 === 0));
        if (!top || v > top[1]) top = [H, v];
      }
      cand.push(top);
    }
    cand.sort((a, b) => b[1] - a[1]);
    let best = null;
    for (const [H0] of cand.slice(0, 10)) { let r = refine(T, I, H0, pts, 25, 6); r = refine(T, I, r[0], pts, 25, 8); if (!best || r[1] > best[1]) best = r; }
    for (const [w, n] of [[200, 4000], [400, 9000]]) { const [t, i] = lv[w]; best = refine(t, i, best[0], pick(t, n), 30, 8); }
    // 紙張彎曲：每個區塊再各自微調位移
    const [t, i] = lv[400], shift = {};
    for (const [k, [x0, y0, x1, y1]] of Object.entries(BLOCKS)) {
      const f = t.w / TW, P = pick({ ...t, m: t.m.map((m, j) => { const x = j % t.w, y = j / t.w | 0; return x >= x0 * f && x < x1 * f && y >= y0 * f && y < y1 * f ? m : 0; }) }, 2500);
      let b = [0, 0, -1];
      const go = (cx, cy, R, st) => { for (let dx = -R; dx <= R; dx += st) for (let dy = -R; dy <= R; dy += st) { const X = cx + dx, Y = cy + dy, H = best[0], h = [H[0], H[1], H[2] + H[0] * X + H[1] * Y, H[3], H[4], H[5] + H[3] * X + H[4] * Y, H[6], H[7]]; const d = 1 + H[6] * X + H[7] * Y; const v = ncc(t, i, h.map(z => z / d), P) - Math.hypot(X, Y) * 2; if (v > b[2]) b = [X, Y, v]; } };
      go(0, 0, .016, .004); go(b[0], b[1], .003, .001);
      shift[k] = b;
    }
    return { H: best[0], score: best[1], shift };
  }

  // 依對齊結果取出一塊版面的「墨色圖」（每單位 S 像素，光線已拉平）
  function patch(G, A, x0, y0, x1, y1, blk) {
    const [dx, dy] = A.shift[blk], P = 16, w = Math.round((x1 - x0 + P * 2) * S), h = Math.round((y1 - y0 + P * 2) * S), d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [u, v] = map(A.H, (x0 - P + (x + .5) / S) / TW + dx, (y0 - P + (y + .5) / S) / TW + dy), z = at(G, u * G.w - .5, v * G.w - .5); d[y * w + x] = z === z ? z : 255; }
    const g = { d, w, h }, m = box(g, 14 * S).d, o = box({ w, h, d: d.map((v, i) => Math.sqrt(Math.max(0, 1 - v / (m[i] || 1) - .03))) }, 1); // 開根號讓淡的細筆畫（例如 4 的斜線）也算數
    return { ...o, x0: x0 - P, y0: y0 - P };
  }
  // 長條的終點（版面座標）
  function barEnd(q) {
    const { d, w, h } = q; let best = 0;
    for (let y = 20 * S; y < h - 16 * S; y++) { let gap = 0, end = 0, on = 0; for (let x = 16 * S; x < w; x++) { if (d[y * w + x] > .42) { on++; gap = 0; end = x; } else if (++gap > 5 * S) break; } if (on > (end - 16 * S) * .7 && end > best) best = end; }
    return q.x0 + best / S;
  }
  // 某一格最像哪個數字：在 (cx, cy) 附近 ±sx, ±sy 像素內找最高相似度，回傳 10 個分數與這格的墨色強度
  function scoreAt(q, gl, X, Y, c) {
    const { w: gw, d: gd } = gl[c], x0 = X - (gw >> 1), y0 = Y - 20; if (x0 < 0 || y0 < 0 || x0 + gw > q.w || y0 + 40 > q.h) return [-1, 0];
    let s = 0, ss = 0, st = 0; for (let y = 0; y < 40; y++) { let k = (y0 + y) * q.w + x0, j = y * gw; for (let x = 0; x < gw; x++) { const v = q.d[k + x]; s += v; ss += v * v; st += v * gd[j + x]; } }
    const va = Math.sqrt(Math.max(1e-9, ss - s * s / (gw * 40))); return [st / va, va];
  }
  function decode(q, F, gl, x, slackX) {
    const k = F.k || 1, cache = new Map();
    const sc = (X, Y) => { const key = Y * 4096 + X; let r = cache.get(key); if (!r) { r = [new Float32Array(10), 0]; for (let c = 0; c < 10; c++) { const [n, v] = scoreAt(q, gl, X, Y, c); r[0][c] = n; r[1] = v; } cache.set(key, r); } return r; };
    let best = null;
    for (const n of F.n) {
      let off = Array.from({ length: n }, (_, i) => i * 9.8); if (F.dec) off.push(off.at(-1) + 19.2); off = off.map(o => o * k); if (F.right) off = off.map(o => o - off.at(-1));
      const cell = (X, Y) => { let m = 0, r = null; for (const dx of [0, -1, 1]) { const t = sc(X + dx, Y), b = Math.max(...t[0]); if (b > m) { m = b; r = t; } } return [m, r]; };
      const run = (bx, by) => { const cs = off.map(o => cell(Math.round((x + o - q.x0) * S) + bx, Math.round((F.y - q.y0) * S) + by)); if (cs.some(c => !c[1])) return null; const mx = Math.max(...cs.map(c => c[1][1])); return { s: cs.reduce((a, c) => a + c[0] * Math.min(1, c[1][1] / (mx * .45)) - .6, 0) - (Math.abs(bx) + Math.abs(by)) * .004, cs, bx, by, n }; };
      let b = null;
      for (let by = -12; by <= 12; by += 2) for (let bx = -slackX; bx <= slackX; bx += 2) { const r = run(bx, by); if (r && (!b || r.s > b.s)) b = r; }
      if (b) for (const by of [b.by - 1, b.by, b.by + 1]) for (const bx of [b.bx - 1, b.bx, b.bx + 1]) { const r = run(bx, by); if (r && r.s > b.s) b = r; }
      if (b && (!best || b.s > best.s)) best = b;
    }
    if (!best) return null;
    // 每格各數字再取鄰近位置的最高分，比較才公平
    const cells = best.cs.map((_, i) => { const n = best.n; let off = Array.from({ length: n }, (_, j) => j * 9.8); if (F.dec) off.push(off.at(-1) + 19.2); off = off.map(o => o * k); if (F.right) off = off.map(o => o - off.at(-1));
      const X = Math.round((x + off[i] - q.x0) * S) + best.bx, Y = Math.round((F.y - q.y0) * S) + best.by, v = new Float32Array(10).fill(-1);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const t = sc(X + dx, Y + dy)[0]; for (let c = 0; c < 10; c++) if (t[c] > v[c]) v[c] = t[c]; } return v; });
    return { cells, dec: F.dec, q: cells.reduce((a, c) => a + Math.max(...c), 0) / cells.length };
  }
  // 讀值 r 與某個數字 v 的差距（0 = 完全就是最像的那個）；單一欄位最多扣 CAP，避免一處反光毀掉全部
  const CAP = .7;
  function miss(r, v) {
    if (!r || r.q < .55) return CAP / 2;
    const s = String(Math.round(v * 10 ** r.dec)).padStart(r.dec + 1, '0'); if (s.length !== r.cells.length) return CAP;
    let t = 0; for (let i = 0; i < s.length; i++) t += Math.max(...r.cells[i]) - r.cells[i][+s[i]]; return Math.min(CAP, t);
  }
  function options(r, lim = .45) {
    if (!r || r.q < .55) return []; let a = [[0, 0]];
    for (const c of r.cells) { const m = Math.max(...c), b = []; for (const [v, t] of a) for (let d = 0; d < 10; d++) if (t + m - c[d] < lim) b.push([v * 10 + d, t + m - c[d]]); a = b; }
    return a.sort((x, y) => x[1] - y[1]).slice(0, 60).map(x => x[0] / 10 ** r.dec);
  }
  function combine(R) {
    const Ws = new Set([...options(R.w1), ...options(R.w2)]), Fs = new Set([...options(R.fat1), ...options(R.fat2)]), all = [], out = { ok: false };
    for (const w of Ws) if (w >= 30 && w <= 250) for (const f of Fs) if (f >= 1.5 && f < w * .65) {
      const base = miss(R.w1, w) + miss(R.w2, w) + miss(R.fat1, f) + miss(R.fat2, f); if (base > 1.4) continue;
      let P = null; const px = f / w * 100, tol = 5 / w + px * .05 / w + .05;
      for (let p = Math.ceil((px - tol) * 10); p <= (px + tol) * 10; p++) { const e = miss(R.pbf, p / 10) + (Math.abs(p / 10 - px) > .055 ? .04 : 0); if (!P || e < P[1]) P = [p / 10, e]; }
      let L = null; for (const x of [0, -1, 1]) { const v = r1(w - f + x / 10), e = miss(R.ffm, v) + (x ? .08 : 0); if (!L || e < L[1]) L = [v, e]; }
      let B = null; for (let b = Math.ceil(370 + 21.6 * L[0] - 1.7); b <= 370 + 21.6 * L[0] + 1.7; b++) { const e = miss(R.bmr, b); if (!B || e < B[1]) B = [b, e]; }
      if (P && B) all.push({ w, f, p: P[0], b: B[0], e: base + P[1] + L[1] + B[1] });
    }
    all.sort((x, y) => x.e - y.e); const a = all[0], good = Object.values(R).filter(r => r && r.q >= .7).length;
    if (!a) return out;
    out.err = a.e; out.gap = (all[1]?.e ?? 9) - a.e;
    if (a.e > .9 || good < 5) return out; // 對不起來就留白，不猜
    Object.assign(out, { weight: a.w, fat: a.f, pbf: a.p, bmr: a.b, ok: a.e < .45 && out.gap > .15 });
    // 骨骼肌沒有等式可驗，要求字形明確，且落在除脂體重的合理比例
    const r = R.smm, ffm = a.w - a.f;
    if (r && r.q > .75) { const c = options(r, .08).filter(v => v > ffm * .5 && v < ffm * .62); if (options(r, .04).length === 1 && c.length === 1 && miss(r, c[0]) === 0) out.smm = c[0]; }
    out.smmSure = !!out.smm;
    return out;
  }
  const DATE = { y: 109, x: 498.5, off: [0, 9, 17.4, 26.3, 40.7, 48.2, 63, 72] };
  function readDate(G, A, gl) {
    const q = patch(G, A, 488, 98, 590, 130, 'head'), lim = new Date(Date.now() + 864e5); let best = null;
    for (let by = -10; by <= 10; by += 2) for (let bx = -10; bx <= 10; bx += 2) {
      const cs = DATE.off.map((o, i) => { const v = new Float32Array(10).fill(-1); if (i < 2) { const c = i ? 0 : 2; v[c] = scoreAt(q, gl, Math.round((DATE.x + o - q.x0) * S) + bx, Math.round((DATE.y + o * .06 - q.y0) * S) + by, c)[0]; } return v; }), s = cs[0][2] + cs[1][0];
      if (!best || s > best.s) best = { s, bx, by };
    }
    const cells = DATE.off.map(o => { const v = new Float32Array(10).fill(-1); for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) for (let c = 0; c < 10; c++) { const n = scoreAt(q, gl, Math.round((DATE.x + o - q.x0) * S) + best.bx + dx, Math.round((DATE.y + o * .06 - q.y0) * S) + best.by + dy, c)[0]; if (n > v[c]) v[c] = n; } return v; });
    const c = []; for (let y = 2015; y <= lim.getFullYear(); y++) for (let m = 1; m <= 12; m++) for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) if (new Date(y, m - 1, d) <= lim) { const s = `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`; let t = 0; for (let i = 0; i < 8; i++) t += cells[i][+s[i]]; c.push([t / 8 - Math.max(0, lim.getFullYear() - y - 1) * .004, `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`]); }
    c.sort((a, b) => b[0] - a[0]); return c[0][0] > .7 && c[0][0] - c[1][0] > .004 ? c[0][1] : undefined;
  }
  function check({ weight, pbf, fat, smm }) {
    if (!weight || !pbf || !fat) return null;
    if (Math.abs(weight * pbf / 100 - fat) > 0.06 + weight * 0.0006) return '體重 × 體脂率跟體脂肪重對不起來，請看一下哪個數字錯了';
    if (smm && (smm > (weight - fat) * 0.65 || smm < (weight - fat) * 0.45)) return '骨骼肌重看起來不太對，請再核對';
    return '';
  }

  function toCanvas(bmp, max) {
    const k = Math.min(max / Math.max(bmp.width, bmp.height), 1), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }

  async function read(blob, onStep = () => {}, dbg) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    onStep('對齊報告…'); await new Promise(r => setTimeout(r, 30));
    const [T, GL] = await Promise.all([getTemplate(), getGlyphs()]), A = align(T, bmp);
    if (A.score < .6) return { ok: false, align: A.score };
    onStep('讀取數字…'); await new Promise(r => setTimeout(r, 30));
    const k = Math.hypot(A.H[0], A.H[3]), G = gray(bmp, Math.min(bmp.width, Math.round(TW * S * 1.1 / k)) || bmp.width), R = {}; // 縮到跟字模差不多的解析度
    for (const [n, f] of Object.entries(FIELDS)) {
      const F = { ...f }; let x = F.right, sl = 10, q;
      if (F.bar) { F.y = F.bar; q = patch(G, A, 190, F.y - 13, 640, F.y + 13, F.blk); x = barEnd(q) + 14; }
      else q = patch(G, A, x - 60, F.y - 13, x + 12, F.y + 13, F.blk);
      R[n] = decode(q, F, GL[F.k || 1], x, sl);
    }
    const out = combine(R), date = readDate(G, A, GL[.88]);
    if (dbg) Object.assign(dbg, { A, R, G, GL, patch, decode, raw: Object.entries(R).map(([n, r]) => r ? `${n}=${options(r).slice(0, 2)}(${r.q.toFixed(2)})` : n + '=?') });
    if (date) out.date = date;
    return { ...out, align: A.score };
  }
  return { check, read, toCanvas };
})();
