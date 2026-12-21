// ===== 補強分析：今天重點、真正曝險、市場溫度計、自己驗證連結 =====
const IN_US_SECTOR = {AAPL: '科技硬體', MSFT: '軟體', NVDA: '半導體', AVGO: '半導體', AMD: '半導體', MU: '半導體', INTC: '半導體', QCOM: '半導體',
  SNDK: '半導體', TXN: '半導體', AMAT: '半導體', LRCX: '半導體', KLAC: '半導體', ASML: '半導體', ARM: '半導體', MRVL: '半導體',
  GOOGL: '網路', GOOG: '網路', META: '網路', NFLX: '網路', AMZN: '網路零售', TSLA: '汽車', COST: '零售', WMT: '零售',
  'BRK-B': '金融保險', JPM: '金融保險', V: '金融保險', MA: '金融保險', LLY: '生技醫療', UNH: '生技醫療', JNJ: '生技醫療',
  XOM: '油電燃氣', ORCL: '軟體', CRM: '軟體', PLTR: '軟體', ADBE: '軟體', CSCO: '通信網路'};
function inEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]); }
function inInd(s) { return String(s || '').replace(/業$/, '').replace('電子零組件', '電子零組件').trim() || '其他'; }
let IN_TW = null;   // 台股名稱 → {code, ind}
function inTwMap() {
  if (IN_TW) return IN_TW;
  IN_TW = {};
  const R = DATA.radar;
  if (R && R.rows) { const ci = R.cols.indexOf('code'), ni = R.cols.indexOf('name'), ii = R.cols.indexOf('ind');
    R.rows.forEach(r => { IN_TW[String(r[ni]).replace(/\*$/, '')] = {code: r[ci], ind: ii >= 0 ? r[ii] : ''}; IN_TW['#' + r[ci]] = {code: r[ci], name: r[ni], ind: ii >= 0 ? r[ii] : ''}; }); }
  (DATA.tw || []).forEach(a => { if (!IN_TW[a.name]) IN_TW[a.name] = {code: a.code, ind: ''}; });
  return IN_TW;
}
function inTwInd(code) { const m = inTwMap()['#' + code]; return m && m.ind ? inInd(m.ind) : (/^00/.test(code) ? 'ETF' : '其他'); }

