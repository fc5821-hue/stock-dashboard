// ===== 盤中更新、我的到價提醒、估值區間、回測勝率（瀏覽器端） =====
function ghRepo() {
  const m = location.hostname.match(/^([\w-]+)\.github\.io$/);
  if (!m) return null;
  return {owner: m[1], repo: location.pathname.split('/').filter(Boolean)[0] || ''};
}
// ----- 盤中更新：讀 GitHub Actions 每 15 分鐘寫到 live 分支的 intraday.json -----
async function loadIntraday() {
  const g = ghRepo(); if (!g || !g.repo) return;
  let j;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`https://raw.githubusercontent.com/${g.owner}/${g.repo}/live/intraday.json?t=${Math.floor(Date.now() / 120000)}`, {signal: ctl.signal});
    if (!r.ok) return; j = await r.json();
  } catch (e) { return; }
  if (!j || !j.quotes) return;
  let n = 0;
  for (const x of DATA.tw) {
    const q = j.quotes[x.code]; if (!q || !x.a || !x.a.series || !q.z) continue;
    const d = `${q.d.slice(0, 4)}-${q.d.slice(4, 6)}-${q.d.slice(6, 8)}`;
    if (d < x.a.date) continue;
    const s = x.a.series, rows = s.d.map((dd, i) => ({d: dd, o: s.o[i], h: s.h[i], l: s.l[i], c: s.c[i], v: s.v[i], chg: null}));
    const row = {d, o: q.o || q.z, h: q.h || q.z, l: q.l || q.z, c: q.z, v: q.v || 0, chg: q.y ? q.z - q.y : null};
    if (rows[rows.length - 1].d === d) rows[rows.length - 1] = row; else rows.push(row);
    const keep = (x.a.alerts || []).filter(t => /營收/.test(t.text));
    x.a = cAnalyze(rows, x.inst); x.a.alerts.push(...keep); x.a.live = q.t; n++;
  }
  if (n) DATA.live = {time: j.time, n};
}
// ----- 我的到價提醒（存在瀏覽器） -----
function maLoad() { try { return JSON.parse(localStorage.getItem('myAlerts') || '[]'); } catch (e) { return []; } }
function maSave(l) { localStorage.setItem('myAlerts', JSON.stringify(l)); }
function applyMyAlerts() {
  const L = maLoad(); if (!L.length) return;
  for (const x of [...DATA.tw.map(o => [o, 'tw']), ...DATA.us.map(o => [o, 'us'])]) {
    const [o, mk] = x, r = L.find(z => z.mk === mk && z.code === o.code); if (!r || !o.a) continue;
    const a = o.a, hits = [];
    if (r.above != null && a.close >= r.above) hits.push(`漲到 ${r.above} 以上（現 ${a.close}）`);
    if (r.below != null && a.close <= r.below) hits.push(`跌到 ${r.below} 以下（現 ${a.close}）`);
    if (r.drop != null && a.chg_pct != null && a.chg_pct <= -Math.abs(r.drop)) hits.push(`單日跌 ${Math.abs(a.chg_pct).toFixed(1)}%（設定 ${r.drop}%）`);
    if (r.ma60 && a.ma60 && a.close < a.ma60) hits.push('在季線之下');
    a.alerts = (a.alerts || []).concat(hits.map(t => ({level: 'mine', text: '🔔 ' + t})));
  }
}
// ----- 個股詳細頁加強：到價提醒、估值區間、回測勝率 -----
const xc = v => v == null ? 'flat' : (v > 0 ? 'up' : (v < 0 ? 'down' : 'flat'));
const xs = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%';
const xp = v => v == null ? '—' : (+v.toFixed(v >= 100 ? 0 : 2)).toLocaleString('en-US');
async function extraDetail(x) {
  const el = document.getElementById('xbox'); if (!el) return;
  const mk = x.mk || (DATA.tw.includes(x) ? 'tw' : 'us'), etf = /^00/.test(x.code);
  el.innerHTML = `<div class="two" style="margin-top:16px">
    <div class="box"><h3>🔔 我的到價提醒<small>符合時會出現在「今日提醒」</small></h3><div id="xalert"></div></div>
    <div class="box"><h3>💰 估值區間<small>本益比歷史位置</small></h3><div id="xval"><p class="xdim">計算中…</p></div></div></div>
    <div class="box" style="margin-top:16px"><h3>📈 回測勝率<small>過去發生同樣情況後，股價表現如何（近 5 年）</small></h3><div id="xbt"><p class="xdim">計算中…</p></div></div>`;
  renderAlertForm(x, mk);
  if (mk === 'tw' && !etf) valuation(x).catch(e => { document.getElementById('xval').innerHTML = `<p class="xdim">無法計算：${e.message}</p>`; });
  else document.getElementById('xval').innerHTML = `<p class="xdim">${etf ? 'ETF' : '美股'}沒有可用的本益比歷史資料，這項不適用。可以參考「距 52 週高低點」判斷位置。</p>`;
  backtest(x, mk).catch(e => { document.getElementById('xbt').innerHTML = `<p class="xdim">無法計算：${e.message}</p>`; });
}
function renderAlertForm(x, mk) {
  const L = maLoad(), r = L.find(z => z.mk === mk && z.code === x.code) || {}, box = document.getElementById('xalert'), g = ghRepo();
  box.innerHTML = `<div class="xform">
    <label>漲到 <input id="xa_up" type="number" step="any" value="${r.above ?? ''}" placeholder="價格"> 以上</label>
    <label>跌到 <input id="xa_dn" type="number" step="any" value="${r.below ?? ''}" placeholder="價格"> 以下</label>
    <label>單日跌超過 <input id="xa_dp" type="number" step="any" value="${r.drop ?? ''}" placeholder="%"> %</label>
    <label><input id="xa_ma" type="checkbox" ${r.ma60 ? 'checked' : ''}> 跌破季線時提醒</label>
    <div><button class="btn" id="xa_save">儲存提醒</button> <button class="btn" id="xa_del">清除</button> <span id="xa_msg" class="xdim"></span></div></div>
    <details class="xmail"><summary>📧 想收 Email 通知？</summary><p>網頁上的提醒只有打開網頁時才看得到。要寄 Email，請把下面這段加到 GitHub 專案的 <code>alerts.json</code>，系統每 15 分鐘（台股盤中）和每天收盤後會自動檢查，符合條件就寄通知信到 GitHub 帳號的信箱。</p>
    <pre id="xa_json"></pre>${g ? `<a class="btn" target="_blank" href="https://github.com/${g.owner}/${g.repo}/edit/main/alerts.json">到 GitHub 編輯 alerts.json</a>` : ''}</details>`;
  const cur = () => { const n = id => { const v = parseFloat(document.getElementById(id).value); return isNaN(v) ? null : v; };
    const o = {mk, code: x.code}; const up = n('xa_up'), dn = n('xa_dn'), dp = n('xa_dp');
    if (up != null) o.above = up; if (dn != null) o.below = dn; if (dp != null) o.drop = Math.abs(dp); if (document.getElementById('xa_ma').checked) o.ma60 = true; return o; };
  const showJson = () => { const o = cur(); delete o.mk; document.getElementById('xa_json').textContent = JSON.stringify(o); };
  box.querySelectorAll('input').forEach(i => i.oninput = showJson); showJson();
  document.getElementById('xa_save').onclick = () => { const o = cur(), l = maLoad().filter(z => !(z.mk === mk && z.code === x.code));
    if (Object.keys(o).length > 2) l.push(o); maSave(l); document.getElementById('xa_msg').textContent = '已儲存 ✓ 重新整理後生效'; };
  document.getElementById('xa_del').onclick = () => { maSave(maLoad().filter(z => !(z.mk === mk && z.code === x.code))); renderAlertForm(x, mk); };
}
async function valuation(x) {
  const per = (await fm('TaiwanStockPER', x.code, cDaysAgo(5 * 365))).filter(r => r.PER > 0);
  const box = document.getElementById('xval');
  if (per.length < 120) { box.innerHTML = '<p class="xdim">本益比歷史資料不足（可能是虧損期間沒有本益比），無法判斷。</p>'; return; }
  const pes = per.map(r => r.PER).sort((a, b) => a - b), q = p => pes[Math.min(pes.length - 1, Math.floor(p * pes.length))];
  const last = per[per.length - 1], close = x.a.close, eps = close / last.PER;
  const rank = pes.filter(v => v <= last.PER).length / pes.length * 100;
  const zone = rank <= 20 ? ['便宜', 'down'] : rank <= 40 ? ['偏便宜', 'down'] : rank <= 60 ? ['合理', 'flat'] : rank <= 80 ? ['偏貴', 'up'] : ['昂貴', 'up'];
  const bands = [['便宜價', q(0.2)], ['合理價', q(0.5)], ['昂貴價', q(0.8)]];
  const yrs = Math.round((new Date(per[per.length - 1].date) - new Date(per[0].date)) / 3.15e10);
  box.innerHTML = `<p>目前本益比 <b class="num">${last.PER.toFixed(1)}</b> 倍，比過去約 ${yrs} 年中 <b>${rank.toFixed(0)}%</b> 的時間高 → <b class="${zone[1]}">${zone[0]}</b></p>
    <div class="xbar"><div class="xfill" style="left:${Math.min(98, rank)}%"></div><span>便宜</span><span>合理</span><span>昂貴</span></div>
    <table class="inst num" style="margin-top:10px"><thead><tr><th>區間</th><th>本益比</th><th>換算股價</th><th>距現價</th></tr></thead><tbody>
    ${bands.map(([n, pe]) => { const p = eps * pe; return `<tr><td>${n}</td><td>${pe.toFixed(1)} 倍</td><td>${xp(p)}</td><td class="${xc(p - close)}">${xs((p / close - 1) * 100)}</td></tr>`; }).join('')}</tbody></table>
    <p class="xdim">以近四季每股盈餘（約 ${eps.toFixed(2)} 元）乘上歷史本益比的 20%／50%／80% 分位數。獲利變化大時（景氣循環股）參考性較低。</p>`;
}
async function backtest(x, mk) {
  const raw = mk === 'tw' ? await fm('TaiwanStockPrice', x.code, cDaysAgo(5 * 365 + 120)) : await fm('USStockPrice', x.code, cDaysAgo(5 * 365 + 120));
  const C = mk === 'tw' ? raw.filter(r => r.close > 0).map(r => r.close) : raw.filter(r => r.Close > 0).map(r => r.Adj_Close || r.Close);
  const box = document.getElementById('xbt');
  if (C.length < 300) { box.innerHTML = '<p class="xdim">歷史資料不足（上市未滿約 1 年半），無法回測。</p>'; return; }
  const m20 = cSma(C, 20), m60 = cSma(C, 60), H = [];
  let mx = 0; for (let i = 0; i < C.length; i++) { mx = i >= 250 ? Math.max(...C.slice(i - 249, i + 1)) : Math.max(mx, C[i]); H.push(mx); }
  const events = {
    '跌破季線（60 日線）': i => m60[i - 1] && C[i - 1] >= m60[i - 1] && C[i] < m60[i],
    '站上季線（60 日線）': i => m60[i - 1] && C[i - 1] <= m60[i - 1] && C[i] > m60[i],
    '跌破月線（20 日線）': i => m20[i - 1] && C[i - 1] >= m20[i - 1] && C[i] < m20[i],
    '從一年高點回檔超過 20%': i => i >= 250 && C[i] <= H[i] * 0.8 && C[i - 1] > H[i - 1] * 0.8,
    '創一年新高': i => i >= 250 && C[i] >= H[i] && C[i - 1] < H[i - 1],
    '單日大跌超過 5%': i => C[i] / C[i - 1] - 1 <= -0.05,
  };
  const horizons = [20, 60, 120], rows = [];
  for (const [name, f] of Object.entries(events)) {
    const R = {20: [], 60: [], 120: []}; let lastI = -999, cnt = 0;
    for (let i = 61; i < C.length; i++) {
      if (!f(i) || i - lastI < 20) continue; lastI = i; cnt++;
      for (const h of horizons) if (i + h < C.length) R[h].push((C[i + h] / C[i] - 1) * 100);
    }
    rows.push({name, cnt, R});
  }
  const st = arr => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return {win: arr.filter(v => v > 0).length / arr.length * 100, avg: arr.reduce((a, b) => a + b, 0) / arr.length, med: s[Math.floor(s.length / 2)], n: arr.length}; };
  const base = {}; for (const h of horizons) { const a = []; for (let i = 61; i + h < C.length; i += 5) a.push((C[i + h] / C[i] - 1) * 100); base[h] = st(a); }
  const cell = s => s ? `<td class="${s.win >= 50 ? 'up' : 'down'}">${s.win.toFixed(0)}%</td><td class="${xc(s.avg)}">${xs(s.avg)}</td>` : '<td>—</td><td>—</td>';
  const now = (() => { const n = C.length - 1, hit = Object.entries(events).filter(([, f]) => f(n)).map(([k]) => k); return hit; })();
  box.innerHTML = `<div style="overflow-x:auto"><table class="inst num xbt"><thead><tr><th>情況（發生次數）</th><th>1 個月後<br>上漲機率</th><th>平均</th><th>3 個月後<br>上漲機率</th><th>平均</th><th>6 個月後<br>上漲機率</th><th>平均</th></tr></thead><tbody>
    <tr class="xbase"><td>任何一天買進（比較基準）</td>${horizons.map(h => cell(base[h])).join('')}</tr>
    ${rows.map(r => `<tr><td>${r.name}（${r.cnt} 次）</td>${horizons.map(h => cell(st(r.R[h]))).join('')}</tr>`).join('')}</tbody></table></div>
    ${now.length ? `<p>📌 最新一個交易日剛好符合：<b>${now.join('、')}</b></p>` : ''}
    <p class="xdim">用近 5 年每日收盤價計算；同一情況 20 個交易日內只算一次。和「任何一天買進」比，才知道這個訊號有沒有比較好。次數少於 5 次時參考性低；過去的機率不代表未來。</p>`;
}
