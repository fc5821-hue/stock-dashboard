// ===== ☁️ Google 試算表雲端同步（選用）=====
// 使用者在自己的 Google 試算表部署 cloud/Code.gs，把網頁應用程式網址貼到「管理自選股」裡。
// 開網頁時先從試算表讀持股／自選股／手續費／到價提醒；在網頁上修改時自動寫回試算表。
const CLOUD_KEYS = ['myHold', 'myWatch', 'feeCfg', 'myAlerts'];
const CLOUD = {url: '', ok: null, msg: '', mute: false};
const _lsSet = Storage.prototype.setItem, _lsDel = Storage.prototype.removeItem;
try { CLOUD.url = localStorage.getItem('cloudUrl') || ''; } catch (e) {}
function cloudValid(u) { return /^https:\/\/script\.google(usercontent)?\.com\/.+/.test(String(u || '').trim()); }
function cloudState() {
  const g = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  return {t: Date.now(), hold: g('myHold') || [], watch: g('myWatch') || {add: [], hide: []}, fee: g('feeCfg'), alerts: g('myAlerts') || []};
}
function cloudPush() {
  if (!CLOUD.url || CLOUD.mute) return Promise.resolve();
  const body = JSON.stringify(cloudState());
  return fetch(CLOUD.url, {method: 'POST', body, keepalive: body.length < 60000, headers: {'Content-Type': 'text/plain;charset=utf-8'}})
    .then(r => r.json()).then(j => { CLOUD.ok = !!j.ok; CLOUD.msg = j.ok ? '已存到試算表' : (j.error || '寫入失敗'); })
    .catch(e => { CLOUD.ok = false; CLOUD.msg = '寫入試算表失敗（' + e.message + '），這台裝置的資料仍有保存'; console.warn(CLOUD.msg); });
}
let _cloudTimer = null;
function cloudSchedule() { clearTimeout(_cloudTimer); _cloudTimer = setTimeout(cloudPush, 400); }
// 網頁任何地方存這幾項設定時，自動同步到試算表
Storage.prototype.setItem = function (k, v) {
  _lsSet.call(this, k, v);
  if (this === window.localStorage && CLOUD_KEYS.includes(k) && CLOUD.url && !CLOUD.mute) cloudSchedule();
};
Storage.prototype.removeItem = function (k) {
  _lsDel.call(this, k);
  if (this === window.localStorage && CLOUD_KEYS.includes(k) && CLOUD.url && !CLOUD.mute) cloudSchedule();
};
window.addEventListener('pagehide', () => { if (_cloudTimer) { clearTimeout(_cloudTimer); _cloudTimer = null; cloudPush(); } });
async function cloudGet(url) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'a=get&_=' + Date.now(), {signal: ctl.signal});
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '試算表回應錯誤');
    return j;
  } finally { clearTimeout(tm); }
}
function cloudApply(j) {
  CLOUD.mute = true;
  try {
    localStorage.setItem('myHold', JSON.stringify(j.hold || []));
    localStorage.setItem('myWatch', JSON.stringify(j.watch || {add: [], hide: []}));
    if (j.fee) localStorage.setItem('feeCfg', JSON.stringify(j.fee));
    if (j.alerts) localStorage.setItem('myAlerts', JSON.stringify(j.alerts));
  } finally { CLOUD.mute = false; }
}
// 開網頁時呼叫（在 loadCustom 一開始）
async function cloudPull() {
  if (!CLOUD.url) return;
  try {
    const j = await cloudGet(CLOUD.url);
    if (!j.t && !(j.hold || []).length && !((j.watch || {}).add || []).length) {   // 全新的試算表：把這台裝置的資料傳上去
      await cloudPush(); CLOUD.ok = true; CLOUD.msg = '已把這台裝置的資料存到試算表';
    } else { cloudApply(j); CLOUD.ok = true; CLOUD.msg = '已從試算表讀取'; }
  } catch (e) {
    CLOUD.ok = false; CLOUD.msg = '讀不到試算表（' + (e.name === 'AbortError' ? '逾時' : e.message) + '），先用這台裝置上次的資料';
    console.warn(CLOUD.msg);
  }
}
function cloudBadge() {
  if (!CLOUD.url) return '';
  return CLOUD.ok ? `<span title="${CLOUD.msg}" style="color:#7fd6a3">☁️ 已連 Google 試算表</span>`
    : `<span title="${CLOUD.msg}" style="color:#f0a96b">☁️ 試算表連線失敗（用本機資料）</span>`;
}
async function cloudConnect(u, mode) {   // mode: 'pull' 用試算表的資料、'push' 用這台裝置的資料
  u = String(u || '').trim();
  if (!cloudValid(u)) throw new Error('網址格式不對，應該是 https://script.google.com/macros/s/…/exec');
  const j = await cloudGet(u);
  CLOUD.url = u; _lsSet.call(localStorage, 'cloudUrl', u);
  const empty = !j.t && !(j.hold || []).length && !((j.watch || {}).add || []).length;
  if (mode === 'push' || empty) { await cloudPush(); return 'push'; }
  cloudApply(j); return 'pull';
}
function cloudDisconnect() { CLOUD.url = ''; _lsDel.call(localStorage, 'cloudUrl'); }
function cloudPanel() {
  return `<div class="wsync"><b>☁️ Google 試算表（選用）</b>
    <div class="wtip" style="margin:4px 0 8px">連上自己的 Google 試算表後，持股、自選股、手續費、到價提醒會自動存到試算表，也可以直接在試算表裡改持股。手機、電腦貼同一個網址就會同步。設定方法見<a href="./manual.html#cloud" target="_blank">說明書</a>。</div>
    <div style="margin:0 0 8px;padding:8px 10px;border:1px solid #c0392b;border-radius:6px;color:#ffb4a8;font-size:13px">⚠️ <b>網址等同鑰匙</b>：有這個網址的人就能讀取、修改你的持股，只留給自己，不要貼到群組或公開的地方。</div>
    ${CLOUD.url ? `<div class="wtip" style="margin-bottom:6px">${cloudBadge()}　${CLOUD.msg || ''}</div>
      <button class="btn" id="c_pull">重新從試算表讀取</button> <button class="btn" id="c_off">中斷連線</button>`
    : `<input id="c_url" placeholder="貼上 Apps Script 網頁應用程式網址（https://script.google.com/macros/s/…/exec）" style="width:100%;margin-bottom:6px">
      <button class="btn" id="c_on">連線</button>`}
    <div id="c_msg" class="wtip" style="margin-top:6px"></div></div>`;
}
function bindCloudPanel(box) {
  const msg = t => { const m = box.querySelector('#c_msg'); if (m) m.textContent = t; };
  const on = box.querySelector('#c_on'), pull = box.querySelector('#c_pull'), off = box.querySelector('#c_off');
  if (on) on.onclick = async () => {
    const u = box.querySelector('#c_url').value;
    let mode = 'pull';
    try {
      if (cloudValid(u)) {
        const j = await cloudGet(u.trim());
        const empty = !j.t && !(j.hold || []).length && !((j.watch || {}).add || []).length;
        const localN = (cloudState().hold || []).length;
        if (!empty && localN && !confirm(`試算表裡已經有 ${(j.hold || []).length} 筆持股。\n按「確定」＝用試算表的資料（取代這台裝置的 ${localN} 筆）\n按「取消」＝用這台裝置的資料覆蓋試算表`)) mode = 'push';
      }
      msg('連線中…');
      const r = await cloudConnect(u, mode);
      msg(r === 'push' ? '連線成功，已把這台裝置的資料存到試算表 ✓' : '連線成功，已讀取試算表 ✓');
      setTimeout(() => location.reload(), 900);
    } catch (e) { msg('連線失敗：' + e.message + '。請確認部署時「存取權」選「所有人」，網址結尾是 /exec。'); }
  };
  if (pull) pull.onclick = async () => { msg('讀取中…'); await cloudPull(); msg(CLOUD.msg); if (CLOUD.ok) setTimeout(() => location.reload(), 600); };
  if (off) off.onclick = () => { if (confirm('中斷後資料只存在這台裝置，試算表裡的資料不會刪除。確定中斷？')) { cloudDisconnect(); location.reload(); } };
}