// ---------- 真正曝險（把 ETF 拆成成分股）
function inExposure() {
  const HOLD = window.IN_APP ? IN_APP.hold() : null;
  if (!HOLD || !HOLD.rows || !HOLD.rows.length) return null;
  try { IN_APP.applyFees(); } catch (e) {}
  const E = DATA.etfh || {}, co = {}, ind = {}, dates = new Set(), missing = [];
  let total = 0;
  const addCo = (key, name, v, via) => { const c = co[key] = co[key] || {name, direct: 0, etf: 0, via: new Set()};
    if (via) { c.etf += v; c.via.add(via); } else { c.direct += v; c.name = name; } };
  const usName = (code, nm) => { const z = typeof US_ZH !== 'undefined' && US_ZH[code]; const d = (DATA.us || []).find(a => a.code === code);
    return d ? d.name : z ? z.split(' ')[0] + ' ' + code : code + ' ' + String(nm || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/ (Inc|Corp|Co|Ltd|Plc)\b\.?/g, ''); };
  const addInd = (k, v) => { ind[k] = (ind[k] || 0) + v; };
  for (const r of HOLD.rows) {
    const v = r.mv_twd; if (!(v > 0)) continue;
    total += v;
    const h = E[r.code];
    if (h && h.items && h.items.length) {
      dates.add(`${r.code} ${h.date}`);
      let used = 0;
      for (const it of h.items) {
        const part = v * it.w / 100; used += it.w;
        if (r.mk === 'tw') { const m = inTwMap()[it.name]; addCo(m ? 'tw:' + m.code : 'twn:' + it.name, it.name, part, r.name);
          if (!h.ind.length) addInd(m ? inInd(m.ind) : '其他', part); }
        else { addCo('us:' + it.code, usName(it.code, it.name), part, r.name); addInd(IN_US_SECTOR[it.code] || '美股其他產業', part); }
      }
      if (r.mk === 'tw' && h.ind.length) { const s = h.ind.reduce((a, b) => a + b.w, 0) || 100;
        h.ind.forEach(x => addInd(/存款|債券|現金/.test(x.name) ? '現金' : inInd(x.name), v * x.w / s)); }
      else if (used < 100) addInd(r.mk === 'us' ? '美股其他產業' : '其他', v * (100 - used) / 100);
    } else {
      if (/^00/.test(r.code) || ['VOO', 'QQQ', 'SPY', 'IVV', 'VTI', 'VT', 'SCHD', 'BND'].includes(r.code)) missing.push(r.name);
      addCo(r.mk + ':' + r.code, r.name, v, null);
      addInd(r.mk === 'tw' ? inTwInd(r.code) : (IN_US_SECTOR[r.code] || '美股其他產業'), v);
    }
  }
  if (!total) return null;
  // 同一家公司台股、ADR 合併（台積電）
  if (co['us:TSM'] && co['tw:2330']) { co['tw:2330'].etf += co['us:TSM'].etf; co['tw:2330'].direct += co['us:TSM'].direct; delete co['us:TSM']; }
  const list = Object.entries(co).map(([k, c]) => ({k, name: c.name, direct: c.direct, etf: c.etf, sum: c.direct + c.etf, via: [...c.via], p: (c.direct + c.etf) / total * 100}))
    .sort((a, b) => b.sum - a.sum);
  const il = Object.entries(ind).map(([k, v]) => ({k, v, p: v / total * 100})).sort((a, b) => b.v - a.v);
  return {total, list, ind: il, dates: [...dates], missing};
}
function renderExposure() {
  const el = document.getElementById('expo'); if (!el) return;
  const X = inExposure();
  if (!X) { el.innerHTML = '<div class="panel empty">輸入持股後，這裡會把 ETF 拆開，算出妳實際押在每家公司、每個產業的比例。</div>'; return; }
  const f = v => 'NT$' + Math.round(v).toLocaleString('en-US');
  const col = p => p >= 30 ? '#ff8a87' : p >= 15 ? '#e8b04a' : 'var(--text)';
  const top = X.list.slice(0, 10), mx = Math.max(...X.ind.map(i => i.p), 1);
  const warn = [];
  if (X.list[0] && X.list[0].p >= 30) warn.push(`單一公司「${inEsc(X.list[0].name)}」實際佔 <b>${X.list[0].p.toFixed(1)}%</b>，超過 30%：這家公司出事，整個資產會受很大影響。`);
  if (X.ind[0] && X.ind[0].p >= 50 && X.ind[0].k !== '現金') warn.push(`「${inEsc(X.ind[0].k)}」產業佔 <b>${X.ind[0].p.toFixed(1)}%</b>，超過一半：產業景氣反轉時會一起跌。`);
  el.innerHTML = `${warn.length ? `<div class="panel" style="padding:12px 16px;border-color:rgba(239,83,80,.5);line-height:1.8">⚠️ ${warn.join('<br>⚠️ ')}</div>` : '<div class="panel" style="padding:12px 16px">✅ 沒有單一公司超過 30%、單一產業超過 50%，分散程度還可以。</div>'}
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-top:12px">
    <div class="panel" style="overflow-x:auto"><table class="btable num"><thead><tr><th style="text-align:left">公司（前 10 大）</th><th>合計佔比</th><th>直接持有</th><th>透過 ETF</th></tr></thead><tbody>
      ${top.map(c => `<tr><td style="text-align:left">${inEsc(c.name)}${c.via.length ? `<div style="font-size:12px;color:var(--dim)">經由 ${c.via.map(inEsc).join('、')}</div>` : ''}</td>
        <td style="color:${col(c.p)};font-weight:600">${c.p.toFixed(1)}%</td><td>${c.direct ? f(c.direct) : '—'}</td><td>${c.etf ? f(c.etf) : '—'}</td></tr>`).join('')}</tbody></table></div>
    <div class="panel" style="padding:12px 16px"><b>產業曝險</b>
      ${X.ind.slice(0, 10).map(i => `<div style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:14px"><span style="width:110px;flex:none">${inEsc(i.k)}</span>
        <span style="flex:1;background:var(--line);border-radius:4px;height:10px"><span style="display:block;height:10px;border-radius:4px;width:${(i.p / mx * 100).toFixed(1)}%;background:${i.p >= 50 ? '#ef5350' : 'var(--accent)'}"></span></span>
        <span class="num" style="width:56px;text-align:right">${i.p.toFixed(1)}%</span></div>`).join('')}</div></div>
  <div class="wtip">ETF 成分股資料日期：${X.dates.map(inEsc).join('、') || '—'}（台股 ETF 每月更新，來源 MoneyDJ；QQQ 來源 Invesco；VOO 以同樣追蹤標普 500 的 SPY 持股代替）。ETF 只拆前 60 大成分股，其餘列為「其他」。${X.missing.length ? `<br>⚠️ ${X.missing.map(inEsc).join('、')} 沒有成分股資料，先當成一檔計算。` : ''}</div>`;
}

