// ===== 📊 回測分頁：預設股票由 update.py 預先算好（DATA.backtest）；自己加入的股票在瀏覽器即時算一檔 =====
const BT = {code: null, strat: 'ma_cross', chart: null, cache: {}};
const BT_COL = {strat: '#4ea1ff', bh: '#f0c674', bench: '#9fb2c8'};
function btEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]); }
// ---- 與 backtest.py 相同的計算（瀏覽器版，給自選股用）----
function btSma(v, n) { const o = []; let s = 0; v.forEach((x, i) => { s += x; if (i >= n) s -= v[i - n]; o.push(i >= n - 1 ? s / n : null); }); return o; }
function btSim(S, want, cb, cs) {
  let eq = 1, pos = false, entry = null; const curve = [], trades = [];
  for (let i = 0; i < S.length; i++) {
    if (i > 0 && pos) eq *= S[i][2] / S[i - 1][2];
    if (i > 0) { const w = !!want[i - 1];
      if (w && !pos) { eq *= 1 - cb; pos = true; entry = [S[i][0], eq]; }
      else if (!w && pos) { eq *= 1 - cs; pos = false; trades.push({in: entry[0], out: S[i][0], ret: +((eq / entry[1] - 1) * 100).toFixed(2)}); } }
    curve.push(eq);
  }
  if (pos) trades.push({in: entry[0], out: null, ret: +((eq / entry[1] - 1) * 100).toFixed(2)});
  return [curve, trades];
}
function btMetrics(S, c, trades, hold) {
  const yrs = Math.max((new Date(S[S.length - 1][0]) - new Date(S[0][0])) / 864e5 / 365.25, 0.01);
  let pk = c[0], mdd = 0; c.forEach(v => { pk = Math.max(pk, v); mdd = Math.min(mdd, v / pk - 1); });
  const m = {total: +((c[c.length - 1] / c[0] - 1) * 100).toFixed(1), cagr: +((Math.pow(c[c.length - 1] / c[0], 1 / yrs) - 1) * 100).toFixed(1), mdd: +(mdd * 100).toFixed(1)};
  if (trades) { const cl = trades.filter(t => t.out); m.trades = cl.length; m.win = cl.length ? Math.round(cl.filter(t => t.ret > 0).length / cl.length * 100) : null; m.open = trades.some(t => !t.out); m.recent = trades.slice(-8).reverse(); }
  if (hold != null) m.exposure = Math.round(hold / c.length * 100);
  return m;
}
function btRevSig(days, rev) {
  return days.map(d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), dd = +d.slice(8, 10), k = y * 12 + (m - 1) - (dd > 10 ? 1 : 2);
    const ys = [0, 1, 2].map(i => rev[`${Math.floor((k - i) / 12)}-${String((k - i) % 12 + 1).padStart(2, '0')}`]);
    return ys.some(v => v == null) ? null : ys.every(v => v > 10); });
}
async function btLive(x) {   // 自選股：FinMind 日線（未含配息）＋月營收
  const tw = x.mk === 'tw', isEtf = tw && /^00/.test(x.code);
  const raw = tw ? await fm('TaiwanStockPrice', x.code, cDaysAgo(5 * 365 + 120)) : await fm('USStockPrice', x.code, cDaysAgo(5 * 365 + 120));
  const ser = raw.map(r => [String(r.date).slice(0, 10), tw ? r.close : (r.Adj_Close || r.Close)]).filter(r => r[1] > 0).map(r => [r[0], r[1], r[1]]);
  if (ser.length < 300) throw new Error('歷史資料不足（上市未滿約 1 年半），無法回測');
  const C = ser.map(s => s[1]), m20 = btSma(C, 20), m60 = btSma(C, 60);
  const start = new Date(ser[ser.length - 1][0]); start.setDate(start.getDate() - Math.round(5 * 365.25));
  let i0 = Math.max(60, ser.findIndex(s => s[0] >= cIso(start))); const S = ser.slice(i0);
  const cb = tw ? 0.001425 : 0.001, cs = tw ? 0.001425 + (isEtf ? 0.001 : 0.003) : 0.001;
  const want = {ma_cross: S.map((_, j) => m20[i0 + j] != null && m60[i0 + j] != null && m20[i0 + j] > m60[i0 + j]),
    ma60_exit: S.map((_, j) => m60[i0 + j] != null && C[i0 + j] > m60[i0 + j])};
  if (tw && !isEtf) {
    try { const rv = await fm('TaiwanStockMonthRevenue', x.code, cDaysAgo(7 * 365)); const by = {};
      rv.forEach(r => { by[`${r.revenue_year}-${String(r.revenue_month).padStart(2, '0')}`] = r.revenue; });
      const yoy = {}; Object.entries(by).forEach(([k, v]) => { const p = by[`${+k.slice(0, 4) - 1}${k.slice(4)}`]; if (p > 0) yoy[k] = (v / p - 1) * 100; });
      const sg = btRevSig(S.map(s => s[0]), yoy); if (sg.filter(v => v != null).length >= sg.length * 0.8) want.rev_mom = sg; } catch (e) {}
  }
  const m = {}, curves = {};
  for (const [k, w] of Object.entries(want)) { const [c, t] = btSim(S, w, cb, cs); m[k] = btMetrics(S, c, t, w.slice(0, -1).filter(Boolean).length); curves[k] = c; }
  curves.bh = S.map(s => s[2] / S[0][2] * (1 - cb)); m.bh = btMetrics(S, curves.bh);
  const B = ((DATA.backtest || {}).bench_daily || {})[x.mk];
  if (B) { const bm = Object.fromEntries(B); let b0 = null, last = null; const bc = [];
    for (const s of S) { if (bm[s[0]] != null) { last = bm[s[0]]; if (b0 == null) b0 = last; } bc.push(b0 ? last / b0 : null); }
    if (b0) { const f = bc.findIndex(v => v != null); for (let i = 0; i < f; i++) bc[i] = 1; curves.bench = bc; m.bench = btMetrics(S, bc); } }
  const idx = []; for (let i = 0; i < S.length; i += 10) idx.push(i); if (idx[idx.length - 1] !== S.length - 1) idx.push(S.length - 1);
  const curve = {d: idx.map(i => S[i][0])}; Object.entries(curves).forEach(([k, c]) => curve[k] = idx.map(i => c[i]));
  return {start: S[0][0], end: S[S.length - 1][0], m, curve, name: x.name, mk: x.mk, live: true};
}
// ---- 畫面 ----
function btList() {
  const pre = (DATA.backtest && DATA.backtest.items) || {};
  const all = [...(DATA.tw || []).map(x => ({...x, mk: 'tw'})), ...(DATA.us || []).map(x => ({...x, mk: 'us'}))];
  return all.map(x => ({code: x.code, name: x.name, mk: x.mk, pre: !!pre[x.code]}));
}
const BT_STRATS = [['ma_cross', '均線交叉（20／60 日線）'], ['ma60_exit', '跌破季線出場'], ['rev_mom', '營收動能（近 3 月年增都 > 10%）']];
function btPct(v, sg = true) { return v == null ? '—' : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${sg && v > 0 ? '+' : ''}${v.toFixed(1)}%</span>`; }
async function renderBacktest() {
  const el = document.getElementById('btbox'); if (!el) return;
  const L = btList();
  if (!L.length) { el.innerHTML = '<div class="panel empty">沒有可回測的股票。</div>'; return; }
  if (!BT.code || !L.some(x => x.code === BT.code)) BT.code = L[0].code;
  const it = L.find(x => x.code === BT.code);
  let r = (DATA.backtest && DATA.backtest.items || {})[it.code] || BT.cache[it.code];
  el.innerHTML = `<div class="panel" style="padding:12px 16px">
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
      <label style="color:var(--sub)">股票 <select id="bt_code">${L.map(x => `<option value="${btEsc(x.code)}"${x.code === BT.code ? ' selected' : ''}>${x.mk === 'tw' ? '台股' : '美股'} ${btEsc(x.code)} ${btEsc(x.name)}${x.pre ? '' : '（即時計算）'}</option>`).join('')}</select></label>
      <span style="color:var(--sub);font-size:13px">期間：近 5 年</span></div>
    <div class="rpre" style="margin-top:10px">${BT_STRATS.map(([k, t]) => `<button class="btn btst${k === BT.strat ? ' on' : ''}" data-k="${k}">${t}</button>`).join('')}</div>
    <div id="bt_body" style="margin-top:12px"></div></div>`;
  el.querySelector('#bt_code').onchange = e => { BT.code = e.target.value; renderBacktest(); };
  el.querySelectorAll('.btst').forEach(b => b.onclick = () => { BT.strat = b.dataset.k; renderBacktest(); });
  const body = el.querySelector('#bt_body');
  if (!r) {
    body.innerHTML = '<div class="wtip">這檔是自己加入的股票，正在用瀏覽器即時計算（約幾秒）…</div>';
    try { r = BT.cache[it.code] = await btLive(it); } catch (e) { body.innerHTML = `<div class="wtip">無法回測：${btEsc(e.message)}</div>`; return; }
    if (BT.code !== it.code) return;
  }
  const m = r.m, s = m[BT.strat];
  if (!s) { body.innerHTML = `<div class="wtip">${BT.strat === 'rev_mom' ? '營收動能策略只適用台股個股（ETF、美股沒有月營收），或這檔的月營收資料不足 5 年。' : '資料不足，無法回測。'}請換一個策略。</div>`; return; }
  const bn = ((DATA.backtest || {}).bench_name || {})[r.mk] || '大盤';
  const row = (t, x, col, tr) => `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${col};margin-right:6px"></span>${t}</td><td class="num">${x ? btPct(x.total) : '—'}</td><td class="num">${x ? btPct(x.cagr) : '—'}</td><td class="num">${x ? btPct(x.mdd, false) : '—'}</td>
    <td class="num">${tr && x.win != null ? x.win + '%' : '—'}</td><td class="num">${tr ? x.trades + (x.open ? '<span style="color:var(--sub);font-size:11px">＋持有中</span>' : '') : '—'}</td></tr>`;
  const st = BT_STRATS.find(z => z[0] === BT.strat)[1];
  body.innerHTML = `<div style="overflow-x:auto"><table class="rtab"><thead><tr><th></th><th>累積報酬</th><th>年化報酬</th><th>最大回撤</th><th>勝率</th><th>交易次數</th></tr></thead><tbody>
      ${row('策略：' + st, s, BT_COL.strat, true)}${row('直接買進持有', m.bh, BT_COL.bh)}${row('大盤：' + bn, m.bench, BT_COL.bench)}</tbody></table></div>
    ${s.trades != null && s.trades < 5 ? `<div class="wtip" style="color:#e8b04a;margin:8px 0 0">⚠️ 5 年只交易 ${s.trades} 次，樣本太少，勝率和報酬可能只是運氣，參考價值低。</div>` : ''}
    ${s.total != null && m.bh && m.bh.total != null && s.total < m.bh.total ? `<div class="wtip" style="margin:6px 0 0">📌 這個策略輸給「直接買進持有」，頻繁進出不一定比較好。</div>` : ''}
    <div id="bt_chart" style="height:300px;margin-top:12px"></div>
    <div class="wtip" style="margin-top:6px">${r.start} ～ ${r.end}｜策略持股時間約 ${s.exposure ?? '—'}%｜${r.live ? '自選股為瀏覽器即時計算，<b>未含配息</b>；' : '含配息再投入；'}訊號以當天收盤判斷、隔一個交易日收盤成交；台股計手續費 0.1425%（不打折）與證交稅，美股每次買賣 0.1%。過去績效不代表未來，僅供參考。<br>⚠️ 回測的盲點：只測近 5 年這一段行情（剛好多頭時，幾乎任何策略都會賺）；沒算到大跌時可能來不及賣、心理撐不住；策略是事後挑的，容易「看起來很準」。</div>
    ${s.recent && s.recent.length ? `<details style="margin-top:8px"><summary style="cursor:pointer;color:var(--sub)">最近 ${s.recent.length} 筆交易</summary><table class="rtab" style="margin-top:6px"><thead><tr><th>買進</th><th>賣出</th><th>報酬</th></tr></thead><tbody>
      ${s.recent.map(t => `<tr><td>${t.in}</td><td>${t.out || '持有中'}</td><td class="num">${btPct(t.ret)}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
  if (BT.chart) { try { BT.chart.remove(); } catch (e) {} BT.chart = null; }
  if (typeof LightweightCharts === 'undefined') return;
  const box = body.querySelector('#bt_chart');
  BT.chart = LightweightCharts.createChart(box, {height: 300, layout: {background: {color: 'transparent'}, textColor: '#9fb2c8'},
    grid: {vertLines: {color: 'rgba(36,64,95,.4)'}, horzLines: {color: 'rgba(36,64,95,.4)'}}, rightPriceScale: {borderColor: '#24405f'}, timeScale: {borderColor: '#24405f'},
    localization: {priceFormatter: v => (v * 100 - 100).toFixed(0) + '%'}});
  const add = (key, col) => { const c = r.curve[key]; if (!c) return;
    const sr = BT.chart.addLineSeries ? BT.chart.addLineSeries({color: col, lineWidth: 2, priceLineVisible: false, lastValueVisible: false})
      : BT.chart.addSeries(LightweightCharts.LineSeries, {color: col, lineWidth: 2, priceLineVisible: false, lastValueVisible: false});
    sr.setData(r.curve.d.map((d, i) => ({time: d, value: c[i]})).filter(p => p.value != null)); };
  add('bench', BT_COL.bench); add('bh', BT_COL.bh); add(BT.strat, BT_COL.strat);
  BT.chart.timeScale().fitContent();
  new ResizeObserver(() => BT.chart && BT.chart.applyOptions({width: box.clientWidth})).observe(box);
}
