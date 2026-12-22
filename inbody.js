// InBody 報告辨識：全程在手機上執行（Tesseract WASM），照片不會上傳。
// 不靠中文欄位標題，只讀數字，再用報告內部的數學關係找出正確組合：
//   體脂肪重 = 體重 × 體脂率    除脂體重 = 體重 − 體脂肪重    BMR = 370 + 21.6 × 除脂體重
const InBody = (() => {
  const r1 = x => Math.round(x * 10) / 10;

  // words: [{t, x, y}]，座標以圖寬為 1。骨骼肌在長條圖中夾在體重與體脂肪重之間，在歷程中與體重、體脂率同一直行
  function smmVotes(words, b, lo, hi) {
    const val = w => { const m = w.t.match(/^\D*(\d{1,3})\.(\d)\D*$/); return m ? +`${m[1]}.${m[2]}` : null; };
    const W = words.map(w => ({ ...w, v: val(w) })).filter(w => w.v != null), votes = new Map();
    for (const a of W) if (a.v === b.w) for (const z of W) {
      const dy = z.y - a.y; if (dy < 0.03 || dy > 0.25) continue;
      const bar = z.v === b.f, col = z.v === b.p && Math.abs(z.x - a.x) < 0.05; if (!bar && !col) continue;
      for (const m of W) if (m.v >= lo && m.v <= hi && m.v !== b.w && m.y > a.y + dy * 0.25 && m.y < a.y + dy * 0.75) {
        if (col && !bar && Math.abs(m.x - (a.x + z.x) / 2) > 0.04) continue;
        votes.set(m.v, (votes.get(m.v) || 0) + 1);
      }
    }
    return votes;
  }

  function parse(text, words = [], passes = 1) {
    const out = { ok: false };
    const d = text.match(/(20\d\d)\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})/);
    if (d && +d[2] >= 1 && +d[2] <= 12 && +d[3] >= 1 && +d[3] <= 31)
      out.date = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
    const s = text.match(/(\d{2,3})\s*\/\s*100(?!\d)/);
    if (s && +s[1] >= 20 && +s[1] <= 110) out.score = +s[1];

    // 候選數字：有小數點的可信度高；漏讀小數點的補回去但權重低
    const cand = new Map(), ints = new Map();
    const add = (v, c) => cand.set(v, (cand.get(v) || 0) + c);
    for (const t of text.replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?/g) || []) {
      if (/^\d{1,3}\.\d$/.test(t)) add(+t, 1);
      else if (/^\d{3,4}$/.test(t)) { ints.set(+t, (ints.get(+t) || 0) + 1); add(+t / 10, 0.3); }
      else if (/^\d{2}$/.test(t)) add(+t / 10, 0.15);
    }
    const vals = [...cand.keys()];
    const real = v => cand.get(v) >= 1; // 至少有一次完整讀到小數點
    const lean = x => vals.some(v => real(v) && Math.abs(v - x) < 0.01);
    const per = v => Math.min(cand.get(v) / passes, 3);
    let best = null;
    for (const w of vals) if (w >= 30 && w <= 250 && real(w)) {
      // 體脂肪重沒讀到時，可由 體重 − 除脂體重 推回
      const fats = new Set(vals.filter(real)); for (const v of vals) if (real(v) && v < w) fats.add(r1(w - v));
      for (const p of vals) if (p >= 3 && p <= 60 && real(p)) for (const f of fats) {
        const res = Math.abs(f - w * p / 100);
        if (f === p || f < 1.5 || res > 0.05 + w * 0.0005 + p * 0.0005) continue;
        const ffm = r1(w - f), bx = 370 + 21.6 * ffm;
        let bmr = null; for (const b of ints.keys()) if (Math.abs(b - bx) <= 1.7) bmr = b;
        const hasF = cand.has(f) && real(f), hasL = lean(ffm);
        if (!hasF && !(hasL && bmr)) continue;
        const score = per(w) * 2 + per(p) * 2 + (hasF ? per(f) : 0) + (bmr ? 5 : 0) + (hasL ? 3 : 0) - res * 10;
        if (!best || score > best.score) best = { score, w, p, f, ffm, bmr, hasL, res };
      }
    }
    if (!best) return out;
    Object.assign(out, { weight: best.w, pbf: best.p, fat: best.f, bmr: best.bmr || undefined });
    // 通過條件：BMR 與除脂體重都對上、體重出現過多次（排除歷程裡的舊值）、體脂率本身也站得住腳
    const topW = Math.max(...vals.filter(v => v >= 30 && v <= 250 && v < best.w * 1.15 && v > best.w * 0.85).map(v => cand.get(v)));
    out.ok = !!best.bmr && best.hasL && cand.get(best.w) >= 2 && cand.get(best.w) >= topW * 0.6 && (best.res <= 0.045 || cand.get(best.p) >= 2 * passes);
    // 骨骼肌：約為除脂體重的 52–61%；同時出現在長條圖與歷程的數字優先
    const lo = best.ffm * 0.52, hi = best.ffm * 0.61, votes = smmVotes(words, best, lo, hi);
    const smm = vals.filter(v => v >= lo && v <= hi && v !== best.w && cand.get(v) >= 1)
      .sort((a, b) => (votes.get(b) || 0) - (votes.get(a) || 0) || cand.get(b) - cand.get(a) || Math.abs(a / best.ffm - 0.56) - Math.abs(b / best.ffm - 0.56));
    if (smm.length) { out.smm = smm[0]; out.smmSure = out.ok && votes.has(smm[0]) && [...votes].every(([v, n]) => v === smm[0] || n < votes.get(smm[0])); }
    return out;
  }

  function check({ weight, pbf, fat, smm }) {
    if (!weight || !pbf || !fat) return null;
    if (Math.abs(weight * pbf / 100 - fat) > 0.06 + weight * 0.0006) return '體重 × 體脂率跟體脂肪重對不起來，請看一下哪個數字錯了';
    if (smm && (smm > (weight - fat) * 0.65 || smm < (weight - fat) * 0.45)) return '骨骼肌重看起來不太對，請再核對';
    return '';
  }

  function toCanvas(bmp, max, enhance) {
    const k = Math.min(max / Math.max(bmp.width, bmp.height), 2);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d', { willReadFrequently: enhance });
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    if (enhance) { // 區域二值化：處理陰影與光線不均
      const im = g.getImageData(0, 0, c.width, c.height), p = im.data, W = c.width, H = c.height;
      const I = new Float64Array((W + 1) * (H + 1)), L = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0, row = 0; x < W; x++) {
        const i = y * W + x; L[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) >> 8;
        row += L[i]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row;
      }
      const R = Math.round(W / 50);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1);
        const m = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        const i = y * W + x, v = L[i], o = v > m * 0.86 ? 255 : Math.max(0, v * 0.6 | 0);
        p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = o;
      }
      g.putImageData(im, 0, 0);
    }
    return c;
  }

  let workerP;
  function getWorker() {
    return workerP ||= (async () => {
      if (!window.Tesseract) await new Promise((ok, no) => {
        const s = document.createElement('script'); s.src = 'vendor/tesseract.min.js'; s.onload = ok; s.onerror = no; document.head.append(s);
      });
      const base = new URL('vendor/', location.href).href;
      return Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base + 'tesseract-core-simd-lstm.wasm.js', langPath: base.slice(0, -1), workerBlobURL: false });
    })().catch(e => { workerP = null; throw e; });
  }

  async function read(blob, onStep = () => {}) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    onStep('載入辨識模組…');
    const w = await getWorker();
    let text = '', words = [], res = {};
    const passes = [[2800, true, '11'], [2800, false, '11'], [3400, true, '6']];
    for (let i = 0; i < passes.length; i++) {
      const [max, enh, psm] = passes[i];
      onStep(`讀取數字中（${i + 1}/${passes.length}）…`);
      await w.setParameters({ tessedit_char_whitelist: '0123456789.:/()-', tessedit_pageseg_mode: psm });
      const c = toCanvas(bmp, max, enh), { data } = await w.recognize(c, {}, { text: true, blocks: true });
      text += '\n' + data.text;
      for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const o of l.words)
        words.push({ t: o.text, x: (o.bbox.x0 + o.bbox.x1) / 2 / c.width, y: (o.bbox.y0 + o.bbox.y1) / 2 / c.width });
      res = parse(text, words, i + 1);
      if (res.ok && res.smmSure && res.date) break;
    }
    return { ...res, text };
  }
  return { parse, check, read, toCanvas };
})();
if (typeof module !== 'undefined') module.exports = InBody;