// ---------- 市場溫度計
function inTempLabel(s) {
  if (s == null) return ['—', 'var(--sub)'];
  return s < 20 ? ['極度恐懼', '#4fd19a'] : s < 40 ? ['恐懼', '#7fcf9f'] : s <= 60 ? ['中性', '#e6edf6'] : s <= 80 ? ['貪婪', '#f0a07a'] : ['極度貪婪', '#ff8a87'];
}
function renderTemp() {
  const el = document.getElementById('tempbox'); if (!el) return;
  const T = DATA.mtemp;
  if (!T || T.score == null) { el.innerHTML = '<div class="panel empty">市場溫度計這次沒有抓到資料，下次更新會再試。</div>'; return; }
  const [lb, c] = inTempLabel(T.score);
  const bar = s => `<div style="position:relative;height:10px;border-radius:5px;background:linear-gradient(90deg,#22a06b,#8a9bb0 50%,#ef5350)"><span style="position:absolute;left:calc(${s}% - 7px);top:-4px;width:14px;height:18px;border-radius:4px;background:#fff;border:2px solid #0b1626"></span></div>`;
  el.innerHTML = `<div class="panel" style="padding:16px 18px">
    <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:14px"><span style="font-size:40px;font-weight:700;color:${c}">${T.score}</span><span style="font-size:22px;color:${c}">${lb}</span>
      <span class="wtip" style="margin:0">0＝極度恐懼、100＝極度貪婪；${T.n} 項指標平均</span></div>
    <div style="margin:12px 0 6px">${bar(T.score)}</div>
    <div class="wtip" style="margin:6px 0 0;display:flex;justify-content:space-between"><span>極度恐懼</span><span>中性</span><span>極度貪婪</span></div>
    <div style="margin-top:10px;line-height:1.75">💡 怎麼用：別人恐懼時，通常是長期投資人分批布局的時機；大家都很貪婪時，要小心追高。這是<b>市場氣氛</b>，不是買賣訊號，也不能預測明天漲跌。</div></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-top:12px">
    ${T.items.map(i => { const [l2, c2] = inTempLabel(i.score); return `<div class="panel" style="padding:12px 16px">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${inEsc(i.name)}</b><span style="color:${c2};white-space:nowrap">${i.score} ${l2}</span></div>
      <div style="font-size:22px;margin:6px 0">${inEsc(i.value)}</div>${bar(i.score)}
      <div class="wtip" style="margin:8px 0 0">${inEsc(i.note)}<br>${inEsc(i.date || '')}｜${inEsc(i.src || '')}</div></div>`; }).join('')}
    ${(T.extra || []).map(x => `<div class="panel" style="padding:12px 16px"><b>${inEsc(x.name)}</b><span class="wtip" style="margin-left:6px">參考，不計分</span>
      <div style="font-size:22px;margin:6px 0">${inEsc(x.value)} <span style="font-size:14px" class="${x.chg > 0 ? 'up' : 'down'}">近 20 日 ${x.chg > 0 ? '+' : ''}${x.chg}</span></div>
      <div class="wtip" style="margin:0">${inEsc(x.note)}<br>${inEsc(x.date)}｜Yahoo Finance</div></div>`).join('')}
  </div>
  <div class="wtip">分數是龍蝦助理自訂的簡單換算（例如加權指數高於 200 日線 5% 約 70 分），用來看方向，不是精準數字。抓不到的項目不列入平均。</div>`;
}

