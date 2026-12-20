// ===== 自選股（瀏覽器端）：使用者在網頁上新增／隱藏股票，資料由 FinMind 公開 API 即時抓取 =====
const FM = 'https://api.finmindtrade.com/api/v4/data';
const DEFAULTS = {tw: DATA.tw.map(x => x.code), us: DATA.us.map(x => x.code)};
function cwLoad() { try { return Object.assign({add: [], hide: []}, JSON.parse(localStorage.getItem('myWatch') || '{}')); } catch (e) { return {add: [], hide: []}; } }
function cwSave(w) { localStorage.setItem('myWatch', JSON.stringify(w)); }
const cIso = d => d.toISOString().slice(0, 10);
const cDaysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return cIso(d); };
async function fm(ds, id, start) {
  const u = `${FM}?dataset=${ds}${id ? '&data_id=' + encodeURIComponent(id) : ''}${start ? '&start_date=' + start : ''}`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u); const j = await r.json();
      if (j.msg !== 'success' && j.status !== 200) throw new Error(j.msg || 'FinMind 錯誤');
      return j.data || [];
    } catch (e) { if (i === 2) throw e; await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
}
function cSma(v, n) { const o = []; let s = 0; for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= n) s -= v[i - n]; o.push(i >= n - 1 ? +(s / n).toFixed(4) : null); } return o; }
function cPct(a, b) { return a == null || !b ? null : +((a / b - 1) * 100).toFixed(2); }
function cFp(p) { return p == null ? '-' : (p % 1 ? (+p.toFixed(2)).toLocaleString('en-US') : p.toLocaleString('en-US')); }
function cAnalyze(rows, inst) {
  if (!rows.length) return null;
  const C = rows.map(r => r.c), V = rows.map(r => r.v), m5 = cSma(C, 5), m20 = cSma(C, 20), m60 = cSma(C, 60), vm = cSma(V, 20);
  const last = rows[rows.length - 1], prev = rows.length > 1 ? rows[rows.length - 2].c : null;
  const chg = last.chg != null ? last.chg : (prev != null ? last.c - prev : null);
  const prevC = last.chg != null ? last.c - last.chg : prev;
  const cut = new Date(last.d + 'T00:00:00'); cut.setDate(cut.getDate() - 365); const cs = cIso(cut);
  const win = rows.filter(r => r.d > cs), span = Math.round((new Date(last.d) - new Date(win[0].d)) / 864e5), full = span >= 350;
  const hi = Math.max(...win.map(r => r.h || r.c)), lo = Math.min(...win.map(r => r.l || r.c)), prior = win.slice(0, -1), al = [];
  const add = (level, text) => al.push({level, text});
  if (prior.length) {
    const ph = Math.max(...prior.map(r => r.h || r.c)), pl = Math.min(...prior.map(r => r.l || r.c));
    const tag = full ? '52 週' : `資料區間（約 ${Math.max(1, Math.round(span / 30))} 個月）`;
    if ((last.h || last.c) > ph) add('up', `創${tag}新高 ${cFp(hi)}`);
    if ((last.l || last.c) < pl) add('down', `創${tag}新低 ${cFp(lo)}`);
  }
  for (let k = rows.length - 1; k > Math.max(rows.length - 4, 0); k--) {
    if (m20[k] == null || m20[k - 1] == null) break;
    const an = C[k] > m20[k], ap = C[k - 1] > m20[k - 1];
    if (an !== ap) { add(an ? 'up' : 'down', `${k === rows.length - 1 ? '今日' : rows[k].d.slice(5).replace('-', '/') + ' '}${an ? '站上' : '跌破'} 20 日線（月線 ${cFp(m20[k])}）`); break; }
  }
  const n = rows.length;
  if (n > 1 && ![m5[n - 1], m20[n - 1], m5[n - 2], m20[n - 2]].includes(null)) {
    if (m5[n - 2] <= m20[n - 2] && m5[n - 1] > m20[n - 1]) add('up', '5 日線向上穿越 20 日線');
    else if (m5[n - 2] >= m20[n - 2] && m5[n - 1] < m20[n - 1]) add('down', '5 日線向下跌破 20 日線');
  }
  if (vm[n - 1] && V.length > 20) { const ap = V.slice(-21, -1).reduce((a, b) => a + b, 0) / 20; if (ap && V[n - 1] >= 2 * ap) add('info', `成交量放大，為前 20 日均量 ${(V[n - 1] / ap).toFixed(1)} 倍`); }
  let streak = null;
  if (inst && inst.length) {
    let s = 0, dir = 0;
    for (const r of [...inst].reverse()) { const g = Math.sign(r[1]); if (!g) break; if (!dir) dir = g; if (g !== dir) break; s++; }
    if (s) { const sum = inst.slice(-s).reduce((a, r) => a + r[1], 0); streak = {dir, days: s, sum}; if (s >= 3) add(dir > 0 ? 'up' : 'down', `外資連${dir > 0 ? '買' : '賣'} ${s} 日，累計 ${Math.abs(sum).toLocaleString('en-US')} 張`); }
    let t = 0; for (const r of [...inst].reverse()) { if (r[2] > 0) t++; else break; } if (t >= 3) add('up', `投信連買 ${t} 日`);
  }
  const ret = k => C.length > k ? cPct(C[n - 1], C[n - 1 - k]) : null;
  return {date: last.d, close: last.c, chg: chg == null ? null : +chg.toFixed(4), chg_pct: cPct(last.c, prevC), open: last.o, high: last.h, low: last.l, vol: last.v,
    vol_ma20: vm[n - 1] == null ? null : Math.round(vm[n - 1]), ma5: m5[n - 1], ma20: m20[n - 1], ma60: m60[n - 1], hi52: hi, lo52: lo, full52: full, span_days: span,
    from_hi52: cPct(last.c, hi), from_lo52: cPct(last.c, lo), r5: ret(5), r20: ret(20), r60: ret(60), r120: ret(120), alerts: al, streak,
    series: {d: rows.map(r => r.d), o: rows.map(r => r.o), h: rows.map(r => r.h), l: rows.map(r => r.l), c: C, v: V, ma5: m5, ma20: m20, ma60: m60}};
}
let TWINFO = null;
async function twInfo(code) {
  if (!TWINFO) {
    try { const c = JSON.parse(localStorage.getItem('fmTwInfo') || 'null'); if (c && c.t > Date.now() - 7 * 864e5) TWINFO = c.m; } catch (e) {}
    if (!TWINFO) {
      const rows = await fm('TaiwanStockInfo'); TWINFO = {};
      for (const r of rows) if (!TWINFO[r.stock_id] || r.industry_category === 'ETF') TWINFO[r.stock_id] = [r.stock_name, r.type, r.industry_category];
      try { localStorage.setItem('fmTwInfo', JSON.stringify({t: Date.now(), m: TWINFO})); } catch (e) {}
    }
  }
  return TWINFO[code] || null;
}
function cPivot(rows) { const o = {}; for (const r of rows) (o[r.date] = o[r.date] || {})[r.type] = r.value; return o; }
const cQ = d => d.slice(0, 4) + 'Q' + (Math.floor((+d.slice(5, 7) - 1) / 3) + 1);
const cR = (a, b) => a == null || !b ? null : a / b * 100;
async function fundTW(code) {
  const st = (new Date().getFullYear() - 3) + '-01-01';
  const [inc, bal, cf] = (await Promise.all([fm('TaiwanStockFinancialStatements', code, st), fm('TaiwanStockBalanceSheet', code, st), fm('TaiwanStockCashFlowsStatement', code, st)])).map(cPivot);
  const ds = Object.keys(inc).sort(); if (!ds.length) return null;
  const quarters = ds.slice(-8).map(d => { const x = inc[d], p = inc[(+d.slice(0, 4) - 1) + d.slice(4)] || {};
    return {q: cQ(d), rev: x.Revenue, eps: x.EPS, gm: cR(x.GrossProfit, x.Revenue), om: cR(x.OperatingIncome, x.Revenue), nm: cR(x.IncomeAfterTaxes, x.Revenue),
      rev_yoy: x.Revenue != null && p.Revenue ? (x.Revenue / p.Revenue - 1) * 100 : null, eps_yoy: x.EPS != null && p.EPS ? (x.EPS / p.EPS - 1) * 100 : null}; });
  const bk = Object.keys(bal).sort(), lb = bk.length ? bal[bk[bk.length - 1]] : {};
  const ck = Object.keys(cf).sort(); let cfo = null;
  if (ck.length) { const l = ck[ck.length - 1], c = cf[l], p = cf[(+l.slice(0, 4) - 1) + l.slice(4)] || {};
    const f = (o) => o.CashFlowsFromOperatingActivities == null ? null : o.CashFlowsFromOperatingActivities + (o.PropertyAndPlantAndEquipment || 0);
    cfo = {q: cQ(l), ocf: c.CashFlowsFromOperatingActivities, fcf: f(c), fcf_prev: f(p)}; }
  return {quarters, bal: {q: bk.length ? cQ(bk[bk.length - 1]) : null, debt_ratio: cR(lb.Liabilities, lb.TotalAssets), current_ratio: cR(lb.CurrentAssets, lb.CurrentLiabilities), cash: lb.CashAndCashEquivalents}, cf: cfo};
}
function autoHealth(o, f) {
  const q = f.quarters[f.quarters.length - 1], q0 = f.quarters[f.quarters.length - 2] || {}, b = f.bal || {}, c = f.cf || {}, a = o.a || {}, r = o.revenue;
  const p1 = v => v == null ? '—' : v.toFixed(1) + '%', sg = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%', yi = v => v == null ? '—' : Math.round(v / 1e8).toLocaleString('en-US') + ' 億';
  let light = 'yellow';
  if ((q.eps != null && q.eps < 0) || (q.eps_yoy != null && q.eps_yoy < -30) || (b.debt_ratio != null && b.debt_ratio > 75)) light = 'red';
  else if ((q.eps_yoy == null || q.eps_yoy > 0) && (b.debt_ratio == null || b.debt_ratio <= 65) && (q.eps == null || q.eps > 0)) light = 'green';
  const V = {green: '數字表現穩健', yellow: '有需要留意的數字', red: '數字出現警訊'};
  const gmT = q.gm != null && q0.gm != null ? (q.gm >= q0.gm ? `比上一季的 ${p1(q0.gm)} 提高` : `比上一季的 ${p1(q0.gm)} 下降`) : '';
  const sec = [
    {t: '有沒有賺錢', items: [`${q.q} 每股盈餘（EPS）${q.eps == null ? '—' : q.eps.toFixed(2)} 元，比去年同期 ${sg(q.eps_yoy)}。`, `營收 ${yi(q.rev)}，年增 ${sg(q.rev_yoy)}。`,
      `毛利率 ${p1(q.gm)}${gmT ? '，' + gmT : ''}；營益率 ${p1(q.om)}。`].concat(r && r.yoy != null ? [`最新月營收（${r.ym}）年增 ${sg(r.yoy)}，今年累計年增 ${sg(r.cum_yoy)}。`] : [])},
    {t: '財務體質', items: [`負債比 ${p1(b.debt_ratio)}${b.debt_ratio == null ? '' : b.debt_ratio <= 40 ? '，財務壓力低' : b.debt_ratio <= 65 ? '，屬一般水準' : '，偏高需留意'}；流動比率 ${p1(b.current_ratio)}。`,
      c.fcf != null ? `今年累計自由現金流（至 ${c.q}）${yi(c.fcf)}，去年同期 ${yi(c.fcf_prev)}${c.fcf < 0 ? '；為負數，代表投資或備貨支出大於營運賺進的現金' : ''}。` : '自由現金流：查無資料。']},
    {t: '股價位置', items: [`收盤 ${cFp(a.close)}，距 52 週高點 ${sg(a.from_hi52)}；${a.ma60 ? (a.close >= a.ma60 ? '在季線之上' : '在季線之下') : ''}。`].concat(o.val && o.val.pe ? [`本益比 ${o.val.pe.toFixed(1)} 倍、殖利率 ${o.val.dy == null ? '—' : o.val.dy.toFixed(2) + '%'}。`] : [])},
    {t: '說明', items: ['這張卡片由程式依最新財報、月營收數字自動產生，沒有閱讀法說會或新聞，僅供參考。']}];
  return {code: o.code, name: o.name, mk: 'tw', fund: f, an: {kind: 'stock', auto: true, updated: cIso(new Date()), basis: `${q.q} 財報、月營收（自動判讀）`, light, verdict: V[light],
    summary: `${q.q} EPS ${q.eps == null ? '—' : q.eps.toFixed(2)} 元（年增 ${sg(q.eps_yoy)}），毛利率 ${p1(q.gm)}，負債比 ${p1(b.debt_ratio)}。`, sections: sec}};
}
function priceHealth(o, kind) {
  const a = o.a; if (!a) return null;
  const sg = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  let light = 'yellow';
  if ((a.from_hi52 != null && a.from_hi52 < -35) || (a.r60 != null && a.r60 < -25)) light = 'red';
  else if (a.ma60 && a.close >= a.ma60 && (a.r60 == null || a.r60 >= 0)) light = 'green';
  const V = {green: '走勢偏強', yellow: '走勢整理中', red: '跌幅較深'};
  const items = [`近 20 日 ${sg(a.r20)}、近 60 日 ${sg(a.r60)}、近 120 日 ${sg(a.r120)}。`,
    `收盤 ${cFp(a.close)}，距 52 週高點 ${sg(a.from_hi52)}、距低點 ${sg(a.from_lo52)}。`,
    a.ma60 ? `${a.close >= a.ma60 ? '站在' : '跌破'}季線（60 日均線 ${cFp(a.ma60)}）${a.ma20 ? '，' + (a.close >= a.ma20 ? '也在' : '但在') + '月線' + (a.close >= a.ma20 ? '之上' : '之下') : ''}。` : '資料不足以計算季線。'];
  const sec = [{t: '最近表現', items}];
  if (o.val && o.val.dy != null) sec.push({t: '配息', items: [`近 12 個月配息 ${o.val.div_sum == null ? '—' : (+o.val.div_sum.toFixed(3))} 元（${o.val.div_n || 0} 次），以收盤價推算殖利率約 ${o.val.dy.toFixed(2)}%。`, '推算殖利率會隨股價變動，不代表未來一定配這麼多。']});
  sec.push({t: '說明', items: [kind === 'us' ? '查不到這檔的美國證管會（SEC）財報數字（例如 ETF、外國公司 ADR），這張卡片只依股價走勢自動判讀，僅供參考。' : 'ETF 沒有公司財報，這張卡片依股價走勢與配息紀錄自動判讀，僅供參考。']});
  return {code: o.code, name: o.name, mk: kind === 'us' ? 'us' : 'tw', fund: null, an: {kind: kind === 'us' ? 'stock' : 'etf', auto: true, updated: cIso(new Date()),
    basis: '股價走勢' + (kind === 'etf' ? '、配息紀錄' : '') + '（自動判讀）', light, verdict: V[light],
    summary: `近 60 日 ${sg(a.r60)}，距 52 週高點 ${sg(a.from_hi52)}${o.val && o.val.dy != null ? `，推算殖利率約 ${o.val.dy.toFixed(2)}%` : ''}。`, sections: sec}};
}
async function buildTW(code, nm) {
  const info = await twInfo(code).catch(() => null);
  const [pr, ins, rv, per] = await Promise.all([fm('TaiwanStockPrice', code, cDaysAgo(400)), fm('TaiwanStockInstitutionalInvestorsBuySell', code, cDaysAgo(45)).catch(() => []),
    fm('TaiwanStockMonthRevenue', code, (new Date().getFullYear() - 2) + '-01-01').catch(() => []), fm('TaiwanStockPER', code, cDaysAgo(10)).catch(() => [])]);
  const rows = pr.filter(r => r.close > 0).map(r => ({d: r.date, o: r.open, h: r.max, l: r.min, c: r.close, v: Math.round(r.Trading_Volume / 1000), chg: r.spread}));
  if (!rows.length) throw new Error('查無股價資料，請確認代號');
  const by = {}; for (const r of ins) { const x = by[r.date] = by[r.date] || [0, 0, 0]; const v = (r.buy - r.sell) / 1000;
    if (/Foreign/.test(r.name)) x[0] += v; else if (r.name === 'Investment_Trust') x[1] += v; else if (/Dealer/.test(r.name)) x[2] += v; }
  const inst = Object.keys(by).sort().slice(-20).map(d => { const x = by[d].map(Math.round); return [d, x[0], x[1], x[2], x[0] + x[1] + x[2]]; });
  const rmap = {}; for (const r of rv) rmap[`${r.revenue_year}-${String(r.revenue_month).padStart(2, '0')}`] = r.revenue / 1000;
  const ks = Object.keys(rmap).sort(), hist = [];
  for (const k of ks.slice(-12)) { const [y, m] = k.split('-').map(Number), pk = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`, yk = `${y - 1}-${String(m).padStart(2, '0')}`;
    const cum = ks.filter(x => x.startsWith(y + '-') && x <= k), cumP = cum.map(x => `${y - 1}${x.slice(4)}`);
    const sc = cum.reduce((s, x) => s + rmap[x], 0), sp = cumP.every(x => rmap[x]) ? cumP.reduce((s, x) => s + rmap[x], 0) : null;
    hist.push([k, rmap[k], rmap[pk] ? (rmap[k] / rmap[pk] - 1) * 100 : null, rmap[yk] ? (rmap[k] / rmap[yk] - 1) * 100 : null, sp ? (sc / sp - 1) * 100 : null]); }
  const h = hist[hist.length - 1];
  const revenue = h ? {ym: `${+h[0].slice(0, 4) - 1911}年${+h[0].slice(5)}月`, rev: h[1], mom: h[2], yoy: h[3], cum_yoy: h[4], _ym: h[0]} : null;
  const p = per[per.length - 1];
  const isEtf = /^00/.test(code) || (info && info[2] === 'ETF');
  const o = {code, name: nm || (info ? info[0] : code), market: info && info[1] === 'tpex' ? 'tpex' : 'twse', source: 'FinMind（網頁自選）', errors: [], custom: true,
    inst, rev_hist: isEtf ? [] : hist, revenue: isEtf ? null : revenue, val: p ? {pe: p.PER || null, pb: p.PBR || null, dy: p.dividend_yield || null, date: p.date, est: false} : null};
  o.a = cAnalyze(rows, inst);
  if (o.a && revenue && revenue.yoy > 20 && !isEtf) o.a.alerts.push({level: 'up', text: `${+h[0].slice(5)}月營收年增 ${revenue.yoy.toFixed(1)}%（>20%）`});
  if (!isEtf) { try { const f = await fundTW(code); if (f) o._health = autoHealth(o, f); } catch (e) {} }
  else {
    try {
      const dv = await fm('TaiwanStockDividend', code, cDaysAgo(800)), cut = cDaysAgo(365);
      const got = dv.filter(r => r.CashExDividendTradingDate && r.CashExDividendTradingDate > cut && r.CashExDividendTradingDate <= cIso(new Date()));
      const sum = got.reduce((s, r) => s + (r.CashEarningsDistribution || 0) + (r.CashStatutorySurplus || 0), 0);
      if (o.a && got.length) o.val = Object.assign({}, o.val || {}, {dy: sum / o.a.close * 100, div_sum: sum, div_n: got.length, est: true});
    } catch (e) {}
    o._health = priceHealth(o, 'etf');
  }
  return o;
}
async function buildUS(sym, nm) {
  const pr = await fm('USStockPrice', sym, cDaysAgo(400));
  const rows = pr.filter(r => r.Close > 0).map(r => ({d: r.date, o: r.Open, h: r.High, l: r.Low, c: r.Close, v: r.Volume, chg: null}));
  if (!rows.length) throw new Error('查無股價資料，請確認代號');
  const o = {code: sym, name: nm || sym, source: 'FinMind（網頁自選）', errors: [], custom: true, val: null, a: cAnalyze(rows, null)};
  o._health = priceHealth(o, 'us');
  try { const u = await usFundData(); const it = u && u.items[sym.toUpperCase()]; if (it && it.q && it.q.length) o._health = usAutoHealth(o, it) || o._health; } catch (e) {}
  return o;
}
let _usFund = null;
function usFundData() {   // 美股全市場財報（SEC）：只在公開版、有自己加入的美股時才下載
  if (!_usFund) _usFund = location.protocol === 'https:' || location.protocol === 'http:' ? fetch('./us_fund.json').then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null);
  return _usFund;
}
function usAutoHealth(o, it) {
  const qs = it.q.map(r => ({q: r[0] + '（日曆季）', rev: r[1], gm: r[2], om: r[3], eps: r[4], rev_yoy: r[5], eps_yoy: r[6]}));
  const q = qs[qs.length - 1], q0 = qs[qs.length - 2] || {}, a = o.a || {};
  const p1 = v => v == null ? '—' : v.toFixed(1) + '%', sg = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%', yi = v => v == null ? '—' : (v / 1e8).toFixed(1) + ' 億美元';
  let light = 'yellow';
  if ((q.eps != null && q.eps < 0) || (q.rev_yoy != null && q.rev_yoy < -20) || (it.d != null && it.d > 80)) light = 'red';
  else if ((q.rev_yoy == null || q.rev_yoy > 0) && (q.eps == null || q.eps > 0) && (q.om == null || q.om > 0)) light = 'green';
  const V = {green: '數字表現穩健', yellow: '有需要留意的數字', red: '數字出現警訊'};
  const sec = [
    {t: '有沒有賺錢', items: [`${q.q} 營收 ${yi(q.rev)}，年增 ${sg(q.rev_yoy)}。`, `毛利率 ${p1(q.gm)}${q.gm != null && q0.gm != null ? (q.gm >= q0.gm ? '，比上一季提高' : '，比上一季下降') : ''}；營益率 ${p1(q.om)}。`,
      `每股盈餘（EPS）${q.eps == null ? '—' : q.eps.toFixed(2) + ' 美元'}，比去年同期 ${sg(q.eps_yoy)}。`]},
    {t: '財務體質', items: [`負債比 ${p1(it.d)}${it.d == null ? '' : it.d <= 40 ? '，財務壓力低' : it.d <= 65 ? '，屬一般水準' : '，偏高需留意'}。`]},
    {t: '股價位置', items: [`收盤 ${cFp(a.close)}，距 52 週高點 ${sg(a.from_hi52)}；${a.ma60 ? (a.close >= a.ma60 ? '在季線之上' : '在季線之下') : ''}。`]},
    {t: '說明', items: ['這張卡片依美國證管會（SEC EDGAR）公開財報數字自動產生，季度為日曆季（公司只申報全年的第四季可能缺），沒有閱讀法說會或新聞，僅供參考。']}];
  return {code: o.code, name: o.name, mk: 'us', fund: {cur: 'USD', frames: true, quarters: qs, bal: {debt_ratio: it.d}, cf: null}, an: {kind: 'stock', auto: true, updated: cIso(new Date()),
    basis: `${q.q} SEC 財報（自動判讀）`, light, verdict: V[light], summary: `${q.q} 營收年增 ${sg(q.rev_yoy)}，毛利率 ${p1(q.gm)}，EPS ${q.eps == null ? '—' : q.eps.toFixed(2) + ' 美元'}。`, sections: sec}};
}
function b64e(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64d(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return decodeURIComponent(escape(atob(s))); }
function syncLink() {
  const o = {v: 1, w: cwLoad()};
  if (CLOUD.url) o.c = CLOUD.url;
  try { o.h = JSON.parse(localStorage.getItem('myHold') || '[]'); } catch (e) {}
  try { o.f = JSON.parse(localStorage.getItem('feeCfg') || 'null'); } catch (e) {}
  return location.origin + location.pathname + '#sync=' + b64e(JSON.stringify(o));
}
function syncImport() {
  if (!location.hash.startsWith('#sync=')) return;
  try {
    const o = JSON.parse(b64d(location.hash.slice(6)));
    if (o.c && cloudValid(o.c)) {   // 連結含試算表：之後都以試算表為準
      if (confirm('要讓這台裝置連上同一份 Google 試算表嗎？\n（持股、自選股會從試算表讀取）')) { CLOUD.url = o.c; _lsSet.call(localStorage, 'cloudUrl', o.c); }
      history.replaceState(null, '', location.pathname); return;
    }
    const n = (o.w && o.w.add ? o.w.add.length : 0), m = (o.h || []).length;
    if (confirm(`要把同步連結的設定匯入這台裝置嗎？\n自選股 ${n} 檔、持股 ${m} 筆（會取代這台裝置原本的設定）`)) {
      if (o.w) cwSave(o.w);
      if (o.h) localStorage.setItem('myHold', JSON.stringify(o.h));
      if (o.f) localStorage.setItem('feeCfg', JSON.stringify(o.f));
    }
  } catch (e) { alert('同步連結格式不正確'); }
  history.replaceState(null, '', location.pathname);
}
async function loadCustom() {
  syncImport();
  await cloudPull();
  const w = cwLoad();
  DATA.tw = DATA.tw.filter(x => !w.hide.includes(x.code));
  DATA.us = DATA.us.filter(x => !w.hide.includes(x.code));
  DATA.health = (DATA.health || []).filter(x => !w.hide.includes(x.code));
  const todo = w.add.filter(x => !(x.mk === 'tw' ? DEFAULTS.tw : DEFAULTS.us).includes(x.code));
  if (!todo.length) return;
  const meta = document.getElementById('meta'); if (meta) meta.innerHTML = `載入自選股中…（${todo.length} 檔）`;
  const day = cIso(new Date());
  const res = await Promise.all(todo.map(async it => {
    const ck = `fmc_${it.mk}_${it.code}`;
    try { const c = JSON.parse(localStorage.getItem(ck) || 'null'); if (c && c.day === day && c.v === 3) return [it, c.o]; } catch (e) {}
    try { const o = it.mk === 'tw' ? await buildTW(it.code, it.name) : await buildUS(it.code, it.name);
      try { localStorage.setItem(ck, JSON.stringify({day, v: 3, o})); } catch (e) {}
      return [it, o];
    } catch (e) { return [it, {code: it.code, name: it.name || it.code, errors: ['抓取失敗：' + e.message], custom: true, a: null, val: null, inst: [], rev_hist: []}]; }
  }));
  for (const [it, o] of res) {
    (it.mk === 'tw' ? DATA.tw : DATA.us).push(o);
    if (o._health && !DATA.health.some(h => h.code === o.code)) DATA.health.push(o._health);
    delete o._health;
  }
  if (!DATA.sources.some(s => s.name.startsWith('FinMind（網頁自選'))) {
    const ok = res.filter(r => r[1].a).length;
    DATA.sources.push({name: 'FinMind（網頁自選股，瀏覽器即時抓取）', ok, fail: res.length - ok, notes: res.filter(r => !r[1].a).map(r => r[0].code)});
  }
}
// ----- 股票搜尋（代號或名稱都可以） -----
const US_ZH = {AAPL: '蘋果', MSFT: '微軟', NVDA: '輝達', TSLA: '特斯拉', GOOGL: '谷歌 Google Alphabet', GOOG: '谷歌 Google', AMZN: '亞馬遜', META: '臉書 Meta',
  AVGO: '博通', TSM: '台積電ADR', AMD: '超微', INTC: '英特爾', NFLX: '網飛', 'BRK.B': '波克夏', KO: '可口可樂', MCD: '麥當勞', DIS: '迪士尼', SBUX: '星巴克',
  NKE: '耐吉 Nike', COST: '好市多', WMT: '沃爾瑪', JPM: '摩根大通', QCOM: '高通', ORCL: '甲骨文', MU: '美光', PLTR: '帕蘭提爾', ARM: '安謀', SMCI: '美超微',
  ASML: '艾司摩爾', LLY: '禮來', NVO: '諾和諾德', V: 'Visa', MA: '萬事達', PG: '寶僑', JNJ: '嬌生', PFE: '輝瑞', XOM: '埃克森美孚', UNH: '聯合健康',
  CRM: 'Salesforce', ADBE: 'Adobe', UBER: 'Uber', ABNB: 'Airbnb', BA: '波音', SPY: '標普500 ETF', VOO: '標普500 ETF', IVV: '標普500 ETF', QQQ: '那斯達克100 ETF',
  VTI: '美國全市場 ETF', VT: '全世界股票 ETF', SOXX: '費城半導體 ETF', SMH: '半導體 ETF', TLT: '美國長天期公債 ETF', BND: '美國債券 ETF', SCHD: '美國高股息 ETF', VYM: '美國高股息 ETF', DIA: '道瓊 ETF'};
let USINFO = null;
async function usInfo() {
  if (USINFO) return USINFO;
  try { const c = JSON.parse(localStorage.getItem('fmUsInfo') || 'null'); if (c && c.t > Date.now() - 14 * 864e5) return (USINFO = c.m); } catch (e) {}
  const rows = await fm('USStockInfo');
  USINFO = rows.filter(r => r.stock_id && r.stock_name).map(r => [r.stock_id, r.stock_name.replace(/ (Common Stock|Class [A-C] Common Stock|Ordinary Shares|American Depositary Shares).*$/i, '')]);
  try { localStorage.setItem('fmUsInfo', JSON.stringify({t: Date.now(), m: USINFO})); } catch (e) {}
  return USINFO;
}
async function searchStocks(q) {
  q = q.trim(); if (!q) return [];
  const Q = q.toUpperCase(), out = [], seen = new Set();
  const push = (mk, code, name) => { const k = mk + code; if (!seen.has(k) && out.length < 12) { seen.add(k); out.push({mk, code, name}); } };
  await twInfo('2330').catch(() => null);
  const tw = Object.entries(TWINFO || {}).filter(([c]) => c === Q || (c.length <= 5 && !/^02/.test(c)) || /^00\d{3}[A-Z]?$/.test(c));
  for (const [c, v] of tw) if (c === Q) push('tw', c, v[0]);
  for (const [c, v] of tw) if (v[0] === q) push('tw', c, v[0]);
  for (const [c, v] of tw) if (c.startsWith(Q) || v[0].startsWith(q)) push('tw', c, v[0]);
  for (const [c, z] of Object.entries(US_ZH)) if (c === Q || z.toUpperCase().includes(Q)) push('us', c, z.split(' ')[0]);
  for (const [c, v] of tw) if (v[0].includes(q)) push('tw', c, v[0]);
  if (/[A-Za-z]/.test(q) && out.length < 12) {
    const us = await usInfo().catch(() => []);
    for (const [c, n] of us) if (c === Q) push('us', c, n);
    for (const [c, n] of us) if (c.startsWith(Q) && c.length <= Q.length + 1) push('us', c, n);
    for (const [c, n] of us) if (n.toUpperCase().includes(Q)) push('us', c, n);
  }
  return out;
}
// ----- 管理自選股視窗 -----
function openWatchMgr() {
  const w = cwLoad(), box = document.getElementById('wmbox');
  const row = (mk, code, name, kind) => `<tr><td>${mk === 'tw' ? '台股' : '美股'}</td><td><b>${code}</b> <span style="color:var(--sub)">${name || ''}</span></td>
    <td>${kind === 'def' ? `<label><input type="checkbox" data-hide="${code}" ${w.hide.includes(code) ? '' : 'checked'}> 顯示</label>` : `<button class="btn wdel" data-mk="${mk}" data-code="${code}">刪除</button>`}</td></tr>`;
  const defN = c => ((window.__ORIG || {})[c] || '');
  box.innerHTML = `<h3>⚙️ 管理自選股</h3>
    <div class="wadd"><input id="w_q" placeholder="輸入股票名稱或代號，例如 長榮、國泰永續、蘋果、2603" autocomplete="off"></div>
    <div id="w_res" class="wres"></div>
    <div class="wtip">打幾個字就會跳出建議，點一下就加入。台股（上市、上櫃、ETF）、美股都可以；美股可打中文常用名（蘋果、輝達…）或英文。新增的股票由瀏覽器即時抓資料（FinMind），只存在這台裝置，並會自動產生財報健診。</div>
    <div style="max-height:46vh;overflow-y:auto"><table class="wtab">${DEFAULTS.tw.map(c => row('tw', c, defN(c), 'def')).join('')}${DEFAULTS.us.map(c => row('us', c, defN(c), 'def')).join('')}
      ${w.add.map(x => row(x.mk, x.code, x.name, 'add')).join('')}</table></div>
    ${cloudPanel()}
    <div class="wsync"><b>📱 同步到其他裝置</b><div class="wtip" style="margin:4px 0 8px">把這台裝置的自選股、持股、手續費設定做成一個連結，用另一支手機或電腦打開就會匯入。連結內含持股資料，只傳給自己。</div>
      <button class="btn" id="w_sync">產生同步連結</button> <a class="btn" id="w_line" target="_blank" style="display:none;text-decoration:none">用 LINE 傳給自己</a>
      <input id="w_link" readonly style="display:none;width:100%;margin-top:8px"></div>
    <div class="wacts"><button class="btn" id="w_close">取消</button><button class="btn wprim" id="w_save">儲存並重新整理</button></div>`;
  document.getElementById('wm').style.display = 'flex';
  const cur = cwLoad();
  const addIt = (mk, code, name) => {
    if ((mk === 'tw' ? DEFAULTS.tw : DEFAULTS.us).includes(code)) cur.hide = cur.hide.filter(c => c !== code);
    else if (!cur.add.some(x => x.mk === mk && x.code === code)) cur.add.push({mk, code, name});
    cwSave(cur); openWatchMgr();
  };
  const qi = box.querySelector('#w_q'), res = box.querySelector('#w_res'); let seq = 0;
  qi.oninput = async () => {
    const my = ++seq, q = qi.value; if (!q.trim()) { res.innerHTML = ''; return; }
    res.innerHTML = '<div class="wtip">搜尋中…</div>';
    const r = await searchStocks(q); if (my !== seq) return;
    res.innerHTML = r.length ? r.map(x => `<button class="wopt" data-mk="${x.mk}" data-code="${x.code}" data-name="${String(x.name).replace(/"/g, '')}"><span>${x.mk === 'tw' ? '台股' : '美股'}</span><b>${x.code}</b> ${x.name}</button>`).join('')
      : '<div class="wtip">找不到符合的股票，換個關鍵字試試。</div>';
    res.querySelectorAll('.wopt').forEach(b => b.onclick = () => addIt(b.dataset.mk, b.dataset.code, b.dataset.mk === 'us' && US_ZH[b.dataset.code] ? b.dataset.name : (b.dataset.mk === 'tw' ? b.dataset.name : b.dataset.code)));
  };
  qi.onkeydown = e => { if (e.key === 'Enter') { const f = res.querySelector('.wopt'); if (f) f.click(); } };
  setTimeout(() => qi.focus(), 50);
  box.querySelectorAll('.wdel').forEach(b => b.onclick = () => { cur.add = cur.add.filter(x => !(x.mk === b.dataset.mk && x.code === b.dataset.code)); cwSave(cur); openWatchMgr(); });
  box.querySelector('#w_sync').onclick = async () => {
    const u = syncLink(), inp = box.querySelector('#w_link'), ln = box.querySelector('#w_line');
    inp.value = u; inp.style.display = 'block'; inp.select();
    ln.href = 'https://line.me/R/share?text=' + encodeURIComponent('股票儀表板同步連結（含持股，勿外傳）\n' + u); ln.style.display = 'inline-block';
    try { await navigator.clipboard.writeText(u); box.querySelector('#w_sync').textContent = '已複製連結 ✓'; } catch (e) { box.querySelector('#w_sync').textContent = '請長按上方連結複製'; }
  };
  bindCloudPanel(box);
  box.querySelector('#w_close').onclick = () => { document.getElementById('wm').style.display = 'none'; };
  box.querySelector('#w_save').onclick = () => {
    cur.hide = [...box.querySelectorAll('[data-hide]')].filter(i => !i.checked).map(i => i.dataset.hide);
    cwSave(cur); location.reload();
  };
}
window.__ORIG = Object.fromEntries([...DATA.tw, ...DATA.us].map(x => [x.code, x.name]));
