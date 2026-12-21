// ===== 🔭 選股雷達：每天從全部上市櫃普通股篩出符合條件的股票 =====
const RADAR_PRESETS = {
  grow:  {label: '📈 營收成長', desc: '近 3 個月營收年增都 > 10%，今年累計年增 > 15%，成交量 ≥ 500 張', f: {min3: 10, cum: 15, vol: 500}, sort: 'cum'},
  value: {label: '💰 高殖利率價值', desc: '殖利率 ≥ 5%、本益比 ≤ 15（有獲利），成交量 ≥ 300 張', f: {dy: 5, pe: 15, vol: 300}, sort: 'dy'},
  inst:  {label: '🏦 法人連續買超', desc: '外資＋投信連續 3 天以上買超，近 5 日合計 ≥ 1,000 張', f: {idays: 3, inst5: 1000}, sort: 'inst5'},
  combo: {label: '⭐ 成長＋合理價＋法人', desc: '最新月營收年增 > 10%、累計年增 > 10%、本益比 ≤ 20、近 5 日法人買超、成交量 ≥ 500 張', f: {yoy: 10, cum: 10, pe: 20, inst5: 1, vol: 500}, sort: 'yoy'},
  all:   {label: '🔧 自訂條件', desc: '自己設定下面的條件', f: {vol: 300}, sort: 'vol'},
};
const RF = [   // 篩選欄位：key, 標題, 比較方式, 單位
  ['yoy', '最新月營收年增 >', 'gt', '%'], ['min3', '近 3 月營收年增都 >', 'gt', '%'], ['cum', '累計營收年增 >', 'gt', '%'],
  ['pe', '本益比 ≤', 'le', '倍'], ['dy', '殖利率 ≥', 'ge', '%'], ['vol', '成交量 ≥', 'ge', '張'],
  ['inst5', '法人 5 日合計 ≥', 'ge', '張'], ['idays', '法人連買 ≥', 'ge', '天'],
];
function resc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'})[c]); }
let RADAR = {p: 'grow', f: null, sort: null, desc: true, ind: '', q: ''};
function radarRows() {
  const R = DATA.radar; if (!R || !R.rows) return [];
  const ci = Object.fromEntries(R.cols.map((c, i) => [c, i]));
  return R.rows.map(r => Object.fromEntries(R.cols.map(c => [c, r[ci[c]]])));
}
let RADAR_ALL = null;
function radarMatch(o, f) {
  for (const [k, , op] of RF) {
    const lim = f[k]; if (lim === '' || lim == null || isNaN(lim)) continue;
    const v = o[k];
    if (v == null) return false;
    if (k === 'pe' && !(v > 0)) return false;
    if (op === 'gt' && !(v > lim)) return false;
    if (op === 'ge' && !(v >= lim)) return false;
    if (op === 'le' && !(v <= lim)) return false;
  }
  return true;
}
function rfmt(v, d = 1, sg) { return v == null ? '—' : (sg && v > 0 ? '+' : '') + (+v).toLocaleString('en-US', {maximumFractionDigits: d}); }
function rcls(v) { return v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : ''; }
function renderRadar() {
  const el = document.getElementById('radar'); if (!el) return;
  const R = DATA.radar;
  if (!R || !R.rows || !R.rows.length) { el.innerHTML = '<div class="panel empty">選股雷達資料這次沒有抓到，下次更新會再試。</div>'; return; }
  if (!RADAR_ALL) RADAR_ALL = radarRows();
  const P = RADAR_PRESETS[RADAR.p];
  if (!RADAR.f) { RADAR.f = Object.assign({}, P.f); RADAR.sort = P.sort; RADAR.desc = true; }
  const w = cwLoad(), tracked = new Set((DATA.tw || []).map(a => a.code)), added = new Set(w.add.filter(x => x.mk === 'tw').map(x => x.code));
  const inds = [...new Set(RADAR_ALL.map(o => o.ind).filter(Boolean))].sort();
  const q = RADAR.q.trim();
  let list = RADAR_ALL.filter(o => radarMatch(o, RADAR.f) && (!RADAR.ind || o.ind === RADAR.ind) && (!q || o.code.includes(q) || (o.name || '').includes(q)));
  const sk = RADAR.sort, sd = RADAR.desc ? -1 : 1;
  list.sort((a, b) => (a[sk] == null) - (b[sk] == null) || sd * ((a[sk] || 0) - (b[sk] || 0)));
  const total = list.length; list = list.slice(0, 100);
  const th = (k, t) => `<th class="rs" data-k="${k}" style="cursor:pointer;white-space:nowrap">${t}${sk === k ? (RADAR.desc ? ' ▼' : ' ▲') : ''}</th>`;
  const ym = R.rev_ym ? R.rev_ym.replace(/^(\d+)-0?(\d+)$/, (m, y, mm) => `${+y - 1911}年${+mm}月`) : '';
  el.innerHTML = `<div class="panel">
    <div class="rpre">${Object.entries(RADAR_PRESETS).map(([k, p]) => `<button class="btn rp${k === RADAR.p ? ' on' : ''}" data-p="${k}">${p.label}</button>`).join('')}</div>
    <div class="wtip" style="margin:8px 0">${P.desc}</div>
    <details${RADAR.p === 'all' ? ' open' : ''}><summary style="cursor:pointer;color:var(--sub)">調整條件</summary>
      <div class="rfil">${RF.map(([k, t, , u]) => `<label>${t}<input type="number" data-f="${k}" value="${RADAR.f[k] ?? ''}" placeholder="不限" inputmode="decimal">${u}</label>`).join('')}
        <label>產業<select id="r_ind"><option value="">全部</option>${inds.map(i => `<option${i === RADAR.ind ? ' selected' : ''}>${resc(i)}</option>`).join('')}</select></label>
        <label>名稱／代號<input id="r_q" value="${resc(RADAR.q)}" placeholder="例如 台積"></label></div>
    </details>
    <div class="wtip" style="margin:8px 0 0;color:#e8b04a">⚠️ 數字篩選看不到：一次性收益（例如賣土地讓本益比變低）、產業前景、公司治理與財報品質。篩出來的股票請再看「財報健診」或原始財報，不要直接買。</div><div class="wtip" style="margin-top:8px">符合 <b>${total}</b> 檔${total > 100 ? '（顯示前 100 檔）' : ''}　｜　收盤 ${R.date}　月營收 ${ym}　法人 近 ${R.inst_days} 日　｜　點欄位標題可排序</div>
  </div>
  <div class="panel" style="overflow-x:auto;padding:0"><table class="rtab"><thead><tr><th>股票</th>${th('close', '收盤')}${th('chg', '漲跌')}${th('yoy', '月營收年增')}${th('cum', '累計年增')}${th('pe', '本益比')}${th('dy', '殖利率')}${th('inst5', '法人5日')}${th('vol', '成交量')}<th></th></tr></thead><tbody>
    ${list.map(o => {
      const tr = tracked.has(o.code), ad = added.has(o.code);
      return `<tr><td class="rnm" data-code="${o.code}" data-tr="${tr ? 1 : 0}"><b>${resc(o.name || o.code)}</b> <span class="num">${o.code}</span><br><span style="color:var(--sub);font-size:12px">${resc(o.ind || '')}${o.mk === 'O' ? '・上櫃' : ''}</span></td>
        <td class="num">${rfmt(o.close, 2)}</td><td class="num ${rcls(o.chg)}">${rfmt(o.chg, 2, 1)}%</td>
        <td class="num ${rcls(o.yoy)}">${rfmt(o.yoy, 1, 1)}%${o.up3 === 3 ? '<br><span style="font-size:11px;color:var(--sub)">連 3 月成長</span>' : ''}</td>
        <td class="num ${rcls(o.cum)}">${rfmt(o.cum, 1, 1)}%</td><td class="num">${rfmt(o.pe)}</td><td class="num">${o.dy == null ? '—' : rfmt(o.dy, 2) + '%'}</td>
        <td class="num ${rcls(o.inst5)}">${rfmt(o.inst5, 0, 1)}${o.idays ? `<br><span style="font-size:11px;color:var(--sub)">連買 ${o.idays} 天</span>` : ''}</td>
        <td class="num">${rfmt(o.vol, 0)}</td>
        <td>${tr ? '<span style="color:var(--sub);font-size:12px">已追蹤</span>' : ad ? '<span style="color:#7fd6a3;font-size:12px">已加入 ✓</span>' : `<button class="btn radd" data-code="${o.code}" data-name="${resc(o.name || '')}">＋自選</button>`}</td></tr>`;
    }).join('') || '<tr><td colspan="10" class="empty">目前沒有符合條件的股票，可以放寬條件試試。</td></tr>'}
  </tbody></table></div>
  <div class="wtip" style="margin:6px 4px 0">選股雷達只是用公開數字篩選，不是買賣建議。加入自選後重新整理，就會出現在「台股」和「財報健診」，可以看 K 線、法人、營收和健診。</div>
  <div id="r_reload" style="display:${RADAR.added ? 'block' : 'none'};margin-top:8px"><button class="btn" style="background:var(--accent);border-color:var(--accent)" onclick="location.reload()">重新整理，看剛加入的股票</button></div>`;
  el.querySelectorAll('.rp').forEach(b => b.onclick = () => { RADAR.p = b.dataset.p; RADAR.f = null; renderRadar(); });
  el.querySelectorAll('[data-f]').forEach(i => i.onchange = () => { RADAR.f[i.dataset.f] = i.value === '' ? '' : +i.value; renderRadar(); });
  const ri = el.querySelector('#r_ind'); if (ri) ri.onchange = () => { RADAR.ind = ri.value; renderRadar(); };
  const rq = el.querySelector('#r_q'); if (rq) rq.onchange = () => { RADAR.q = rq.value; renderRadar(); };
  el.querySelectorAll('.rs').forEach(h => h.onclick = () => { const k = h.dataset.k; if (RADAR.sort === k) RADAR.desc = !RADAR.desc; else { RADAR.sort = k; RADAR.desc = true; } renderRadar(); });
  el.querySelectorAll('.rnm').forEach(td => td.onclick = () => { if (td.dataset.tr === '1') location.hash = td.dataset.code; });
  el.querySelectorAll('.radd').forEach(b => b.onclick = () => {
    const cur = cwLoad();
    const c = b.dataset.code;
    if (DEFAULTS.tw.includes(c)) cur.hide = cur.hide.filter(x => x !== c);
    else if (!cur.add.some(x => x.mk === 'tw' && x.code === c)) cur.add.push({mk: 'tw', code: c, name: b.dataset.name});
    cwSave(cur); RADAR.added = true; renderRadar();
  });
}