// ---------- 今天重點
function renderToday() {
  const el = document.getElementById('today'); if (!el) return;
  const pts = [];
  const go = (t, label) => ` <a data-go="${t}" style="cursor:pointer">${label} ›</a>`;
  const T = DATA.mtemp;
  if (T && T.score != null) {
    const [lb] = inTempLabel(T.score);
    const ex = T.items.slice().sort((a, b) => Math.abs(b.score - 50) - Math.abs(a.score - 50)).slice(0, 2).map(i => `${i.name} ${i.value}`).join('、');
    pts.push({p: 2, ic: '🌡️', t: `市場氣氛 <b>${T.score} 分（${lb}）</b>：主要因為${inEsc(ex)}。${T.score < 40 ? '市場偏悲觀，長期投資可分批、不要恐慌殺低。' : T.score > 60 ? '市場偏樂觀，小心追高、檢查持股是否太集中。' : '沒有特別極端。'}` + go('temp', '市場溫度計')});
  }
  const X = inExposure();
  if (X && X.list[0]) {
    const c = X.list[0];
    if (c.p >= 30) pts.push({p: 0, ic: '⚠️', t: `妳實際有 <b>${c.p.toFixed(0)}%</b> 的錢押在「${inEsc(c.name)}」（直接持有 ${(c.direct / X.total * 100).toFixed(0)}%、透過 ETF ${(c.etf / X.total * 100).toFixed(0)}%），集中度偏高。` + go('hold', '真正曝險')});
    else if (X.ind[0] && X.ind[0].p >= 50 && X.ind[0].k !== '現金') pts.push({p: 1, ic: '⚠️', t: `「${inEsc(X.ind[0].k)}」產業佔妳資產 <b>${X.ind[0].p.toFixed(0)}%</b>，產業反轉時會一起跌。` + go('hold', '真正曝險')});
  }
  const HD = window.IN_APP ? IN_APP.hold() : null, held = new Set(HD && HD.rows ? HD.rows.map(r => r.code) : []);
  const AL = (window.IN_APP ? IN_APP.ALL : []).filter(x => x.a && x.a.alerts && x.a.alerts.some(a => a.level !== 'info'));
  const mineAl = AL.filter(x => held.has(x.code));
  if (mineAl.length) pts.push({p: 1, ic: '🔔', t: '持股提醒：' + mineAl.slice(0, 3).map(x => `${inEsc(x.name)} ${inEsc(x.a.alerts.filter(a => a.level !== 'info')[0].text)}`).join('；') + go('all', '今日提醒')});
  else if (AL.length) pts.push({p: 3, ic: '🔔', t: `自選股有 ${AL.length} 檔出現技術面提醒（例如：${inEsc(AL[0].name)} ${inEsc(AL[0].a.alerts.filter(a => a.level !== 'info')[0].text)}）。`});
  const red = (DATA.health || []).filter(h => h.an && h.an.light === 'red');
  const redMine = red.filter(h => held.has(h.code));
  if (red.length) pts.push({p: redMine.length ? 0 : 2, ic: '🔴', t: `財報健診紅燈：${(redMine.length ? redMine : red).slice(0, 2).map(h => `${inEsc(h.name)}（${inEsc(h.an.verdict || '有警訊')}）`).join('、')}${redMine.length ? '，<b>妳有持有</b>' : ''}。` + go('health', '財報健診')});
  if (!pts.length) pts.push({p: 9, ic: '✅', t: '今天沒有特別需要注意的事。'});
  pts.sort((a, b) => a.p - b.p);
  const main = pts.slice(0, 3), more = pts.slice(3);
  el.innerHTML = `<div class="panel" style="padding:12px 18px;line-height:1.8">
    ${main.map((x, i) => `<div style="display:flex;gap:10px;padding:6px 0;${i ? 'border-top:1px solid var(--line)' : ''}"><span style="font-size:18px">${x.ic}</span><span>${x.t}</span></div>`).join('')}
    ${more.length ? `<details style="margin-top:4px"><summary style="cursor:pointer;color:var(--sub)">還有 ${more.length} 件</summary>${more.map(x => `<div style="display:flex;gap:10px;padding:6px 0"><span>${x.ic}</span><span>${x.t}</span></div>`).join('')}</details>` : ''}
    <div class="wtip" style="margin:6px 0 0">由程式依最新資料自動整理，依「跟妳持股的關係」排序；僅供參考，非投資建議。</div></div>`;
  el.querySelectorAll('a[data-go]').forEach(a => a.onclick = () => { location.hash = a.dataset.go; });
}

