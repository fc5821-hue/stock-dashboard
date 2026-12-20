// ===== 📉 技術指標：KD（9,3,3）、RSI（14）、MACD（12,26,9）、布林通道（20, 2 倍標準差）=====
let tchart = null, TMODE = 'kd', BBON = false;
function techCalc(s) {
  const C = s.c, H = s.h.map((v, i) => v ?? C[i]), L = s.l.map((v, i) => v ?? C[i]), n = C.length;
  // KD：RSV = (收盤 − 9 日最低) / (9 日最高 − 9 日最低)；K = 2/3 前K + 1/3 RSV；D = 2/3 前D + 1/3 K
  const K = [], D = []; let k = 50, d = 50;
  for (let i = 0; i < n; i++) {
    if (i < 8) { K.push(null); D.push(null); continue; }
    const hi = Math.max(...H.slice(i - 8, i + 1)), lo = Math.min(...L.slice(i - 8, i + 1));
    const rsv = hi === lo ? 50 : (C[i] - lo) / (hi - lo) * 100;
    k = k * 2 / 3 + rsv / 3; d = d * 2 / 3 + k / 3; K.push(k); D.push(d);
  }
  // RSI（Wilder 平滑）
  const R = Array(n).fill(null); let ag = 0, al = 0;
  for (let i = 1; i < n; i++) {
    const ch = C[i] - C[i - 1], g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= 14) { ag += g / 14; al += l / 14; if (i === 14) R[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); continue; }
    ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; R[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  // MACD
  const ema = (arr, p) => { const o = []; let e = null; const a = 2 / (p + 1); arr.forEach((v, i) => { if (v == null) { o.push(null); return; } e = e == null ? v : e + a * (v - e); o.push(e); }); return o; };
  const e12 = ema(C, 12), e26 = ema(C, 26), DIF = C.map((_, i) => i >= 25 ? e12[i] - e26[i] : null), SIG = ema(DIF, 9);
  const HIST = DIF.map((v, i) => v == null || SIG[i] == null || i < 33 ? null : v - SIG[i]);
  // 布林通道
  const MID = [], UP = [], LO = [];
  for (let i = 0; i < n; i++) {
    if (i < 19) { MID.push(null); UP.push(null); LO.push(null); continue; }
    const w = C.slice(i - 19, i + 1), m = w.reduce((t, v) => t + v, 0) / 20, sd = Math.sqrt(w.reduce((t, v) => t + (v - m) ** 2, 0) / 20);
    MID.push(m); UP.push(m + 2 * sd); LO.push(m - 2 * sd);
  }
  return {K, D, R, DIF, SIG: SIG.map((v, i) => i < 33 ? null : v), HIST, MID, UP, LO};
}
function techAlerts(a) {
  if (!a || !a.series || a.series.c.length < 40) return [];
  const t = techCalc(a.series), n = a.series.c.length - 1, c = a.series.c[n], out = [];
  const k = t.K[n], d = t.D[n], k0 = t.K[n - 1], d0 = t.D[n - 1];
  if (k != null && k0 != null) {
    if (k0 <= d0 && k > d && k < 30) out.push({level: 'up', text: `KD 低檔黃金交叉（K ${k.toFixed(0)}）`});
    if (k0 >= d0 && k < d && k > 70) out.push({level: 'down', text: `KD 高檔死亡交叉（K ${k.toFixed(0)}）`});
  }
  const r = t.R[n];
  if (r != null && r >= 80) out.push({level: 'info', text: `RSI ${r.toFixed(0)}，短線過熱`});
  if (r != null && r <= 20) out.push({level: 'info', text: `RSI ${r.toFixed(0)}，短線超跌`});
  const h = t.HIST[n], h0 = t.HIST[n - 1];
  if (h != null && h0 != null) {
    if (h0 <= 0 && h > 0) out.push({level: 'up', text: 'MACD 翻正（柱狀體由負轉正）'});
    if (h0 >= 0 && h < 0) out.push({level: 'down', text: 'MACD 翻負（柱狀體由正轉負）'});
  }
  if (t.UP[n] != null && c > t.UP[n]) out.push({level: 'info', text: '收盤突破布林上軌'});
  if (t.LO[n] != null && c < t.LO[n]) out.push({level: 'info', text: '收盤跌破布林下軌'});
  return out;
}
function applyTechAlerts() {
  for (const x of [...(DATA.tw || []), ...(DATA.us || [])]) if (x.a) { x.a.alerts = (x.a.alerts || []).concat(techAlerts(x.a)); x.a._tech = 1; }
}
function techSummary(a, kv) {   // 個股頁：目前數值＋白話判讀
  const t = techCalc(a.series), n = a.series.c.length - 1, c = a.series.c[n];
  const f = v => v == null ? '—' : v.toFixed(1);
  const k = t.K[n], d = t.D[n], r = t.R[n], h = t.HIST[n], up = t.UP[n], lo = t.LO[n];
  const kdT = k == null ? '' : k > 80 ? '高檔（偏熱）' : k < 20 ? '低檔（偏冷）' : k > d ? 'K 在 D 之上，偏多' : 'K 在 D 之下，偏空';
  const rT = r == null ? '' : r >= 80 ? '過熱' : r >= 70 ? '偏熱' : r <= 20 ? '超跌' : r <= 30 ? '偏弱' : '中性';
  const mT = h == null ? '' : (h > 0 ? '柱狀體為正，動能偏多' : '柱狀體為負，動能偏空') + (t.HIST[n - 1] != null && Math.abs(h) < Math.abs(t.HIST[n - 1]) ? '，力道減弱中' : '');
  const pb = up != null && up > lo ? (c - lo) / (up - lo) * 100 : null;
  const bT = pb == null ? '' : pb > 100 ? '在上軌之外' : pb < 0 ? '在下軌之外' : pb > 80 ? '靠近上軌' : pb < 20 ? '靠近下軌' : '在通道中間';
  return `<div class="dgrid" style="margin-top:10px">
    ${kv('KD（9,3,3）', `${f(k)} / ${f(d)}`, '', kdT)}
    ${kv('RSI（14）', f(r), r >= 80 ? 'up' : r <= 20 ? 'down' : '', rT)}
    ${kv('MACD 柱狀體', h == null ? '—' : (h > 0 ? '+' : '') + h.toFixed(2), h > 0 ? 'up' : h < 0 ? 'down' : '', mT)}
    ${kv('布林通道', pb == null ? '—' : pb.toFixed(0) + '%', '', bT)}
  </div><div class="rnote">KD、RSI 在 80 以上代表短線漲多、20 以下代表跌多；MACD 柱狀體由負轉正代表動能轉強；布林通道 % 表示收盤在上下軌之間的位置。技術指標只用過去股價計算，盤整時較準，遇到大趨勢常會「鈍化」（例如一路跌時 KD 一直停在低檔），只適合當參考。</div>`;
}
function drawTech(x, chart, RANGE, chartOpts) {
  const el = document.getElementById('tchart'); if (!el || !x.a || !x.a.series) return;
  const s = x.a.series, t = techCalc(s), n = s.d.length, from = Math.max(0, n - RANGE);
  if (tchart) { try { tchart.remove(); } catch (e) {} }
  tchart = LightweightCharts.createChart(el, {...chartOpts(el, 170)});
  const line = (arr, color, w = 1.5) => { const l = tchart.addLineSeries({color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false});
    l.setData(s.d.map((d, i) => arr[i] == null ? {time: d} : {time: d, value: +arr[i].toFixed(4)})); return l; };
  if (TMODE === 'kd') {
    const k = line(t.K, '#e8b04a'); line(t.D, '#4fa3e0');
    [80, 20].forEach(v => k.createPriceLine({price: v, color: 'rgba(159,178,200,.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true}));
  } else if (TMODE === 'rsi') {
    const r = line(t.R, '#b48ee0');
    [80, 20].forEach(v => r.createPriceLine({price: v, color: 'rgba(159,178,200,.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true}));
  } else {
    const hs = tchart.addHistogramSeries({priceLineVisible: false, lastValueVisible: false});
    hs.setData(s.d.map((d, i) => t.HIST[i] == null ? {time: d} : {time: d, value: +t.HIST[i].toFixed(4), color: t.HIST[i] >= 0 ? 'rgba(239,83,80,.7)' : 'rgba(34,160,107,.7)'}));
    line(t.DIF, '#e8b04a'); line(t.SIG, '#4fa3e0');
  }
  tchart.timeScale().setVisibleLogicalRange({from: from - 0.5, to: n + 2});
  if (chart) chart.timeScale().subscribeVisibleLogicalRangeChange(r => { if (r && tchart) tchart.timeScale().setVisibleLogicalRange(r); });
  const lg = document.getElementById('tlegend');
  if (lg) lg.innerHTML = TMODE === 'kd' ? '<span><i style="background:#e8b04a"></i>K</span><span><i style="background:#4fa3e0"></i>D</span><span>虛線：80 / 20</span>'
    : TMODE === 'rsi' ? '<span><i style="background:#b48ee0"></i>RSI 14</span><span>虛線：80 / 20</span>'
    : '<span><i style="background:#e8b04a"></i>DIF</span><span><i style="background:#4fa3e0"></i>訊號線</span><span>柱狀：DIF − 訊號線</span>';
}
// 斐波那契：取目前區間（預設近 6 個月）的最高、最低點。高點在後＝上漲後的回檔支撐；低點在後＝下跌後的反彈壓力
let FIBON = false;
const FIB_R = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
function fibCalc(s, range) {
  const n = s.c.length, i0 = Math.max(0, n - (range > 1000 ? 250 : range));
  let hi = -Infinity, lo = Infinity, ih = i0, il = i0;
  for (let i = i0; i < n; i++) { const h = s.h[i] ?? s.c[i], l = s.l[i] ?? s.c[i]; if (h > hi) { hi = h; ih = i; } if (l < lo) { lo = l; il = i; } }
  if (!(hi > lo)) return null;
  const up = ih > il;   // 先低後高：上漲波段
  const lv = FIB_R.map(r => ({r, p: up ? hi - (hi - lo) * r : lo + (hi - lo) * r}));
  return {hi, lo, up, dh: s.d[ih], dl: s.d[il], lv, c: s.c[n - 1]};
}
function fibSummary(a, kv, range) {
  const F = fibCalc(a.series, range || 120); if (!F) return '';
  const c = F.c, ps = F.lv.map(l => l.p).sort((x, y) => x - y);
  const below = ps.filter(p => p <= c).pop(), above = ps.find(p => p > c);
  const nm = p => { const l = F.lv.find(z => z.p === p); return l ? (l.r * 100).toFixed(1).replace('.0', '') + '%' : ''; };
  const fp = v => v == null ? '—' : v >= 100 ? v.toFixed(1) : v.toFixed(2);
  return `<div class="dgrid" style="margin-top:10px">
    ${kv('波段', F.up ? '上漲後回檔' : '下跌後反彈', '', `${F.up ? F.dl + ' 低 ' + fp(F.lo) + ' → ' + F.dh + ' 高 ' + fp(F.hi) : F.dh + ' 高 ' + fp(F.hi) + ' → ' + F.dl + ' 低 ' + fp(F.lo)}`)}
    ${kv('下方支撐', below == null ? '—' : fp(below), 'down', below == null ? '已低於波段低點' : '斐波那契 ' + nm(below))}
    ${kv('上方壓力', above == null ? '—' : fp(above), 'up', above == null ? '已高於波段高點' : '斐波那契 ' + nm(above))}
    ${kv('目前位置', below != null && above != null ? [nm(below), nm(above)].sort((p, q) => parseFloat(p) - parseFloat(q)).join('～') + ' 之間' : '—', '', '收盤 ' + fp(c))}
  </div><div class="rnote">各關卡：${F.lv.filter(l => l.r > 0 && l.r < 1).map(l => (l.r * 100).toFixed(1).replace('.0', '') + '% ' + fp(l.p)).join('、')}。斐波那契回檔：以圖上所選期間的最高、最低點為基準，常見的回檔／反彈關卡是 38.2%、50%、61.8%。切換 1 個月、6 個月等期間，高低點和關卡會跟著改變。關卡是很多人共同參考的位置，但不保證一定會止跌或止漲。</div>`;
}
function drawFib(x, chart, range) {
  if (!FIBON || !chart || !x.a || !x.a.series) return;
  const F = fibCalc(x.a.series, range); if (!F) return;
  const s = x.a.series, i0 = Math.max(0, s.d.length - (range > 1000 ? 250 : range));
  const COL = {0: '#9fb2c8', 0.236: '#7fc9a5', 0.382: '#4fa3e0', 0.5: '#e8b04a', 0.618: '#ef8a5a', 0.786: '#b48ee0', 1: '#9fb2c8'};
  for (const l of F.lv) {
    const ln = chart.addLineSeries({color: COL[l.r], lineWidth: 1, lineStyle: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false});
    ln.setData(s.d.slice(i0).map(d => ({time: d, value: +l.p.toFixed(4)})));
    ln.createPriceLine({price: l.p, color: COL[l.r], lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: (l.r * 100).toFixed(1).replace('.0', '') + '%', lineVisible: false});
  }
}
function drawBB(x, chart) {   // 布林通道疊在主圖
  if (!BBON || !chart || !x.a || !x.a.series) return;
  const s = x.a.series, t = techCalc(s);
  [[t.UP, 'rgba(240,198,116,.8)'], [t.MID, 'rgba(240,198,116,.45)'], [t.LO, 'rgba(240,198,116,.8)']].forEach(([arr, color]) => {
    const l = chart.addLineSeries({color, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false});
    l.setData(s.d.map((d, i) => arr[i] == null ? {time: d} : {time: d, value: +arr[i].toFixed(4)}));
  });
}
