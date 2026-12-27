'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const md = s => { const [, m, d] = s.split('-'); return `${+m}/${+d}`; };
const WEEK = '日一二三四五六';
const longDate = s => `${+s.slice(5, 7)}月${+s.slice(8)}日 週${WEEK[toDate(s).getDay()]}`;
const n1 = x => String(Math.round(x * 100) / 100);
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  log: svg('<path d="M3 9v6M6.5 6v12M17.5 6v12M21 9v6M6.5 12h11"/>'), cal: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  prog: svg('<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>'), body: svg('<circle cx="12" cy="5" r="2.5"/><path d="M5 10h14M12 10v5M9 21l3-6 3 6"/>'),
  gym: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 9h14M5 15h14M12 6v.01M12 12v.01M12 18v.01"/>'), gear: svg('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'), prev: svg('<path d="M15 5l-7 7 7 7"/>'), next: svg('<path d="M9 5l7 7-7 7"/>'), down: svg('<path d="M6 9l6 6 6-6"/>'),
};

/* ---------- 資料 ---------- */
let idb;
const openDB = () => new Promise((ok, no) => {
  const r = indexedDB.open('gym-log', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('workouts', { keyPath: 'date' }); r.result.createObjectStore('inbody', { keyPath: 'id' }); r.result.createObjectStore('photos'); r.result.createObjectStore('kv'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const tx = (store, mode, fn) => new Promise((ok, no) => {
  const t = idb.transaction(store, mode), q = fn(t.objectStore(store));
  t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error);
});
const save = (store, fn) => tx(store, 'readwrite', fn).then(r => { if (store !== 'kv') Sync.touch(); return r; }).catch(e => { console.error(e); toast('存檔失敗，手機空間可能不足'); throw e; });
const DB = { workouts: {}, inbody: [], prefs: {}, custom: [], cfg: {} };
const saveKV = k => save('kv', s => s.put(DB[k], k)).then(() => { if (k === 'prefs' || k === 'custom') Sync.touch(); });

const S = { date: today(), open: null, draft: {}, dropFor: null, recent: null, all: {}, month: today().slice(0, 7), day: today(), part: '全部', q: '' };
const allEx = () => [...EXERCISES, ...DB.custom.filter(c => !c.gone)];
const ex = id => EXERCISES.find(e => e.id === id) || DB.custom.find(e => e.id === id) || { id, name: '（已移除的動作）', eq: [], part: '全身', type: 'w' };
const pref = id => ({ unit: 'kg', step: null, note: '', ...DB.prefs[id] });
const stepOf = id => pref(id).step || (pref(id).unit === 'lb' ? 5 : 2.5);
const setPref = (id, o) => { DB.prefs[id] = { ...pref(id), ...o }; return saveKV('prefs'); };
const conv = (w, from, to) => from === to ? w : to === 'kg' ? w / 2.20462 : w * 2.20462;
const wo = d => DB.workouts[d];
const saveWo = d => {
  const w = wo(d);
  if (w && !w.items.length) { delete DB.workouts[d]; return save('workouts', s => s.delete(d)); }
  return w && save('workouts', s => s.put(w));
};
const dates = () => Object.keys(DB.workouts).sort();
const hist = id => dates().map(d => ({ date: d, sets: wo(d).items.filter(i => i.ex === id).flatMap(i => i.sets) })).filter(h => h.sets.length);
const lastBefore = (id, d) => hist(id).filter(h => h.date < d).pop();

const fmtSet = (s, e) => e.type === 'cardio' ? `${n1(s.r)} 分${s.w ? ` · ${n1(s.w)} km` : ''}`
  : e.type === 'bw' ? `${s.w ? `+${n1(s.w)} ${s.u} × ` : ''}${s.r} 下` : e.type === 'time' ? `${s.w ? `+${n1(s.w)} ${s.u} × ` : ''}${s.r} 秒` : `${n1(s.w)} ${s.u} × ${s.r}`;
// 遞減組／休息暫停組：sets 裡帶 drop 的是接在前一筆後面做的，跟前一筆算同一組
const groups = sets => sets.reduce((g, s) => { if (s.drop && g.length) g.at(-1).push(s); else g.push([s]); return g; }, []);
const nSets = sets => groups(sets).length;
const fmtSets = (sets, e) => groups(sets).reduce((o, g) => { const v = g[0].v || '', t = g.map(s => fmtSet(s, e)).join(' → '); if (o.length && o.at(-1)[0] === v) o.at(-1)[1] += '、' + t; else o.push([v, t]); return o; }, []).map(([v, t]) => (v ? v + '：' : '') + t).join('；');
// 細項（握距、握法…）：每組記成「寬握・正手」這樣的字串；上次重量與個人紀錄都以相同細項來比
const vOf = s => s.v || '';
// 一天的紀錄 = 多個「組合」；組合 = 一個動作，或 ss 相同、輪流做的幾個動作。每筆動作有自己的 id，所以同一動作可以出現在不同組合
const newId = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const norm = w => { for (const i of w.items) i.id ||= newId(); return w; };
const itOf = k => wo(S.date)?.items.find(i => i.id === k);
const blocks = items => items.reduce((b, i) => { const g = i.ss && b.find(x => x[0].ss === i.ss); if (g) g.push(i); else b.push([i]); return b; }, []);
// 還沒選做法時，沿用上次「第幾次出現」相同的那一個
const curV = it => {
  if (it.v != null) return it.v; if (it.sets.length) return vOf(it.sets.at(-1));
  const p = lastBefore(it.ex, S.date); if (!p) return '';
  const old = wo(p.date).items.filter(i => i.ex === it.ex && i.sets.length), k = wo(S.date).items.filter(i => i.ex === it.ex).indexOf(it);
  return vOf((old[k] || old.at(-1)).sets.at(-1));
};
const lastSame = (id, d, v) => hist(id).filter(h => h.date < d).map(h => ({ ...h, sets: h.sets.filter(s => vOf(s) === v) })).filter(h => h.sets.length).pop();
const optChips = (id, v) => { const on = v.split('・'); return OPTS[id].map(([n, o]) => `<h3 style="margin-top:14px">${n}</h3><div class="chips wrap" data-grp>${o.map(x => `<button class="chip" data-opt="${x}" aria-pressed="${on.includes(x)}">${x}</button>`).join('')}</div>`).join('') + (OPTS[id].flatMap(g => g[1]).some(x => OPT_HELP[x]) ? `<p class="mute" style="margin-top:8px">${OPTS[id].flatMap(g => g[1]).filter(x => OPT_HELP[x]).map(x => `${x}：${OPT_HELP[x]}`).join('<br>')}</p>` : ''); };
const readChips = root => [...root.querySelectorAll('[data-grp] [aria-pressed=true]')].map(b => b.dataset.opt).join('・');
const wireChips = root => root.querySelectorAll('[data-grp]').forEach(g => g.onclick = e => { const b = e.target.closest('[data-opt]'); if (!b) return; const was = b.getAttribute('aria-pressed') === 'true'; g.querySelectorAll('[data-opt]').forEach(x => x.setAttribute('aria-pressed', x === b && !was)); });
const dropName = (s, prev, e) => { const x = conv(s.w, s.u, 'kg'), y = conv(prev.w, prev.u, 'kg'); return e.type !== 'cardio' && (lower(e) ? x > y + .01 : x < y - .01) ? '遞減' : '接續'; };
// 超級組：同一天裡 ss 相同的動作輪流做
const ssOf = (w, it) => it.ss ? w.items.filter(i => i.ss === it.ss) : [];
// 每種動作的「進步」定義：負重看最重、輔助看最輕、徒手看次數、有氧看分鐘
const metric = (e, s, u) => e.type === 'w' || e.type === 'assist' ? conv(s.w, s.u, u) : s.r;
const lower = e => e.type === 'assist';
const metricName = e => ({ w: '最重', assist: '最少輔助', bw: '單組最多', cardio: '單次最久', time: '撐最久' })[e.type];
const metricUnit = e => e.type === 'cardio' ? '分' : e.type === 'time' ? '秒' : e.type === 'bw' ? '下' : pref(e.id).unit;
const second = (e, s, u) => e.type === 'w' || e.type === 'assist' ? s.r : e.type === 'cardio' ? s.w : conv(s.w, s.u, u);
const better = (e, b, a, u) => { const x = metric(e, a, u), y = metric(e, b, u); return Math.abs(x - y) > 1e-6 ? (lower(e) ? y < x : y > x) : second(e, b, u) > second(e, a, u) + 1e-6; }; // b 比 a 好？
const unitN = e => e.type === 'cardio' ? '段' : '組';
const bestOf = (e, sets, u) => sets.length ? sets.reduce((a, b) => better(e, b, a, u) ? b : a) : null;
function record(id, v) { // v 省略 = 不分細項
  const e = ex(id), u = pref(id).unit;
  return bestOf(e, hist(id).flatMap(x => x.sets.filter(s => v === undefined || vOf(s) === v).map(s => ({ ...s, date: x.date }))), u);
}

/* ---------- 共用元件 ---------- */
let toastT;
function toast(msg, undo) {
  clearTimeout(toastT);
  $('#toast').innerHTML = `<div class="${undo ? 'act' : ''}"><span>${esc(msg)}</span>${undo ? '<button>復原</button>' : ''}</div>`;
  const tp = $('#toast'); if (tp.showPopover) { try { tp.hidePopover(); } catch { /* 還沒顯示 */ } tp.showPopover(); } // 疊到最上層，面板開著也看得到
  if (undo) { let done = false; const go = () => { if (done) return; done = true; const box = $('#toast div'); box.style.opacity = 0; clearTimeout(toastT); toastT = setTimeout(() => box.remove(), 400); undo(); }; // 留 0.4 秒擋住隨後的 click，才不會穿透點到底下的按鈕
    const b = $('#toast button'); b.onclick = go; b.onpointerup = go; } // 剛滑完馬上點時瀏覽器可能不發 click，所以放開就算
  toastT = setTimeout(() => $('#toast').innerHTML = '', undo ? 8000 : 2600);
}
function sheet(title, html, onclose, form) { // form = 有輸入內容，點到背景不關閉
  const d = document.createElement('dialog');
  d.innerHTML = `<div class="sheet-head"><span class="grab"></span><h2>${esc(title)}</h2><button class="icon" data-x aria-label="關閉">${ICON.x}</button></div><div class="sheet">${html}</div>`;
  d.addEventListener('click', e => { if ((e.target === d && !form) || e.target.closest('[data-x]')) d.close(); });
  let y0 = null, dy = 0; const h = $('.sheet-head', d);
  h.addEventListener('pointerdown', e => { if (!e.target.closest('button')) { y0 = e.clientY; dy = 0; h.setPointerCapture(e.pointerId); } });
  h.addEventListener('pointermove', e => { if (y0 != null) { dy = Math.max(0, e.clientY - y0); d.style.transform = `translateY(${dy}px)`; } });
  for (const t of ['pointerup', 'pointercancel']) h.addEventListener(t, () => { if (y0 == null) return; y0 = null; if (dy > 90 && t === 'pointerup') d.close(); else d.style.transform = ''; });
  d.addEventListener('close', () => { d.remove(); onclose && onclose(); });
  document.body.append(d); d.showModal();
  return d;
}
const confirmBox = (title, text, yes, bad) => new Promise(ok => {
  let r = false;
  const d = sheet(title, `<p>${esc(text)}</p><div class="row" style="margin-top:18px"><button class="btn ghost grow" data-x>取消</button><button class="btn grow" id="yes">${esc(yes)}</button></div>`, () => ok(r));
  $('#yes', d).onclick = () => { r = true; d.close(); };
});

// 單一數列折線圖；pts=[{date,v}]，點或滑動可看每筆數值
function chart(pts, unit) {
  if (pts.length < 2) return `<p class="mute" style="margin-top:6px">${pts.length ? '再記錄一次就會畫出曲線' : '還沒有紀錄'}</p>`;
  const W = 340, H = 150, L = 36, R = 14, T = 16, B = 22;
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  const span = Math.max(hi - lo, Math.abs(hi) * 0.04, 1); const mid = (hi + lo) / 2;
  lo = mid - span * 0.62; hi = mid + span * 0.62;
  const raw = (hi - lo) / 3, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw);
  const t0 = +toDate(pts[0].date), t1 = +toDate(pts.at(-1).date);
  const X = p => L + (W - L - R) * (+toDate(p.date) - t0) / (t1 - t0 || 1), Y = v => T + (H - T - B) * (hi - v) / (hi - lo);
  let g = '';
  for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 7}" y="${Y(v) + 4}" text-anchor="end">${n1(v)}</text>`;
  const P = pts.map(p => [X(p), Y(p.v)]), z = P.at(-1);
  const data = esc(JSON.stringify(pts.map((p, i) => [Math.round(P[i][0] * 10) / 10, Math.round(P[i][1] * 10) / 10, `${md(p.date)}　${n1(p.v)} ${unit}`])));
  return `<div class="chart" data-pts="${data}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="從 ${pts[0].date} 的 ${n1(pts[0].v)} 到 ${pts.at(-1).date} 的 ${n1(pts.at(-1).v)} ${unit}">${g}
  <polyline points="${P.map(p => p.join()).join(' ')}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
  ${pts.length <= 14 ? P.slice(0, -1).map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--ink)" stroke="var(--card)" stroke-width="2"/>`).join('') : ''}
  <circle cx="${z[0]}" cy="${z[1]}" r="5.5" fill="var(--pin)" stroke="#14181b" stroke-width="2"/><g class="cur"></g>
  <text x="${L}" y="${H - 4}">${md(pts[0].date)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${md(pts.at(-1).date)}</text></svg></div>`;
}
for (const t of ['pointerdown', 'pointermove']) document.addEventListener(t, e => {
  const c = e.target.closest && e.target.closest('.chart'); if (!c) return;
  const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 340, pts = JSON.parse(c.dataset.pts);
  const p = pts.reduce((a, b) => Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a);
  $('.cur', c).innerHTML = `<line x1="${p[0]}" x2="${p[0]}" y1="16" y2="128" stroke="var(--mute)"/><circle cx="${p[0]}" cy="${p[1]}" r="5" fill="var(--ink)" stroke="var(--card)" stroke-width="2"/>`;
  let tip = $('.tip', c); if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; c.append(tip); }
  tip.textContent = p[2]; tip.style.left = Math.min(82, Math.max(18, p[0] / 3.4)) + '%';
});

/* ---------- 訓練 ---------- */
// 遞減不是「模式」：掛在剛記完的那一組底下，記一筆或取消就回到原本輪到的動作
const isDrop = it => S.dropFor === it.id && it.sets.length > 0;
const cur = () => itOf(S.dropFor || S.open); // 目前表單所屬的動作
const canDrop = e => e.type !== 'cardio' && e.type !== 'time';
const lastDone = b => b.filter(i => i.sets.length).sort((x, y) => (y.sets.at(-1).t || 0) - (x.sets.at(-1).t || 0))[0];
// 今天到這筆為止、相同動作與做法的所有組（前面的組合也算進去，才對得上「上次第幾組」）
const sameV = (it, v) => { const a = wo(S.date).items; return a.slice(0, a.indexOf(it) + 1).filter(i => i.ex === it.ex).flatMap(i => i.sets).filter(s => vOf(s) === v); };
function draftFor(it) {
  const id = it.ex, k = it.id + (isDrop(it) ? ':d' : ''); if (S.draft[k]) return S.draft[k];
  const e = ex(id), u = pref(id).unit, v = isDrop(it) ? vOf(it.sets.at(-1)) : curV(it), sets = it.sets, g = groups(sameV(it, v)), last = groups((lastSame(id, S.date, v) || lastBefore(id, S.date))?.sets || []);
  const use = b => ({ w: b.u === u || e.type === 'cardio' ? b.w : Math.round(conv(b.w, b.u, u) * 2) / 2, r: b.r });
  if (isDrop(it)) { // 有上次的遞減就照上次，沒有就先抓前一筆的八成
    const p = use(sets.at(-1)), ref = last[g.length - 1]?.[g.at(-1)?.length], st = stepOf(id);
    return S.draft[k] = ref ? use(ref) : e.type === 'w' ? { w: Math.max(0, Math.min(p.w - st, Math.round(p.w * .8 / st) * st)), r: p.r } : e.type === 'assist' ? { w: p.w + st, r: p.r } : { w: e.type === 'w' ? p.w : 0, r: p.r };
  }
  // 今天已經改過重量就沿用今天的，否則照上次同一組
  const mine = g.at(-1)?.[0], same = last[g.length - 1]?.[0], base = mine && (!same || mine.w !== same.w) ? mine : last[g.length]?.[0] || mine || last.at(-1)?.[0];
  return S.draft[k] = base ? use(base) : { w: START[e.id] ?? { w: 20, assist: 40, bw: 0, cardio: 0, time: 0 }[e.type], r: { cardio: 20, time: 30 }[e.type] || 10 };
}
const xBtn = (it, e) => `<button class="xbtn" data-del-ex="${esc(it.id)}" aria-label="刪除 ${esc(e.name)}">${ICON.x}</button>`;
function exCard(it) {
  const e = ex(it.ex), p = pref(it.ex), v = isDrop(it) ? vOf(it.sets.at(-1)) : curV(it), last = lastSame(it.ex, S.date, v), open = S.dropFor ? S.dropFor === it.id : S.open === it.id, mates = ssOf(wo(S.date), it), multi = mates.length > 1;
  const cardio = e.type === 'cardio';
  const dropBtn = canDrop(e) && !S.dropFor && mates.concat(it).some(x => x.id === S.open) && lastDone(multi ? mates : [it]) === it ? `<button class="dropbtn" data-drop-on="${esc(it.id)}">＋ ${it.sets.at(-1).drop ? '再接遞減' : '接遞減'}</button>` : '';
  if (!open) return `<div class="exrow ${!S.open && S.recent === it.id ? 'recent' : ''}" data-swipe="ex:${esc(it.id)}"><div class="row"><button class="ex-head grow" data-open="${esc(it.id)}" aria-expanded="false"><span class="grow"><span class="row" style="gap:4px"><h2>${esc(e.name)}</h2><span class="chev">${ICON.down}</span></span><span class="mute num">${it.sets.length ? esc(fmtSets(it.sets, e)) : v ? esc(v) + '，還沒開始' : '還沒開始'}</span></span><span class="mute" style="white-space:nowrap">${nSets(it.sets)} ${unitN(e)}</span></button>${xBtn(it, e)}</div>${dropBtn}</div>`;
  const d = draftFor(it), G = groups(it.sets), n = G.length, nv = groups(sameV(it, v)).length, mixed = new Set(it.sets.map(vOf)).size > 1, drop = isDrop(it), lastT = Math.max(0, ...(mates.length ? mates : [it]).flatMap(i => i.sets.map(s => s.t || 0)));
  const isPR = s => { const r = record(it.ex, vOf(s)); return r.date === S.date && r.t === s.t && !!lastSame(it.ex, S.date, vOf(s)); };
  const step = (k, label, dec) => `<div><label for="in-${k}">${label}</label><div class="step"><button data-step="${k}" data-dir="-1" aria-label="${label}減少">−</button><input id="in-${k}" data-in="${k}" inputmode="${dec ? 'decimal' : 'numeric'}" value="${d[k] == null ? '' : n1(d[k])}"><button data-step="${k}" data-dir="1" aria-label="${label}增加">+</button></div></div>`;
  const LG = groups(last?.sets || []), ref = drop ? LG[nv - 1]?.slice(groups(sameV(it, v)).at(-1)?.length) : LG[nv];
  const wl = { w: `重量（${p.unit}）`, assist: `輔助重量（${p.unit}）`, bw: `額外加重（${p.unit}）`, time: `額外加重（${p.unit}）`, cardio: '距離（km，可不填）' }[e.type];
  return `<div class="exrow" data-ex="${esc(it.id)}" data-swipe="ex:${esc(it.id)}">
    <div class="row"><button class="ex-head grow" data-open="" aria-expanded="true" aria-label="收合 ${esc(e.name)}"><span class="row" style="gap:4px"><h2>${esc(e.name)}</h2><span class="chev up">${ICON.down}</span></span></button><button class="text" data-info="${esc(it.ex)}">要領</button>${xBtn(it, e)}</div>
    ${p.note ? `<p class="mynote">${esc(p.note)}</p>` : ''}
    <div class="stack">
      ${n > 2 ? `<button class="earlier" data-all="${esc(it.id)}" aria-expanded="${!!S.all[it.id]}"><span class="grow">${S.all[it.id] ? '收起較早的組' : `前 ${n - 1} ${unitN(e)}　<span class="num">${esc(fmtSets(G.slice(0, -1).flat(), e))}</span>`}</span><span class="chev ${S.all[it.id] ? 'up' : ''}">${ICON.down}</span></button>` : ''}
      ${G.map((g, gi) => n > 2 && !S.all[it.id] && gi < n - 1 ? '' : g.map((s, k) => `<div class="plate done ${k ? 'drop' : ''}" data-swipe="set:${it.sets.indexOf(s)}"><button class="pbody" data-edit="${it.sets.indexOf(s)}" aria-label="修改第 ${gi + 1} 組${k ? ` 的${dropName(s, g[k - 1], e)}` : ''}"><i></i><b>${esc(fmtSet(s, e))}</b>${isPR(s) ? '<span class="pr">新高</span>' : ''}<small>${mixed && !k && s.v ? esc(s.v) + '<br>' : ''}${k ? dropName(s, g[k - 1], e) : `第 ${gi + 1} ${unitN(e)}`}</small></button><button class="xbtn" data-del-set="${it.sets.indexOf(s)}" aria-label="刪除第 ${gi + 1} ${unitN(e)}${k ? '的' + dropName(s, g[k - 1], e) : ''}">${ICON.x}</button></div>`).join('')).join('')}
      ${dropBtn}
      <div class="entry ${drop ? 'drop' : ''}">${drop ? `<p class="droph">第 ${n} 組的遞減</p>` : ''}${OPTS[it.ex] && !drop ? `<button class="optbtn" data-opts><span class="mute">${OPTS[it.ex].length > 2 ? OPTS[it.ex].slice(0, 2).map(g => g[0]).join('、') + '等' : OPTS[it.ex].map(g => g[0]).join('、')}</span><b>${esc(v) || '選擇'}</b>${ICON.down}</button>` : ''}${ref?.length ? `<p class="lastref">上次${drop ? '接著' : `第 ${nv + 1} ${unitN(e)}`}　<b>${esc(ref.map(s => fmtSet(s, e)).join(' → '))}</b></p>` : ''}<div class="steps">${cardio ? step('r', '時間（分）', 1) + step('w', wl, 1) : step('w', wl, 1) + step('r', e.type === 'time' ? '秒數' : '次數')}</div>
      <div class="row"><button class="btn grow" data-add>${drop ? '記遞減' : `記第 ${n + 1} ${unitN(e)}`}</button>${drop ? '<button class="btn ghost" style="background:var(--card)" data-drop-off>取消</button>' : ''}</div></div>
      ${!drop && LG.length > nv + 1 ? `<p class="mute later">上次後面還有：<span class="num">${LG.slice(nv + 1).map(g => esc(g.map(s => fmtSet(s, e)).join(' → '))).join('、')}</span></p>` : ''}
    </div>
    <div class="row between" style="margin-top:10px"><span class="mute">${drop ? '' : n && S.date === today() ? `<span id="rest" data-t="${lastT}"></span>` : n ? '' : last ? `上次 ${md(last.date)}：${nSets(last.sets)} ${unitN(e)}` : hist(it.ex).some(h => h.date < S.date) ? '這個做法第一次記' : e.type === 'w' ? '第一次做，先抓輕一點' : '第一次記'}</span>${multi && !drop ? `<span class="row"><button class="text" data-unss>移出組合</button></span>` : ''}</div></div>`;
}
function blockCard(b, i) {
  const has = !S.dropFor && b.some(x => S.open === x.id), split = b.length === 1 && new Set(b[0].sets.map(vOf)).size > 1;
  return `<section class="card block" aria-label="組合 ${i + 1}"><div class="row between block-head"><button class="mute grow blockt" data-fold="${esc(b[0].id)}" aria-label="收合或展開組合 ${i + 1}">組合 ${i + 1}${b.length > 1 ? '，輪流做' : ''}</button>${b.length > 1 ? `<button class="text" data-del-block="${esc(b[0].id)}">刪除整個組合</button>` : ''}</div>
    ${b.map(exCard).join('')}
    ${has ? `<div class="block-foot">${split ? `<button class="text" data-split="${esc(b[0].id)}">依做法拆成不同組合</button>` : ''}<button class="text" data-ss="${esc(b.at(-1).id)}">＋ 在這個組合加動作</button></div>` : ''}</section>`;
}
function viewLog() {
  const w = wo(S.date), items = w?.items || [], isT = S.date === today();
  const parts = [...new Set(items.filter(i => i.sets.length).map(i => ex(i.ex).part))], n = items.reduce((a, i) => a + nSets(i.sets), 0);
  const bk = DB.cfg.backup, stale = dates().length >= 5 && (!bk || (Date.now() - bk) > 30 * 864e5);
  return `<div class="head"><div class="grow"><div class="datepick"><h1>${longDate(S.date)}</h1>${ICON.down}<input type="date" id="pickday" value="${S.date}" max="${today()}" aria-label="選擇記錄日期"></div><p class="mute">${n ? `${parts.join('、')}，共 ${n} 組` : isT ? '今天還沒開始' : '這天沒有紀錄'}</p></div>
    <div class="row" style="gap:6px"><button class="icon" data-shift="-1" aria-label="前一天">${ICON.prev}</button><button class="icon" data-shift="1" aria-label="後一天" ${isT ? 'disabled' : ''}>${ICON.next}</button><button class="icon" data-settings aria-label="設定與備份">${ICON.gear}</button></div></div>
  ${isT ? '' : `<button class="btn ghost wide" data-today style="margin-bottom:12px;background:var(--card)">回到今天</button>`}
  ${stale && isT ? `<div class="note row between" style="background:var(--card)"><span>${bk ? '超過 30 天沒備份了' : '還沒備份過紀錄'}</span><button class="text" data-settings>去備份</button></div>` : ''}
  ${blocks(items).map(blockCard).join('')}
  ${items.length ? `<button class="btn ${S.open ? 'ghost' : ''} wide" data-pick ${S.open ? 'style="background:var(--card)"' : ''}>新增組合</button>${n ? `<button class="btn ghost wide" style="margin-top:8px;background:var(--card)" data-copy="${S.date}">複製${isT ? '今天' : '這天'}的文字</button><button class="btn ghost wide" style="margin-top:8px;background:transparent" data-move="${S.date}">日期記錯了？移到別天</button>` : ''}`
    : `<div class="card empty"><h2>要練哪一台？</h2><p class="mute">每次新增都是一個組合，同一個動作換握法再做，就另開一個組合。</p><button class="btn wide" data-pick>選第一個動作</button></div>`}`;
}
function setOpen(k) { if (S.open && S.open !== k) { S.recent = S.open; delete S.all[S.open]; } S.open = k; S.dropFor = null; render(); if (k) showForm(); }
function goDay(d) { if (!d || d > today()) return; S.date = S.day = d; S.month = d.slice(0, 7); S.open = null; S.dropFor = null; S.draft = {}; render(); }
// 把某天的紀錄（全部或勾選的動作）移到另一天；目標日原有的紀錄不變，移過去的加在後面
function moveSheet(from) {
  const src = wo(from).items.filter(i => i.sets.length), y = toDate(from); y.setDate(y.getDate() - 1);
  const d = sheet('移到別天', `<label class="mute">從 ${longDate(from)} 移到<input class="field" type="date" id="to" value="${ymd(y)}" max="${today()}" style="margin-top:4px"></label>
    <fieldset class="picks"><legend class="mute">要移動的動作</legend>${src.map((i, k) => `<label><input type="checkbox" value="${k}" checked><span class="grow">${esc(ex(i.ex).name)}${vOf(i.sets[0]) ? `<br><span class="mute">${esc(vOf(i.sets[0]))}</span>` : ''}</span><span class="mute">${nSets(i.sets)} 組</span></label>`).join('')}</fieldset>
    <p class="note" id="mi" hidden></p><button class="btn wide" id="ok"></button>`);
  const to = $('#to', d), picks = () => [...d.querySelectorAll('.picks input:checked')].map(c => src[+c.value]);
  const upd = () => {
    const t = to.value, p = picks(), ok = t && t !== from && t <= today() && p.length, has = ok && wo(t)?.items.some(i => i.sets.length);
    $('#ok', d).disabled = !ok; $('#ok', d).textContent = ok ? `移到 ${longDate(t)}` : !p.length ? '先勾選動作' : t === from ? '請選不同的日期' : '請選今天或之前的日期';
    $('#mi', d).hidden = !has; if (has) $('#mi', d).textContent = '那天已經有紀錄，會加在後面，原本的不會被蓋掉。';
  };
  d.addEventListener('input', upd); upd();
  $('#ok', d).onclick = async () => {
    const t = to.value, p = picks(), old = [from, t].map(x => [x, wo(x) && JSON.parse(JSON.stringify(wo(x)))]);
    const T = DB.workouts[t] ||= { date: t, items: [] }, F = wo(from);
    for (const i of p) T.items.push({ ...i });
    F.items = F.items.filter(i => !p.includes(i) && (i.sets.length || p.length < src.length));
    for (const w of [T, F]) for (const i of w.items) if (i.ss && w.items.filter(x => x.ss === i.ss).length < 2) delete i.ss;
    const after = [from, t].map(x => clone(wo(x))); d.close(); await saveWo(t); await saveWo(from); goDay(t); // 先寫入新日期再清舊的，中途中斷也不會遺失
    toast(`已移到 ${md(t)}`, async () => { for (const [k, [x, w]] of old.entries()) await undoTo(x, w, after[k]); goDay(from); });
  };
}
// 一天的訓練轉成文字，例如「腿後彎舉 3組 腿推 3組」
const COPY_FMT = [['line', '排成一行，只有組數'], ['rows', '一個動作一行，只有組數'], ['full', '一個動作一行，含重量次數']];
function dayText(day, fmt = DB.cfg.copy || 'line') {
  const out = [];
  blocks(wo(day)?.items || []).forEach(b => {
    const list = b.filter(i => i.sets.length).map(i => ({ i, id: i.ex }));
    for (const { i, id } of list) {
      const e = ex(id), parts = groups(i.sets).reduce((m, g) => { const v = vOf(g[0]); m.set(v, [...(m.get(v) || []), ...g]); return m; }, new Map());
      for (const [v, sets] of parts) {
        const name = v.replace(/・|（.*?）/g, '') + e.name, n = nSets(sets), min = e.type === 'cardio' ? sets.reduce((s, x) => s + x.r, 0) : 0, det = groups(sets).map(g => g.map(s => fmtSet(s, e)).join(' → ')).join('、');
        const same = fmt !== 'full' && out.find(o => o.name === name);
        if (!same) out.push({ name, n, min, det });
        else { same.n += n; same.min += min; }
      }
    }
  });
  return out.map(o => `${o.name} ${fmt === 'full' ? o.det : o.min ? `${n1(o.min)}分` : `${o.n}組`}`).join(fmt === 'line' ? ' ' : '\n');
}
async function copyDay(day) {
  const t = dayText(day);
  try { await navigator.clipboard.writeText(t); toast(t.length > 16 ? `已複製：${t.replace(/\n/g, ' ').slice(0, 15)}…` : `已複製：${t.replace(/\n/g, ' ')}`); }
  catch { const d = sheet('長按選取來複製', `<textarea class="field" readonly style="min-height:140px">${esc(t)}</textarea>`); $('textarea', d).select(); }
}
function tickRest() {
  const r = $('#rest'); if (!r) return;
  const s = Math.floor((Date.now() - r.dataset.t) / 1000);
  r.textContent = r.dataset.t > 0 && s < 1200 ? `距上一組 ${Math.floor(s / 60)}:${pad(s % 60)}` : '';
}
setInterval(tickRest, 1000);

function addItem(id, mate, v) { // mate = 加進哪一筆所在的組合；省略就是新組合
  const w = DB.workouts[S.date] ||= { date: S.date, items: [] }, m = mate && itOf(mate), it = { id: newId(), ex: id, sets: [], ...(v != null ? { v } : {}) };
  if (m) { m.ss ||= 's' + newId(); it.ss = m.ss; w.items.splice(w.items.indexOf(ssOf(w, m).at(-1)) + 1, 0, it); }
  else w.items.push(it);
  S.dropFor = null; S.open = m && !m.sets.length ? m.id : it.id; saveWo(S.date);
  if (location.hash !== '#log' && location.hash) location.hash = '#log'; else render();
  setTimeout(() => $(`[data-ex="${CSS.escape(S.open)}"]`)?.scrollIntoView({ block: 'center' }), 30);
}
// 改動當天的動作清單，並提供復原
const clone = x => x && JSON.parse(JSON.stringify(x));
const keyed = sets => { const c = {}; return sets.map(s => { const k = s.t + '|' + (c[s.t] = (c[s.t] || 0) + 1); return [k, s]; }); };
function undoTo(day, old, after) { // old = 改動前、after = 改動後，現在的資料可能又多記了幾組
  const cur = wo(day), res = clone(old) || { date: day, items: [] };
  for (const c of cur?.items || []) {
    const f = after?.items.find(i => i.id === c.id), o = res.items.find(i => i.id === c.id);
    if (!f) { res.items.push(clone(c)); continue; } // 之後才新增的動作
    const was = new Map(keyed(f.sets)), now = new Map(keyed(c.sets)), to = o || res.items.find(i => i.ex === c.ex); if (!to) continue;
    const mine = new Map(keyed(to.sets));
    for (const [k, s] of now) if (!was.has(k)) to.sets.push(clone(s)); else if (mine.has(k) && JSON.stringify(s) !== JSON.stringify(was.get(k))) Object.assign(mine.get(k), clone(s));
    for (const k of was.keys()) if (!now.has(k) && mine.has(k)) to.sets.splice(to.sets.indexOf(mine.get(k)), 1);
    if (c.v !== f.v) to.v = c.v;
  }
  for (const f of after?.items || []) if (!cur?.items.some(c => c.id === f.id)) res.items = res.items.filter(i => i.id !== f.id); // 之後才刪掉的
  DB.workouts[day] = res; return saveWo(day);
}
function changeItems(msg, fn) {
  const day = S.date, was = S.open, old = clone(wo(day)); fn(wo(day)); const after = clone(wo(day)); S.dropFor = null; S.draft = {}; saveWo(day); render();
  toast(msg, () => { undoTo(day, old, after); if (S.date === day) S.open = wo(day)?.items.some(i => i.id === was) ? was : null; S.draft = {}; render(); });
}
const delEx = k => { const it = itOf(k); changeItems(`已刪除 ${ex(it.ex).name}`, w => removeItems(w, [it])); };
const removeItems = (w, list) => { for (const i of list) { if (i.ss) leaveSS(w, i); w.items.splice(w.items.indexOf(i), 1); if (S.open === i.id) S.open = null; } };
function splitItem(k) { changeItems('已依做法拆開', w => {
  const it = w.items.find(i => i.id === k), parts = groups(it.sets).reduce((p, g) => { const v = vOf(g[0]), x = p.find(q => q.v === v); if (x) x.sets.push(...g); else p.push({ id: newId(), ex: it.ex, v, sets: [...g] }); return p; }, []);
  w.items.splice(w.items.indexOf(it), 1, ...parts); S.open = parts.at(-1).id;
}); }
function leaveSS(w, it) { const k = it.ss; delete it.ss; const r = w.items.filter(i => i.ss === k); if (r.length === 1) delete r[0].ss; }
// 看起來像打錯的數字，存之前先問；回傳問句，正常就回傳空字串
function odd(e, s, before) {
  const kg = conv(s.w, s.u, 'kg'), b = before && conv(before.w, before.u, 'kg');
  if (e.type === 'cardio') return s.r > 300 || s.w > 100 ? fmtSet(s, e) : '';
  if (kg > 500 || s.r > (e.type === 'time' ? 1800 : 100)) return fmtSet(s, e);
  return e.type === 'w' && b >= 5 && kg > b * 2 && kg - b > 20 ? `${fmtSet(s, e)}，是目前最重 ${fmtSet(before, e)} 的兩倍以上` : '';
}
const sure = async (e, s, before) => { const q = odd(e, s, before); return !q || await confirmBox('數字確定嗎？', q, '沒錯，存檔'); };
// 讓「記第 N 組」留在看得到的地方，不被底部選單蓋住
function showForm() {
  const f = $('.entry'), b = $('[data-add]'), x = $('.dropbtn'); if (!b) return;
  const R = e => e.getBoundingClientRect(), low = innerHeight - 88, top = Math.min(R(f).top, x ? R(x).top : 1e9), bottom = Math.max(R(b).bottom, x ? R(x).bottom : 0);
  const dy = bottom > low ? Math.min(bottom - low, Math.max(R(f).top - 8, R(b).bottom - low)) : top < 8 ? Math.max(top - 8, bottom - low) : 0;
  if (dy) scrollBy({ top: dy, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
let guard = 0; // 剛記完的一瞬間版面會往下移，忽略緊接著的第二下，免得改到下一組
for (const t of ['mousedown', 'click']) document.addEventListener(t, ev => { if (Date.now() < guard && ev.target.closest?.('.entry,.dropbtn')) { ev.preventDefault(); ev.stopPropagation(); } }, true);
async function addSet() {
  const it = cur(), id = it.ex, e = ex(id), d = draftFor(it), drop = isDrop(it);
  if (!(d.r > 0)) return toast(e.type === 'cardio' ? '先填時間' : e.type === 'time' ? '先填秒數' : '次數要大於 0');
  if (d.w == null && (e.type === 'w' || e.type === 'assist')) return toast('先填重量');
  if (e.type !== 'cardio' && d.r % 1) return toast(e.type === 'time' ? '秒數要是整數' : '次數要是整數');
  const u = pref(id).unit, v = drop ? vOf(it.sets.at(-1)) : curV(it), before = record(id, v), s = { w: d.w || 0, r: d.r, u, t: Date.now() };
  if (drop) s.drop = 1; else it.v = v; if (v) s.v = v;
  if (!await sure(e, s, before)) return;
  guard = Date.now() + 400; it.sets.push(s); delete S.draft[it.id + ':d']; if (!drop) delete S.draft[it.id]; S.dropFor = null; saveWo(S.date);
  const g = ssOf(wo(S.date), it); if (g.length > 1 && !drop) S.open = g[(g.indexOf(it) + 1) % g.length].id; // 組合裡有多個動作：記完自動換下一個
  render(); showForm();
  if (before && better(e, s, before, u) && (e.type === 'cardio' || Math.abs(metric(e, s, u) - metric(e, before, u)) > 1e-6)) toast(`新紀錄：${v ? v + ' ' : ''}${fmtSet(s, e)}`);
}
function optSheet() {
  const it = itOf(S.open), id = it.ex, d = sheet(ex(id).name, `${optChips(id, curV(it))}<button class="btn wide" id="ok" style="margin-top:16px">${it.sets.length ? '套用到接下來的組' : '套用'}</button>${it.sets.length ? '<button class="btn ghost wide" id="nb" style="margin-top:8px">用這個做法另開組合</button>' : ''}<p class="mute" style="margin-top:10px">再點一次可以取消選取。${it.sets.length ? '已經記好的組，點那一組就能改。' : ''}</p>`);
  wireChips(d);
  $('#ok', d).onclick = () => { it.v = readChips(d); S.draft = {}; saveWo(S.date); d.close(); render(); };
  if ($('#nb', d)) $('#nb', d).onclick = () => { const v = readChips(d); d.close(); addItem(id, null, v); };
}
function delSet(i) {
  const k = cur().id; changeItems('已刪除這一組', w => {
    const it = w.items.find(x => x.id === k), [s] = it.sets.splice(i, 1);
    if (!s.drop && it.sets[i]?.drop) delete it.sets[i].drop; // 刪掉主組時，後面的遞減補上來當主組
  });
}
function editSet(i) {
  const it = cur(), id = it.ex, e = ex(id), s = it.sets[i], c = e.type === 'cardio';
  const d = sheet(`${e.name} 第 ${nSets(it.sets.slice(0, i + 1))} 組${s.drop ? '（接續）' : ''}`, `<div class="grid2"><label>${c ? '距離（km）' : `重量（${s.u}）`}<input class="field" id="w" inputmode="decimal" value="${n1(s.w)}"></label><label>${c ? '時間（分）' : e.type === 'time' ? '秒數' : '次數'}<input class="field" id="r" inputmode="decimal" value="${n1(s.r)}"></label></div>${i && canDrop(e) ? `<label class="check"><input type="checkbox" id="dp" ${s.drop ? 'checked' : ''}><span>接在上一組後面（遞減），不另外算一組</span></label>` : ''}${OPTS[id] && !s.drop ? optChips(id, vOf(s)) : ''}
    <div class="row" style="margin-top:16px"><button class="btn bad" id="del">刪除</button><button class="btn grow" id="ok">儲存</button></div>`);
  wireChips(d);
  $('#ok', d).onclick = async () => {
    const w = num($('#w', d).value) ?? (e.type === 'w' || e.type === 'assist' ? null : 0), r = num($('#r', d).value);
    if (w == null) return toast('先填重量'); if (!(r > 0)) return toast('次數或時間要大於 0'); if (!c && r % 1) return toast(e.type === 'time' ? '秒數要是整數' : '次數要是整數');
    if ((w !== s.w || r !== s.r) && !await sure(e, { ...s, w, r }, bestOf(e, hist(id).flatMap(h => h.sets).filter(x => x !== s && vOf(x) === vOf(s)), s.u))) return;
    Object.assign(s, { w, r }); const dp = $('#dp', d), wasDrop = !!s.drop, chips = OPTS[id] && !wasDrop, chain = groups(it.sets).find(g => g.includes(s)), setV = (list, v) => { for (const x of list) if (v) x.v = v; else delete x.v; };
    if (dp && dp.checked && !wasDrop) { setV(chain, vOf(it.sets[i - 1])); s.drop = 1; }
    else { if (dp && !dp.checked) delete s.drop; if (chips) { const v = readChips(d); setV(chain, v); if (it.sets.at(-1) === chain.at(-1)) it.v = v; } }
    S.draft = {}; saveWo(S.date); d.close(); render(); };
  $('#del', d).onclick = () => { d.close(); delSet(i); };
}
const num = v => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) && x >= 0 ? x : null; };

/* ---------- 選動作／器械清單 ---------- */
function exList(mode) {
  const recent = {}; dates().forEach(d => wo(d).items.forEach(i => i.sets.length && (recent[i.ex] = d)));
  const q = S.q.trim().toLowerCase();
  const hit = allEx().filter(e => (S.part === '全部' || e.part === S.part || ALSO[e.id]?.includes(S.part)) && q.split(/\s+/).every(w => (e.name + e.eq.join() + e.part + ' ' + (ALIAS[e.id] || '')).toLowerCase().includes(w)));
  const fixed = new Set(GYM.equipment.固定式), other = new Set(GYM.other), rank = e => S.part !== '全部' && e.part !== S.part ? 3 : recent[e.id] ? 0 : e.eq.some(x => fixed.has(x)) ? 1 : e.eq.length && e.eq.every(x => other.has(x)) ? 2.5 : 2;
  hit.sort((a, b) => rank(a) - rank(b) || (recent[b.id] || '').localeCompare(recent[a.id] || '') || PARTS.indexOf(a.part) - PARTS.indexOf(b.part));
  return hit.map(e => `<div class="listrow" style="padding:0"><button class="grow" style="text-align:left;padding:10px 0" data-${mode}="${esc(e.id)}"><b>${esc(e.name)}</b><br><span class="mute">${esc(e.part)}，${esc(e.eq.join('、') || '自訂動作')}</span></button>
    ${mode === 'choose' ? `<button class="text" style="margin:0" data-info="${esc(e.id)}">要領</button>` : `<span class="mute">${recent[e.id] ? md(recent[e.id]) : ''}</span>`}</div>`).join('')
    || `<p class="mute" style="padding:18px 0">找不到「${esc(S.q)}」，可以用下面的按鈕自己加。</p>`;
}
const filters = () => `<input class="field" id="q" type="search" placeholder="搜尋動作或器械" value="${esc(S.q)}" aria-label="搜尋動作或器械"><div class="chips wrap">${['全部', ...PARTS].map(p => `<button class="chip" data-part="${p}" aria-pressed="${S.part === p}">${p}</button>`).join('')}</div>`;
function wireFilters(root, mode) {
  const upd = () => { $('#exl', root).innerHTML = exList(mode); root.querySelectorAll('[data-part]').forEach(b => b.setAttribute('aria-pressed', b.dataset.part === S.part)); };
  $('#q', root).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  $('#q', root).oninput = e => { S.q = e.target.value; upd(); };
  root.querySelectorAll('[data-part]').forEach(b => b.onclick = () => { S.part = b.dataset.part; upd(); });
}
function picker(mate) {
  S.q = ''; S.part = '全部';
  const d = sheet(mate ? '加進這個組合的動作' : '新增組合', `<div class="stickyf">${filters()}</div><div id="exl">${exList('choose')}</div><button class="btn ghost wide" id="new" style="margin-top:14px">新增自訂動作</button>`);
  d.classList.add('tall'); wireFilters(d, 'choose');
  $('#exl', d).addEventListener('click', e => { const b = e.target.closest('[data-choose]'); if (b) { d.close(); addItem(b.dataset.choose, mate); } });
  $('#new', d).onclick = () => customForm(id => { d.close(); addItem(id, mate); });
}
function customForm(done) {
  const d = sheet('新增自訂動作', `<p class="mute" style="margin-bottom:14px">同一種器械有好幾台、重量感不同時，也可以分開建，例如「坐姿胸推（gym80）」。</p>
    <label class="mute">名稱<input class="field" id="cn" value="${esc(S.q)}"></label>
    <label class="mute" style="display:block;margin-top:12px">部位<select class="field" id="cp">${PARTS.map(p => `<option ${p === S.part ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="mute" style="display:block;margin-top:12px">記錄方式<select class="field" id="ct"><option value="w">重量與次數</option><option value="bw">徒手次數，可加重</option><option value="assist">輔助重量（越輕越強）</option><option value="time">撐住的秒數</option><option value="cardio">時間與距離</option></select></label>
    <button class="btn wide" id="ok" style="margin-top:18px">新增</button>`, null, true);
  $('#ok', d).onclick = async () => {
    const name = $('#cn', d).value.trim(); if (!name) return toast('先填名稱');
    if (allEx().some(x => x.name === name)) return toast('已經有同名的動作了，換個名稱');
    const e = { id: 'c' + Date.now(), name, eq: [], part: $('#cp', d).value, type: $('#ct', d).value };
    DB.custom.push(e); await saveKV('custom'); d.close(); done(e.id);
  };
}
function viewGym() {
  return `<div class="head"><div><h1>器械與要領</h1></div></div><div class="card">${filters()}<div id="exl">${exList('info')}</div>
    <button class="btn ghost wide" data-custom style="margin-top:14px">新增自訂動作</button></div>
    <p class="mute" style="padding:0 4px">有些是常見機型，場館不一定有。清單裡沒有的可以自己新增。要領是一般原則，不舒服就停，或請現場人員協助。</p>`;
}
function info(id) {
  const e = ex(id), p = pref(id), rec = record(id), h = hist(id);
  const pts = h.map(x => ({ date: x.date, v: metric(e, bestOf(e, x.sets, p.unit), p.unit) }));
  const list = (t, a) => a ? `<h3 style="margin-top:14px">${t}</h3><ul class="cues">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const d = sheet(e.name, `<p class="mute">${esc(e.part)}${e.eq.length ? `　${esc(e.eq.join('、'))}` : ''}</p>
    <section><h3><label for="nt">我的筆記</label></h3><textarea class="field" id="nt" style="margin-top:6px" placeholder="座椅、握把、手感，想到什麼就寫什麼。訓練時會顯示在這個動作上。">${esc(p.note)}</textarea></section>
    ${tab()[0] === 'gym' && !e.gone ? '<button class="btn wide" id="go" style="margin-top:14px">加到今天的訓練</button>' : ''}<section>${list('準備姿勢', e.prep)}${list('怎麼做', e.move)}${list('避免', e.avoid)}</section>
    <section><h3>進步</h3>${rec ? `<p style="margin-top:6px"><span class="big">${esc(fmtSet(rec, e))}</span><br><span class="mute">${metricName(e)}${rec.v ? `（${esc(rec.v)}）` : ''}，${rec.date.replace(/-/g, '/')}</span></p>` : ''}${chart(pts, metricUnit(e))}
      ${h.slice(-6).reverse().map(x => `<div class="listrow"><span>${md(x.date)}</span><span class="num" style="text-align:right">${esc(fmtSets(x.sets, e))}</span></div>`).join('')}</section>
    ${e.type === 'cardio' ? '' : `<section class="grid2"><label>重量單位<select class="field" id="un"><option ${p.unit === 'kg' ? 'selected' : ''}>kg</option><option ${p.unit === 'lb' ? 'selected' : ''}>lb</option></select></label>
      <label>＋／− 每次增減<select class="field" id="st">${[.5, 1, 1.25, 2, 2.5, 4.5, 5, 7, 10, 15].map(x => `<option ${x === stepOf(id) ? 'selected' : ''}>${x}</option>`).join('')}</select></label></section>`}
    ${id[0] === 'c' && DB.custom.some(c => c.id === id) ? '<button class="btn bad wide" id="rm" style="margin-top:14px">從清單移除這個動作</button>' : ''}`, render);
  if ($('#go', d)) $('#go', d).onclick = () => { d.close(); S.date = today(); addItem(id); };
  $('#nt', d).oninput = ev => setPref(id, { note: ev.target.value });
  if ($('#un', d)) {
    $('#un', d).onchange = ev => { setPref(id, { unit: ev.target.value, step: null }); S.draft = {}; d.close(); info(id); };
    $('#st', d).onchange = ev => setPref(id, { step: +ev.target.value });
  }
  if ($('#rm', d)) $('#rm', d).onclick = () => { const c = DB.custom.find(c => c.id === id); c.gone = true; saveKV('custom'); d.close(); toast('已移除，舊紀錄還在', () => { delete c.gone; saveKV('custom'); render(); }); };
}

/* ---------- 日曆 ---------- */
const SHORT = { 手臂: '臂', 腿臀: '腿', 核心: '核', 全身: '全', 有氧: '氧' };
const partsOf = d => [...new Set((wo(d)?.items || []).filter(i => i.sets.length).map(i => ex(i.ex).part))].sort((a, b) => PARTS.indexOf(a) - PARTS.indexOf(b));
function viewCal() {
  const [y, m] = S.month.split('-').map(Number), first = new Date(y, m - 1, 1).getDay(), len = new Date(y, m, 0).getDate();
  const ds = Array.from({ length: len }, (_, i) => `${S.month}-${pad(i + 1)}`), trained = ds.filter(d => partsOf(d).length);
  const items = (wo(S.day)?.items || []).filter(i => i.sets.length), ib = DB.inbody.filter(x => x.date === S.day);
  return `<div class="head"><div><h1>${y} 年 ${m} 月</h1><p class="mute">練了 ${trained.length} 天，${trained.reduce((a, d) => a + wo(d).items.reduce((b, i) => b + nSets(i.sets), 0), 0)} 組</p></div>
    <div class="row"><button class="icon" data-mon="-1" aria-label="上個月">${ICON.prev}</button><button class="icon" data-mon="1" aria-label="下個月">${ICON.next}</button></div></div>
  <div class="card"><div class="cal">${[...WEEK].map(w => `<span>${w}</span>`).join('')}${'<div></div>'.repeat(first)}
    ${ds.map(d => { const p = partsOf(d), b = DB.inbody.some(x => x.date === d); return `<button class="day ${p.length ? 'has' : ''} ${d === today() ? 'today' : ''}" data-day="${d}" aria-pressed="${d === S.day}" aria-label="${longDate(d)} ${p.join('、')}${b ? ' InBody' : ''}">${+d.slice(8)}<em>${p.slice(0, 4).map(x => SHORT[x] || x).join('')}</em>${b ? '<em>InBody</em>' : ''}</button>`; }).join('')}</div></div>
  <div class="card"><div class="row between"><h2>${longDate(S.day)}</h2>${S.day <= today() ? `<span class="row" style="gap:20px">${items.length ? `<button class="text" data-copy="${S.day}">複製</button><button class="text" data-move="${S.day}">改日期</button>` : ''}<button class="text" data-goto="${S.day}">${items.length ? '編輯' : '補記這天'}</button></span>` : ''}</div>
    ${items.map(i => `<button class="listrow" data-info="${esc(i.ex)}"><span>${esc(ex(i.ex).name)}</span><span class="num mute" style="text-align:right">${esc(fmtSets(i.sets, ex(i.ex)))}</span></button>`).join('')}
    ${ib.map(x => `<div class="listrow"><span>InBody</span><span class="num mute">${n1(x.weight)} kg，體脂 ${x.pbf ? n1(x.pbf) + '%' : '未填'}</span></div>`).join('')}
    ${items.length || ib.length ? '' : '<p class="mute">沒有紀錄</p>'}</div>`;
}

/* ---------- 進步 ---------- */
function viewProg() {
  const ids = [...new Set(dates().flatMap(d => wo(d).items.filter(i => i.sets.length).map(i => i.ex)))].map(id => ({ id, h: hist(id) })).sort((a, b) => b.h.at(-1).date.localeCompare(a.h.at(-1).date));
  if (!ids.length) return `<div class="head"><h1>進步</h1></div><div class="card empty"><h2>記錄後就會出現曲線</h2><p class="mute">每個動作的重量變化和個人紀錄都會放在這裡。</p><a href="#log"><button class="btn wide">去記第一組</button></a></div>`;
  if (!ids.some(x => x.id === S.prog)) S.prog = (ids.find(x => x.h.length > 1) || ids[0]).id;
  const e = ex(S.prog), u = pref(S.prog).unit, vs = [...new Set(hist(S.prog).flatMap(x => x.sets.map(vOf)))];
  if (vs.length < 2) S.pv = 'all'; else if (S.pv !== 'all' && !vs.includes(S.pv?.slice(1))) { const cnt = x => hist(S.prog).flatMap(h => h.sets).filter(s => vOf(s) === x).length; S.pv = '=' + [...vs].sort((p, q) => cnt(q) - cnt(p))[0]; } // 預設看最常做的那種，不同做法不混在一條線
  const v = S.pv === 'all' ? undefined : S.pv.slice(1), rec = record(S.prog, v), h = hist(S.prog).map(x => ({ ...x, sets: x.sets.filter(s => v === undefined || vOf(s) === v) })).filter(x => x.sets.length);
  return `<div class="head"><h1>進步</h1></div>
  <div class="card"><label class="mute" for="ps">動作</label><select class="field" id="ps">${ids.map(x => `<option value="${esc(x.id)}" ${x.id === S.prog ? 'selected' : ''}>${esc(ex(x.id).name)}</option>`).join('')}</select>
    ${vs.length > 1 ? `<div class="chips wrap">${[...vs.map(x => ['=' + x, x || '未標註']), ['all', '全部']].map(([k, n]) => `<button class="chip" data-pv="${esc(k)}" aria-pressed="${S.pv === k}">${esc(n)}</button>`).join('')}</div>` : ''}
    <p style="margin-top:14px"><span class="big">${esc(fmtSet(rec, e))}</span><br><span class="mute">個人紀錄${rec.v ? `（${esc(rec.v)}）` : ''}，${rec.date.replace(/-/g, '/')}</span></p>
    <p class="mute" style="margin-top:14px">每次訓練的${metricName(e)}（${metricUnit(e)}）${lower(e) ? '，往下是進步' : ''}</p>${chart(h.map(x => ({ date: x.date, v: metric(e, bestOf(e, x.sets, u), u) })), metricUnit(e))}${e.type === 'cardio' && h.some(x => x.sets.some(s => s.w)) ? `<p class="mute" style="margin-top:14px">每次的總距離（km）</p>${chart(h.map(x => ({ date: x.date, v: Math.round(x.sets.reduce((t, s) => t + s.w, 0) * 100) / 100 })).filter(x => x.v), 'km')}` : ''}</div>
  <div class="card"><h2 style="margin-bottom:6px">個人紀錄</h2>${ids.map(({ id }) => { const r = record(id); return `<button class="listrow" data-info="${esc(id)}"><span>${esc(ex(id).name)}</span><span style="text-align:right"><b class="num">${esc(fmtSet(r, ex(id)))}</b><br><span class="mute">${r.v ? esc(r.v) + '，' : ''}${md(r.date)}</span></span></button>`; }).join('')}</div>`;
}

/* ---------- InBody ---------- */
const IBF = [['weight', '體重', 'kg'], ['smm', '骨骼肌重', 'kg'], ['pbf', '體脂率', '%'], ['fat', '體脂肪重', 'kg'], ['bmr', '基礎代謝', 'kcal'], ['score', 'InBody 分數', '分']];
const SEG = [['la', '左臂肌肉'], ['ra', '右臂肌肉'], ['tr', '軀幹肌肉'], ['ll', '左腿肌肉'], ['rl', '右腿肌肉']];
function viewBody() {
  const L = DB.inbody, a = L.at(-1), b = L.at(-2);
  const tile = ([k, n, u]) => { const dv = a[k] && b?.[k] ? a[k] - b[k] : null; return `<div><span class="mute">${n}</span><div class="big">${a[k] ? n1(a[k]) : '–'}<small>${u}</small></div><span class="mute num">${dv == null ? '' : (dv > 0 ? '+' : dv < 0 ? '−' : '±') + n1(Math.abs(Math.round(dv * 10) / 10))}</span></div>`; };
  return `<div class="head"><div><h1>InBody</h1><p class="mute">${a ? `最近一次 ${a.date.replace(/-/g, '/')}${b ? `，和 ${md(b.date)} 相比` : ''}` : '還沒有紀錄'}</p></div></div>
  <div class="card">${a ? `<div class="tiles" style="margin-bottom:14px">${IBF.slice(0, 3).map(tile).join('')}</div>${L.length > 2 ? `<p class="mute" style="margin:-4px 0 14px">從 ${L[0].date.replace(/-/g, '/')} 到現在：${IBF.slice(0, 4).filter(([k]) => a[k] && L[0][k]).map(([k, n, u]) => { const x = Math.round((a[k] - L[0][k]) * 10) / 10; return `${n} ${x > 0 ? '+' : x < 0 ? '−' : '±'}${n1(Math.abs(x))}${u}`; }).join('、')}</p>` : ''}` : '<h2>拍下報告，手機會自己讀數字</h2><p class="mute" style="margin:4px 0 14px">在手機上處理，不會上傳，沒網路也能用。存檔前你可以先核對。</p>'}
    <label class="btn wide" style="display:grid;place-items:center">拍報告<input type="file" accept="image/*" capture="environment" data-photo hidden></label>
    <div class="row" style="margin-top:8px"><label class="btn ghost grow" style="display:grid;place-items:center">選相簿照片<input type="file" accept="image/*" data-photo hidden></label><button class="btn ghost grow" data-manual>自己輸入</button></div></div>
  ${a ? IBF.slice(0, 4).map(([k, n, u]) => `<div class="card"><h3>${n}（${u}）</h3>${chart(L.filter(x => x[k]).map(x => ({ date: x.date, v: x[k] })), u)}</div>`).join('') + `
  <div class="card"><h2>歷次紀錄</h2><div class="scroll"><table><tr><th>日期</th><th>體重</th><th>骨骼肌</th><th>體脂率</th><th>體脂重</th><th></th></tr>${[...L].reverse().map(x => `<tr><td>${x.date.slice(2).replace(/-/g, '/')}</td>${['weight', 'smm', 'pbf', 'fat'].map(k => `<td>${x[k] ? n1(x[k]) : '–'}</td>`).join('')}<td><button class="text" style="margin:0" data-ib="${esc(x.id)}">看</button></td></tr>`).join('')}</table></div></div>` : ''}`;
}
async function ibForm(rec, blob, read) {
  const isNew = !rec, r = rec || { id: 'ib' + Date.now(), date: today() };
  if (!blob && r.photo) blob = await tx('photos', 'readonly', s => s.get(r.id)).catch(() => null);
  const url = blob && URL.createObjectURL(blob);
  const f = (k, n, u) => `<label>${n}${u ? `（${u}）` : ''}<input class="field" name="${k}" inputmode="decimal" value="${r[k] ?? ''}"></label>`;
  const d = sheet(isNew ? '新增 InBody' : 'InBody 紀錄', `${url ? `<button class="photobtn" id="zoom" aria-label="放大照片"><img class="photo" src="${url}" alt="InBody 報告照片"><span>點一下放大</span></button>` : ''}<p class="note" id="st" ${read ? '' : 'hidden'}></p>
    <div class="grid2"><label style="grid-column:1/-1">日期<input class="field" type="date" name="date" value="${r.date}" max="${today()}"></label>${IBF.map(x => f(...x)).join('')}</div>
    <details style="margin-top:16px" ${SEG.some(([k]) => r[k]) ? 'open' : ''}><summary class="mute" style="min-height:44px;line-height:44px">部位別肌肉量（選填）</summary><div class="grid2">${SEG.map(([k, n]) => f(k, n, 'kg')).join('')}</div></details>
    <div class="row" style="margin-top:18px">${isNew ? '' : '<button class="btn bad" id="del">刪除</button>'}<button class="btn grow" id="ok">儲存</button></div>`, () => url && URL.revokeObjectURL(url), true);
  const el = k => $(`[name=${k}]`, d), st = $('#st', d), say = (t, c = '') => { st.hidden = !t; st.textContent = t; st.className = 'note ' + c; };
  const vals = () => Object.fromEntries([...IBF, ...SEG].map(([k]) => [k, num(el(k).value)]).filter(x => x[1]));
  const verify = () => { const c = InBody.check(vals()); if (c) say(c, 'bad'); else if (c === '') say('體重、體脂率、體脂肪重互相吻合', 'good'); else say(''); };
  let touched = new Set(), busy = false;
  d.addEventListener('input', e => { touched.add(e.target.name); if (!busy && e.target.name !== 'date') verify(); });
  $('#ok', d).onclick = async () => {
    const v = vals(); if (!v.weight) return toast('至少要填體重'); if (!el('date').value) return toast('先選日期');
    if (el('date').value > today()) return toast('日期不能是未來');
    if (v.weight < 20 || v.weight > 300) return toast('體重看起來不對，是不是漏了小數點？');
    if (v.pbf && (v.pbf < 1 || v.pbf > 75)) return toast('體脂率看起來不對，是不是漏了小數點？');
    if ((v.smm && v.smm >= v.weight) || (v.fat && v.fat >= v.weight)) return toast('骨骼肌和體脂肪不會比體重還重，請再看一下');
    const near = DB.inbody.filter(x => x.id !== r.id && x.date <= el('date').value).at(-1), same = DB.inbody.find(x => x.id !== r.id && x.date === el('date').value);
    if (near && Math.abs(v.weight - near.weight) > near.weight * .15 && !await confirmBox('體重確定嗎？', `${n1(v.weight)} kg，和 ${md(near.date)} 的 ${n1(near.weight)} kg 差很多。`, '沒錯，存檔')) return;
    if (same && !await confirmBox('這天已經有一筆', `${md(same.date)} 已經有 ${n1(same.weight)} kg 的紀錄，要用這筆取代嗎？`, '取代')) return;
    const o = { id: r.id, date: el('date').value, ...v, photo: !!blob };
    try { if (blob && isNew) await save('photos', s => s.put(blob, o.id)); await save('inbody', s => s.put(o)); } catch { return; }
    if (same) { await save('inbody', s => s.delete(same.id)); DB.inbody = DB.inbody.filter(x => x !== same); }
    DB.inbody = DB.inbody.filter(x => x.id !== o.id).concat(o).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    d.close(); render(); toast('已儲存');
  };
  if ($('#zoom', d)) $('#zoom', d).onclick = () => { const z = sheet('報告照片', `<div class="zoom"><img src="${url}" alt="InBody 報告照片"></div>`); z.classList.add('tall'); };
  if ($('#del', d)) $('#del', d).onclick = async () => {
    await save('inbody', s => s.delete(r.id)); DB.inbody = DB.inbody.filter(x => x.id !== r.id); d.close(); render();
    toast('已刪除', async () => { await save('inbody', s => s.put(r)); DB.inbody = DB.inbody.concat(r).sort((a, b) => a.date.localeCompare(b.date)); render(); });
  };
  if (!read) return;
  busy = true;
  try {
    const x = await InBody.read(read, t => d.isConnected && say(t));
    if (!d.isConnected) return;
    for (const k of ['date', ...IBF.map(i => i[0])]) if (x[k] && !touched.has(k) && (k !== 'date' || x.date <= today()) && (k !== 'smm' || x.smmSure)) el(k).value = x[k];
    const miss = ['weight', 'smm', 'pbf', 'fat'].filter(k => !el(k).value).map(k => IBF.find(i => i[0] === k)[1]);
    if (!x.weight) say(x.align < .6 ? '找不到 InBody 270 的報告版面。把整張報告拍進畫面、盡量拍正再試一次，或直接在下面輸入。' : '報告找到了，但數字不夠清楚。避開反光和陰影再拍一次，或直接在下面輸入。', 'bad');
    else if (miss.length) say(`${miss.join('、')}沒把握，請對照照片補上${x.ok ? '，其餘已驗算通過' : '，其他數字也核對一下'}。`, 'bad');
    else if (x.ok) say(`數字互相驗算通過${x.date ? '' : '，但日期沒讀到，請確認日期'}。骨骼肌重沒有算式可以驗，存檔前瞄一眼照片。`, 'good');
    else say('讀到了，但沒有足夠數字可以驗算，請逐項核對。');
  } catch (err) { console.error(err); if (d.isConnected) say('辨識時出了問題，請直接在下面輸入。', 'bad'); }
  busy = false;
}
async function onPhoto(file) {
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return toast('這個檔案打不開，請選 JPG 或 PNG'); }
  const small = await new Promise(r => InBody.toCanvas(bmp, 1600).toBlob(r, 'image/jpeg', 0.82));
  ibForm(null, small, file);
}

/* ---------- 設定與備份 ---------- */
const b64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
const snapshot = () => ({ app: 'gym-log', v: 1, at: new Date().toISOString(), workouts: Object.values(DB.workouts), inbody: DB.inbody, prefs: DB.prefs, custom: DB.custom });
async function exportData() {
  const photos = {};
  for (const x of DB.inbody) if (x.photo) { const p = await tx('photos', 'readonly', s => s.get(x.id)); if (p) photos[x.id] = await b64(p); }
  const blob = new Blob([JSON.stringify({ ...snapshot(), photos })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `gym-log-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9e3);
  DB.cfg.backup = Date.now(); await saveKV('cfg'); toast('備份已下載');
}
async function importData(file) {
  let j; try { j = JSON.parse(await file.text()); if (j.app !== 'gym-log' || !Array.isArray(j.workouts) || !Array.isArray(j.inbody)) throw 0; } catch { return toast('這不是 Gym Log 的備份檔'); }
  if (!await confirmBox('匯入備份', `備份裡有 ${j.workouts.length} 天訓練、${j.inbody.length} 筆 InBody。同一天的紀錄會以備份為準，其他保留。`, '匯入')) return;
  await mergeData(j); document.querySelectorAll('dialog').forEach(d => d.close()); render(); toast('匯入完成');
}
async function mergeData(j) {
  for (const w of j.workouts) { DB.workouts[w.date] = norm(w); await save('workouts', s => s.put(w)); }
  for (const x of j.inbody) { DB.inbody = DB.inbody.filter(y => y.id !== x.id).concat(x); await save('inbody', s => s.put(x)); }
  for (const [k, v] of Object.entries(j.photos || {})) if (/^data:image\//.test(v)) { const [h, b] = v.split(','); const blob = new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))], { type: h.slice(5, h.indexOf(';')) }); await save('photos', s => s.put(blob, k)); }
  DB.inbody.sort((a, b) => a.date.localeCompare(b.date)); Object.assign(DB.prefs, j.prefs);
  for (const c of j.custom || []) if (!DB.custom.some(x => x.id === c.id)) DB.custom.push(c);
  await saveKV('prefs'); await saveKV('custom');
}
/* ---------- GitHub 自動備份（private repo） ----------
   可以跟其他專案共用一個 repo：只讀寫自己的資料夾 <dir>/data.json 與 <dir>/photos/<id>.jpg。權杖只存在這支手機，不會進備份檔。
   只有「雲端版本＝這支手機上次看到的版本」才會覆蓋，避免新手機的空資料蓋掉舊備份。 */
const gitSha = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-1', await new Blob([`blob ${blob.size}\0`, blob]).arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('');
const Sync = {
  c: null, timer: 0, busy: false, // c = { repo, dir, token, sha, dirty, at, err, photos: [] }
  keep() { return tx('kv', 'readwrite', s => this.c ? s.put(this.c, 'gh') : s.delete('gh')).catch(console.error); },
  async api(path, opt = {}) {
    const r = await fetch(`https://api.github.com/repos/${this.c.repo}${path}`, { cache: 'no-store', ...opt, headers: { Authorization: `Bearer ${this.c.token}`, Accept: 'application/vnd.github+json', ...opt.headers } });
    if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { status: r.status });
    return r;
  },
  say(e) {
    return !e.status ? '連不上網路，有網路時會自動再試' : e.status === 401 ? '權杖失效或過期，請重新產生一組' : e.status === 403 ? '權杖沒有寫入權限，或 GitHub 暫時限制請求' : e.status === 404 ? '找不到這個 repo，或權杖沒有開放它' : e.status === 409 || e.status === 422 ? '雲端有另一份較新的備份，請先按「從 GitHub 還原」' : `GitHub 回應錯誤（${e.status}）`;
  },
  path(f) { return '/contents/' + (this.c.dir ? this.c.dir + '/' : '') + f; },
  remoteSha() { return this.api(this.path('data.json')).then(r => r.json()).then(j => j.sha, e => { if (e.status === 404) return null; throw e; }); },
  async put(path, blob, sha) {
    const content = (await b64(blob)).split(',')[1];
    return (await (await this.api(this.path(path), { method: 'PUT', body: JSON.stringify({ message: `${this.c.dir || 'gym-log'}: backup ${today()}`, content, ...(sha ? { sha } : {}) }) })).json()).content.sha;
  },
  touch() { if (!this.c) return; this.c.dirty = (this.c.dirty || 0) + 1; this.keep(); this.later(15e3); },
  later(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.push(), ms); },
  async push() {
    if (!this.c || this.busy || !this.c.dirty) return;
    if (!dates().length && !DB.inbody.length) return; // 沒資料就不備份
    const c = this.c, mark = c.dirty; this.busy = true;
    try {
      const cur = await this.remoteSha();
      if (cur && cur === c.pending) c.sha = cur; // 上次其實有傳成功，只是沒收到回應
      if (cur !== (c.sha || null)) throw Object.assign(new Error('conflict'), { status: 409, conflict: true });
      for (const x of DB.inbody) if (x.photo && !c.photos.includes(x.id)) {
        const p = await tx('photos', 'readonly', s => s.get(x.id));
        if (p) await this.put(`photos/${x.id}.jpg`, p).catch(e => { if (e.status !== 422) throw e; }); // 422 = 已經傳過
        c.photos.push(x.id);
      }
      const body = new Blob([JSON.stringify(snapshot(), null, 1)]);
      c.pending = await gitSha(body); await this.keep();
      c.sha = await this.put('data.json', body, c.sha);
      c.at = Date.now(); c.err = ''; if (c.dirty === mark) c.dirty = 0; else this.later(15e3);
      DB.cfg.backup = c.at; await saveKV('cfg');
    } catch (e) {
      console.warn(e);
      if ((e.status === 409 || e.status === 422) && !e.conflict) { c.err = 'repo 正在被其他程式更新，稍後會自動再試'; this.later(2e4); } // 不是資料衝突，只是同時有人 commit
      else c.err = this.say(e);
    }
    this.busy = false; if (this.c === c) await this.keep(); this.show();
  },
  async restore() {
    const c = this.c, sha = await this.remoteSha(); if (!sha) throw new Error('empty');
    const raw = { headers: { Accept: 'application/vnd.github.raw+json' } }, j = await (await this.api(this.path('data.json'), raw)).json();
    if (j.app !== 'gym-log' || !Array.isArray(j.workouts) || !Array.isArray(j.inbody)) throw new Error('format');
    for (const x of j.inbody) if (x.photo && /^[\w-]+$/.test(x.id)) {
      const p = await this.api(this.path(`photos/${x.id}.jpg`), raw).then(r => r.blob()).catch(e => { if (e.status === 404) return null; throw e; });
      if (p) { const b = new Blob([p], { type: 'image/jpeg' }); await save('photos', s => s.put(b, x.id)); if (!c.photos.includes(x.id)) c.photos.push(x.id); }
    }
    await mergeData(j); c.sha = sha; c.err = ''; await this.keep(); this.later(2e3); return j;
  },
  status() { const c = this.c; return c.err ? c.err : this.busy ? '備份中…' : c.dirty ? '有新紀錄，等待備份' : c.at ? `已備份，${ymd(new Date(c.at)).replace(/-/g, '/')} ${pad(new Date(c.at).getHours())}:${pad(new Date(c.at).getMinutes())}` : '已連線'; },
  show() { const e = $('#gh-st'); if (e && this.c) { e.textContent = this.status(); e.className = 'note' + (this.c.err ? ' bad' : ''); } },
};
addEventListener('online', () => Sync.later(1e3));
document.addEventListener('visibilitychange', () => { if (document.hidden) Sync.push(); });
function ghForm() {
  const def = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] + '/' : '';
  const d = sheet('連接 GitHub 備份', `<p class="mute">需要一個 private repo，和一組只能存取它的權杖（fine-grained token，Contents 設為 Read and write）。權杖只存在這支手機。</p>
    <label class="mute" style="display:block;margin-top:14px">Repo<input class="field" id="gr" value="${esc(def)}" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="帳號/repo 名稱"></label>
    <label class="mute" style="display:block;margin-top:12px">資料夾<input class="field" id="gd" value="gym-log" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    <label class="mute" style="display:block;margin-top:12px">權杖<input class="field" id="gt" type="password" autocomplete="off" placeholder="github_pat_…"></label>
    <p class="note bad" id="ge" style="margin-top:14px" hidden></p><button class="btn wide" id="ok" style="margin-top:14px">連接</button>`, null, true);
  const err = t => { $('#ge', d).hidden = !t; $('#ge', d).textContent = t; };
  $('#ok', d).onclick = async () => {
    const repo = $('#gr', d).value.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, ''), token = $('#gt', d).value.trim(), dir = $('#gd', d).value.trim().replace(/^\/+|\/+$/g, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) return err('請填 repo（帳號/名稱）和權杖');
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(dir)) return err('資料夾請用英文、數字、- 或 _');
    err(''); $('#ok', d).disabled = true; $('#ok', d).textContent = '檢查中…';
    Sync.c = { repo, dir, token, sha: null, dirty: 1, at: 0, err: '', photos: [] };
    try {
      if (!(await (await Sync.api('')).json()).private) throw new Error('public');
      const has = await Sync.remoteSha();
      await Sync.keep(); document.querySelectorAll('dialog').forEach(x => x.close());
      if (has) {
        if (await confirmBox('雲端已經有備份', '要先把雲端的紀錄合併到這支手機嗎？同一天的紀錄會以雲端為準。', '還原並合併')) await ghRestore();
        else { Sync.c.err = Sync.say({ status: 409 }); await Sync.keep(); }
      } else { toast('已連接，開始備份'); await Sync.push(); }
      settings();
    } catch (e) { Sync.c = null; Sync.keep(); if (d.isConnected) { err(e.message === 'public' ? '這個 repo 是公開的，身體數據不適合放。請改成 private 再連接。' : Sync.say(e)); $('#ok', d).disabled = false; $('#ok', d).textContent = '連接'; } }
  };
}
async function ghRestore() {
  try { const j = await Sync.restore(); render(); toast(`已還原 ${j.workouts.length} 天訓練、${j.inbody.length} 筆 InBody`); }
  catch (e) { toast(e.message === 'empty' ? '雲端還沒有備份' : e.message === 'format' ? '雲端的備份檔格式不對' : Sync.say(e)); }
}
async function settings() {
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  const d = sheet('設定與備份', `<p>紀錄存在這支手機。換手機、清除瀏覽器資料或解除安裝都會消失，記得備份。</p>
    <p class="mute" style="margin:8px 0 16px">${DB.cfg.backup ? `上次備份 ${ymd(new Date(DB.cfg.backup)).replace(/-/g, '/')}` : '還沒備份過'}。${kept ? '系統已允許長期保存。' : '系統尚未允許長期保存，安裝到主畫面後通常就會允許。'}</p>
    <h3><label for="cf">複製文字的格式</label></h3><select class="field" id="cf" style="margin:6px 0 22px">${COPY_FMT.map(([k, n]) => `<option value="${k}" ${k === (DB.cfg.copy || 'line') ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <h3>GitHub 自動備份</h3>${Sync.c ? `<p class="mute">${esc(Sync.c.repo + (Sync.c.dir ? '/' + Sync.c.dir : ''))}</p><p class="note" id="gh-st" style="margin:8px 0"></p>
      <button class="btn wide" id="gp">立即備份</button><div class="row" style="margin-top:8px"><button class="btn ghost grow" id="gg">從 GitHub 還原</button><button class="btn ghost grow" id="gx">中斷連接</button></div>`
      : `<p class="mute" style="margin:4px 0 10px">連接後，記錄完會自動存到你的 private repo。</p><button class="btn wide" id="gc">連接 GitHub</button>`}
    <h3 style="margin:22px 0 8px">手動備份</h3><button class="btn ghost wide" id="ex">下載備份檔</button><label class="btn ghost wide" style="display:grid;place-items:center;margin-top:8px">匯入備份檔<input type="file" accept=".json,application/json" id="im" hidden></label>
    ${installEvt ? '<button class="btn ghost wide" id="ins" style="margin-top:8px">安裝到主畫面</button>' : ''}`);
  $('#cf', d).onchange = e => { DB.cfg.copy = e.target.value; saveKV('cfg'); };
  Sync.show();
  if ($('#gc', d)) $('#gc', d).onclick = ghForm;
  if ($('#gp', d)) {
    $('#gp', d).onclick = async () => { Sync.c.dirty ||= 1; $('#gh-st').textContent = '備份中…'; await Sync.push(); Sync.show(); };
    $('#gg', d).onclick = async () => { if (await confirmBox('從 GitHub 還原', '會把雲端的紀錄合併到這支手機，同一天的紀錄以雲端為準。', '還原')) { d.close(); await ghRestore(); } };
    $('#gx', d).onclick = async () => { if (await confirmBox('中斷連接', '會刪掉這支手機上的權杖並停止自動備份。雲端的備份不會被刪除。', '中斷')) { clearTimeout(Sync.timer); Sync.c = null; await Sync.keep(); d.close(); settings(); } };
  }
  $('#ex', d).onclick = exportData; $('#im', d).onchange = e => e.target.files[0] && importData(e.target.files[0]);
  if ($('#ins', d)) $('#ins', d).onclick = () => { installEvt.prompt(); installEvt = null; d.close(); };
}
let installEvt; addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });

/* ---------- 路由與事件 ---------- */
const TABS = [['log', '訓練', viewLog], ['cal', '日曆', viewCal], ['prog', '進步', viewProg], ['body', 'InBody', viewBody], ['gym', '器械', viewGym]];
const tab = () => TABS.find(t => '#' + t[0] === location.hash) || TABS[0];
function render() {
  const t = tab();
  $('#view').innerHTML = t[2]();
  $('#tabs').innerHTML = TABS.map(([k, n]) => `<a href="#${k}" ${k === t[0] ? 'aria-current="page"' : ''}>${ICON[k]}${n}</a>`).join('');
  if (t[0] === 'gym') wireFilters($('#view'), 'info');
  if (t[0] === 'prog' && $('#ps')) $('#ps').onchange = e => { S.prog = e.target.value; S.pv = null; render(); };
  tickRest();
}
addEventListener('hashchange', () => { document.querySelectorAll('dialog').forEach(d => d.close()); S.q = ''; S.part = '全部'; render(); scrollTo(0, 0); });
// 跨日重新打開時跳回今天
let seen = today(); document.addEventListener('visibilitychange', () => { if (!document.hidden && seen !== today()) { if (S.date === seen) S.date = today(); S.day = today(); S.month = today().slice(0, 7); seen = today(); S.open = null; render(); } });
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('info' in d) info(d.info);
  else if ('open' in d) setOpen(d.open || null);
  else if ('fold' in d) { const b = blocks(wo(S.date).items).find(x => x[0].id === d.fold), on = b.find(x => x.id === (S.dropFor || S.open)); setOpen(on ? null : (b.find(x => x.id === S.recent) || b[0]).id); }
  else if ('all' in d) { S.all[d.all] = !S.all[d.all]; render(); }
  else if ('dropOn' in d) { S.dropFor = d.dropOn; guard = Date.now() + 300; render(); showForm(); }
  else if ('dropOff' in d) { delete S.draft[S.dropFor + ':d']; S.dropFor = null; guard = Date.now() + 300; render(); showForm(); }
  else if ('opts' in d) optSheet();
  else if ('pv' in d) { S.pv = d.pv; render(); }
  else if ('ss' in d) picker(d.ss);
  else if ('unss' in d) changeItems('已移出組合', w => { const it = itOf(S.open), g = ssOf(w, it), rest = g.filter(x => x !== it); w.items.splice(w.items.indexOf(it), 1); w.items.splice(w.items.indexOf(rest.at(-1)) + 1, 0, it); leaveSS(w, it); });
  else if ('delSet' in d) delSet(+d.delSet);
  else if ('delEx' in d) delEx(d.delEx);
  else if ('delBlock' in d) { const b = blocks(wo(S.date).items).find(x => x[0].id === d.delBlock); changeItems(b.length > 1 ? '已刪除組合' : `已刪除 ${ex(b[0].ex).name}`, w => removeItems(w, b)); }
  else if ('split' in d) splitItem(d.split);
  else if ('pick' in d) picker();
  else if ('add' in d) addSet();
  else if ('edit' in d) editSet(+d.edit);
  else if ('step' in d) { if (!held) stepBy(d); }
  else if ('shift' in d) { const x = toDate(S.date); x.setDate(x.getDate() + +d.shift); goDay(ymd(x)); }
  else if ('move' in d) moveSheet(d.move);
  else if ('copy' in d) copyDay(d.copy);
  else if ('settings' in d) settings();
  else if ('today' in d) { S.date = today(); S.open = null; S.dropFor = null; render(); }
  else if ('day' in d) { S.day = d.day; render(); }
  else if ('mon' in d) { const [y, m] = S.month.split('-').map(Number); S.month = ymd(new Date(y, m - 1 + +d.mon, 1)).slice(0, 7); render(); }
  else if ('goto' in d) { S.date = d.goto; S.open = null; S.dropFor = null; location.hash = '#log'; }
  else if ('custom' in d) customForm(id => { render(); info(id); toast('已新增，可以直接加到今天的訓練'); });
  else if ('manual' in d) ibForm();
  else if ('ib' in d) ibForm(DB.inbody.find(x => x.id === d.ib));
});
function stepBy(d) { const it = cur(), f = draftFor(it), c = ex(it.ex).type === 'cardio', st = d.step === 'r' ? (ex(it.ex).type === 'time' ? 5 : 1) : c ? 0.5 : stepOf(it.ex); f[d.step] = Math.max(0, Math.round((f[d.step] + st * d.dir) * 100) / 100); $(`[data-in=${d.step}]`).value = n1(f[d.step]); }
// 長按 +/− 連續增減
let held = false, holdT;
document.addEventListener('pointerdown', e => {
  held = false; clearTimeout(holdT); const b = e.target.closest?.('[data-step]'); if (!b) return;
  const go = () => { held = true; if (b.isConnected) { stepBy(b.dataset); holdT = setTimeout(go, 90); } }; holdT = setTimeout(go, 450);
});
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => clearTimeout(holdT));
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-step],[data-swipe]')) e.preventDefault(); });
// 左右滑動刪除：動作（標題列）或單一組
let sw = null, swiped = 0;
document.addEventListener('pointerdown', e => {
  const h = e.target.closest?.('[data-swipe]'); sw = null; if (!h || e.button || !e.isPrimary || e.target.closest('input')) return;
  const b = h.closest('.block'), el = h.dataset.swipe.startsWith('set') ? h : b.querySelectorAll('.exrow').length > 1 ? h.closest('.exrow') : b;
  sw = { h, el, x: e.clientX, y: e.clientY, dx: 0, on: false, id: e.pointerId };
});
document.addEventListener('pointermove', e => {
  if (!sw || e.pointerId !== sw.id) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return void (sw = null); if (Math.abs(dx) < 12) return; sw.on = true; clearTimeout(holdT); sw.el.classList.add('swiping'); try { sw.h.setPointerCapture(e.pointerId); } catch { /* 指標已結束 */ } }
  sw.dx = dx; sw.el.style.transform = `translateX(${dx}px)`; sw.el.classList.toggle('will', Math.abs(dx) > swipeMin(sw.el));
});
// 滑動中由 app 接手，避免瀏覽器把它當成捲動慣性而吃掉下一次點擊
let took = false;
document.addEventListener('touchstart', () => { took = false; }, { passive: true });
document.addEventListener('touchmove', e => { if ((sw && sw.on) || e.target.closest?.('.sheet-head')) { took = true; if (e.cancelable) e.preventDefault(); } }, { passive: false });
document.addEventListener('touchend', e => { if (took && e.cancelable) e.preventDefault(); }, { passive: false });
const swipeMin = el => Math.min(120, el.offsetWidth * .33);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, e => {
  if (!sw || e.pointerId !== sw.id) return; const s = sw; sw = null; if (!s.on) return; if (e.pointerType === 'mouse') swiped = Date.now(); // 觸控滑動本來就不會觸發點擊
  const back = () => { s.el.classList.remove('swiping', 'will'); s.el.style.transform = ''; };
  if (t === 'pointercancel' || Math.abs(s.dx) <= swipeMin(s.el)) return back();
  const [k, v] = s.h.dataset.swipe.split(':'); s.el.classList.remove('swiping'); s.el.style.transform = `translateX(${Math.sign(s.dx) * 110}%)`;
  setTimeout(() => k === 'set' ? delSet(+v) : delEx(v), 140);
});
document.addEventListener('click', e => { if (Date.now() - swiped < 80) { e.stopPropagation(); e.preventDefault(); swiped = 0; } }, true);
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset?.in) e.target.blur(); });
document.addEventListener('input', e => { const k = e.target.dataset?.in; if (k) draftFor(cur())[k] = num(e.target.value); });
document.addEventListener('focusin', e => { if (e.target.matches?.('input[inputmode]')) e.target.select(); });
document.addEventListener('change', e => { if (e.target.id === 'pickday') goDay(e.target.value); });
document.addEventListener('click', e => { if (e.target.id === 'pickday') try { e.target.showPicker(); } catch { /* 瀏覽器會自己開 */ } });
document.addEventListener('change', e => { if ('photo' in (e.target.dataset || {}) && e.target.files[0]) { onPhoto(e.target.files[0]); e.target.value = ''; } });

(async () => {
  try {
    idb = await openDB();
    for (const w of await tx('workouts', 'readonly', s => s.getAll())) DB.workouts[w.date] = norm(w);
    DB.inbody = (await tx('inbody', 'readonly', s => s.getAll())).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (const k of ['prefs', 'custom', 'cfg']) DB[k] = await tx('kv', 'readonly', s => s.get(k)) || DB[k];
  } catch (e) { console.error(e); $('#view').innerHTML = '<div class="card empty"><h2>打不開手機的儲存空間</h2><p class="mute">請不要用無痕模式，然後重新整理。</p></div>'; return; }
  Sync.c = await tx('kv', 'readonly', s => s.get('gh')).catch(() => null) || null;
  S.open = wo(S.date)?.items.at(-1)?.id || null;
  render();
  navigator.storage?.persist?.();
  Sync.later(3e3);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
})();