// ---------- 財報健診：自己驗證的原始資料連結
function inVerifyLinks(code) {
  const tw = /^\d/.test(code), etf = /^00/.test(code) || ['VOO', 'QQQ', 'SPY', 'IVV'].includes(code);
  const L = [];
  if (tw) {
    const ys = 'https://tw.stock.yahoo.com/quote/' + code;
    if (etf) L.push(['ETF 持股與配息（MoneyDJ）', `https://www.moneydj.com/ETF/X/Basic/Basic0007a.xdjhtm?etfid=${code}.TW`], ['Yahoo 股市', ys]);
    else L.push(['損益表（Yahoo 股市）', ys + '/income-statement'], ['月營收', ys + '/revenue'], ['公開資訊觀測站（財報、法說會、重大訊息）', 'https://mops.twse.com.tw/mops/#/web/home'], ['重大新聞', ys + '/news']);
  } else {
    if (etf) L.push(['ETF 介紹（Yahoo Finance）', 'https://finance.yahoo.com/quote/' + code + '/holdings/']);
    else L.push(['SEC 官方財報（10-Q／10-K）', 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=' + code + '&type=10-&dateb=&owner=include&count=40'], ['財報摘要（Yahoo Finance）', 'https://finance.yahoo.com/quote/' + code + '/financials/'], ['新聞', 'https://finance.yahoo.com/quote/' + code + '/news/']);
  }
  return L;
}
function inDecorateHealth() {
  document.querySelectorAll('#health .hc').forEach(hc => {
    if (hc.querySelector('.inverify')) return;
    const cd = hc.querySelector('.cd'); if (!cd) return;
    const code = cd.textContent.trim(), L = inVerifyLinks(code);
    const d = document.createElement('div'); d.className = 'inverify';
    d.style.cssText = 'margin-top:10px;padding-top:8px;border-top:1px dashed var(--line2);font-size:13.5px;color:var(--sub);line-height:1.8';
    d.innerHTML = `🔍 <b>自己驗證</b>：AI 整理可能有遺漏或錯誤，重要決定前請看原始資料 → ${L.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join('　')}`
      + '<br>✔ 表格數字：程式從官方資料自動抓取　✎ 文字重點：AI 讀資料後整理（每週日更新）';
    hc.appendChild(d);
  });
}

// ---------- 啟動（由主程式 APP() 跑完持股計算後呼叫）
function inStart() {
  try { renderToday(); } catch (e) { console.error(e); }
  try { renderExposure(); } catch (e) { console.error(e); }
  try { inDecorateHealth(); const hb = document.getElementById('health'); if (hb) new MutationObserver(inDecorateHealth).observe(hb, {childList: true}); } catch (e) { console.error(e); }
}
