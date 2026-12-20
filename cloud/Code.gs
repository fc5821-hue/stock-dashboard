/**
 * 股票儀表板 × Google 試算表（雲端同步）
 * 用法：新增一份 Google 試算表 →「擴充功能 → Apps Script」→ 把這整段貼上取代原本內容 → 儲存
 *      →「部署 → 新增部署作業 → 類型：網頁應用程式」，執行身分「我」、存取權「所有人」→ 部署
 *      → 複製「網頁應用程式網址」，貼到股票儀表板「⚙️ 管理自選股 → ☁️ Google 試算表」。
 * 資料只存在你自己的 Google 雲端硬碟。網址等同鑰匙，請不要外傳。
 */
const HOLD_SHEET = '持股';
const WATCH_SHEET = '自選股';
const CFG_SHEET = '設定';
const HOLD_HEAD = ['市場（台股/美股）', '代號', '股數', '平均成本', '備註'];
const WATCH_HEAD = ['市場（台股/美股）', '代號', '名稱'];

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name, head) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (head) {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#dbe7f5');
      sh.setFrozenRows(1);
      sh.getRange('B:B').setNumberFormat('@');   // 代號當文字，0050 才不會變成 50
    }
  }
  return sh;
}

function mk_(v) { v = String(v || '').trim(); return /美|us/i.test(v) ? 'us' : 'tw'; }
function mkName_(m) { return m === 'us' ? '美股' : '台股'; }

function readCfg_() {
  const sh = sheet_(CFG_SHEET);
  const o = {};
  const n = sh.getLastRow();
  if (n) sh.getRange(1, 1, n, 2).getValues().forEach(r => { if (r[0]) o[r[0]] = r[1]; });
  return o;
}
function writeCfg_(o) {
  const sh = sheet_(CFG_SHEET);
  const rows = Object.keys(o).map(k => [k, o[k]]);
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 3).setValue('← 這頁由網頁自動維護（手續費、自選股顯示設定、到價提醒），不用手動改');
}

function readAll_() {
  const cfg = readCfg_();
  const parse = s => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
  const hs = sheet_(HOLD_SHEET, HOLD_HEAD), hn = hs.getLastRow();
  const hold = hn > 1 ? hs.getRange(2, 1, hn - 1, 4).getDisplayValues()
    .map(r => ({mk: mk_(r[0]), code: String(r[1]).trim().toUpperCase(), shares: parseFloat(String(r[2]).replace(/,/g, '')) || 0,
      avg_cost: parseFloat(String(r[3]).replace(/,/g, '')) || 0}))
    .filter(x => x.code && x.shares > 0) : [];
  const ws = sheet_(WATCH_SHEET, WATCH_HEAD), wn = ws.getLastRow();
  const add = wn > 1 ? ws.getRange(2, 1, wn - 1, 3).getDisplayValues()
    .map(r => ({mk: mk_(r[0]), code: String(r[1]).trim().toUpperCase(), name: String(r[2]).trim()}))
    .filter(x => x.code) : [];
  const w = parse(cfg.watch) || {};
  return {ok: true, t: +cfg.t || 0, hold: hold, watch: {add: add, hide: w.hide || []},
    fee: parse(cfg.fee), alerts: parse(cfg.alerts)};
}

function writeAll_(d) {
  const cfg = readCfg_();
  if (d.t && +cfg.t && +d.t < +cfg.t) return {ok: true, skipped: 'older'};
  if (d.hold) {
    const sh = sheet_(HOLD_SHEET, HOLD_HEAD), n = sh.getLastRow();
    const notes = {};
    if (n > 1) sh.getRange(2, 1, n - 1, 5).getDisplayValues().forEach(r => { if (r[4]) notes[mk_(r[0]) + ':' + String(r[1]).trim().toUpperCase()] = r[4]; });
    if (n > 1) sh.getRange(2, 1, n - 1, 5).clearContent();
    const rows = d.hold.map(x => [mkName_(x.mk), String(x.code), x.shares, x.avg_cost, notes[x.mk + ':' + x.code] || '']);
    if (rows.length) sh.getRange(2, 1, rows.length, 5).setValues(rows);
  }
  if (d.watch) {
    const sh = sheet_(WATCH_SHEET, WATCH_HEAD), n = sh.getLastRow();
    if (n > 1) sh.getRange(2, 1, n - 1, 3).clearContent();
    const rows = (d.watch.add || []).map(x => [mkName_(x.mk), String(x.code), x.name || '']);
    if (rows.length) sh.getRange(2, 1, rows.length, 3).setValues(rows);
    cfg.watch = JSON.stringify({hide: d.watch.hide || []});
  }
  if (d.fee !== undefined) cfg.fee = d.fee ? JSON.stringify(d.fee) : '';
  if (d.alerts !== undefined) cfg.alerts = d.alerts ? JSON.stringify(d.alerts) : '';
  cfg.t = d.t || Date.now();
  cfg.updated = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss');
  writeCfg_(cfg);
  return {ok: true, t: cfg.t};
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet(e) {
  try { return out_(readAll_()); } catch (err) { return out_({ok: false, error: String(err)}); }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    return out_(writeAll_(JSON.parse(e.postData.contents)));
  } catch (err) {
    return out_({ok: false, error: String(err)});
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

/** 第一次可以在編輯器選這個函式按「執行」，會建立三個工作表並要求授權（不做也可以，部署時一樣會要求授權） */
function setup() {
  sheet_(HOLD_SHEET, HOLD_HEAD); sheet_(WATCH_SHEET, WATCH_HEAD); sheet_(CFG_SHEET);
  const s1 = ss_().getSheetByName('工作表1') || ss_().getSheetByName('Sheet1');
  if (s1 && s1.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(s1);
}
