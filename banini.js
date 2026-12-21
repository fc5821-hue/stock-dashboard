// ===== 🔄 巴逆逆指標：她買我們看空、她賣（停損、恐慌）我們看多 =====
function bnName(tk) {
  const B = DATA.banini || {};
  if (B.names && (B.names[tk] || B.names[bnCode(tk)])) return B.names[tk] || B.names[bnCode(tk)];
  const code = String(tk || '').replace(/\.TWO?$/, '');
  const all = [...(DATA.tw || []), ...(DATA.us || [])];
  const hit = all.find(a => a.code === code);
  if (hit) return hit.name;
  const R = DATA.radar;
  if (R && R.rows) { const ci = R.cols.indexOf('code'), ni = R.cols.indexOf('name'); const r = R.rows.find(x => x[ci] === code); if (r) return r[ni]; }
  return '';
}
function bnCode(tk) { return String(tk || '').replace(/\.TWO?$/, ''); }
function bnSig(dir) { return dir > 0 ? '<span class="tag up">反向偏多 ▲</span>' : '<span class="tag down">反向偏空 ▼</span>'; }
function bnStar(s) { return '★'.repeat(s || 1) + '☆'.repeat(3 - (s || 1)); }
function renderBanini() {
  const el = document.getElementById('bnbox'); if (!el) return;
  const B = DATA.banini;
  if (!B || !B.events || !B.events.length) { el.innerHTML = '<div class="panel empty">巴逆逆指標這次沒有抓到資料，下次更新會再試。</div>'; return; }
  const S = B.stats || {}, esc = typeof resc === 'function' ? resc : (s => s);
  const mine = new Set([...(DATA.tw || []), ...(DATA.us || [])].map(a => a.code));
  try { const w = cwLoad(); (w.add || []).forEach(x => mine.add(x.code)); } catch (e) {}
  const stale = B.last ? Math.round((Date.now() - new Date(B.last + 'T00:00:00+08:00')) / 864e5) : null;
  // 近 14 天各標的
  const rec = Object.entries(B.recent || {}).sort((a, b) => b[1].n - a[1].n);
  const recRows = rec.map(([tk, r]) => {
    const lean = r.score > 0 ? '<span class="tag up">偏多 ▲</span>' : r.score < 0 ? '<span class="tag down">偏空 ▼</span>' : '<span class="tag">中性</span>';
    const c = bnCode(tk), star = mine.has(c) ? ' <span class="tag mine">我追蹤的</span>' : '';
    return `<tr><td style="text-align:left">${esc(c)} ${esc(bnName(tk))}${star}</td><td>${r.n}</td><td class="up">${r.up}</td><td class="down">${r.dn}</td><td>${lean}</td><td>${r.last || ''}</td></tr>`;
  }).join('');
  const evRows = B.events.slice().reverse().slice(0, 30).map(e => {
    const c = bnCode(e.tk), star = mine.has(c) ? ' <span class="tag mine">追蹤</span>' : '';
    const res = e.res === 'win' ? '<span class="up">✔ 準</span>' : e.res === 'loss' ? '<span class="down">✘ 不準</span>' : e.res === 'flat' ? '<span style="color:var(--dim)">持平</span>' : '<span style="color:var(--dim)">還在看</span>';
    const link = e.url ? ` <a href="${esc(e.url)}" target="_blank" rel="noopener">原文</a>` : '';
    return `<tr><td style="text-align:left;white-space:nowrap">${e.d}</td>
      <td style="text-align:left;white-space:nowrap">${esc(c)} ${esc(bnName(e.tk))}${e.fb ? '<span style="color:var(--dim)">＊</span>' : ''}${star}</td>
      <td style="text-align:left;white-space:nowrap">${esc(e.act)}</td><td style="text-align:left;white-space:nowrap">${bnSig(e.dir)} <span style="color:#e8b04a">${bnStar(e.s)}</span></td>
      <td style="text-align:left;white-space:normal;min-width:220px;color:var(--sub)">${esc(e.txt)}${link}</td><td style="white-space:nowrap">${e.flip ? res : '<span style="color:var(--dim)">—</span>'}</td></tr>`;
  }).join('');
  const f = v => v == null ? '—' : (v > 0 ? '+' : '') + v + '%';
  el.innerHTML = `<style>@media(max-width:700px){.bnev thead{display:none}.bnev tr{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;padding:10px 12px;border-bottom:1px solid var(--line2)}.bnev td{padding:0!important;border:0!important;min-width:0!important;white-space:normal!important}.bnev td:nth-child(5){grid-column:1/-1}.bnev td:nth-child(6){text-align:left!important}}</style>
  <div class="panel" style="padding:14px 18px;line-height:1.75">
    <b>這是什麼？</b> 巴逆逆（8zz）是常在臉書分享自己買賣股票的網紅，網友發現她買了常跌、賣了常漲，就把她當「反指標」。
    這裡把她的公開貼文分類：<span class="up">她停損、恐慌、認賠 → 反向「偏多」</span>；<span class="down">她買進、追高、喊股神 → 反向「偏空」</span>。星星越多代表貼文情緒越強烈。
    <div class="wtip" style="margin:6px 0 0">資料整理者：<a href="${esc(B.src)}" target="_blank" rel="noopener">hansai-art／8zz 反指標</a>（AI 分類＋人工整理）　｜　最新一則貼文 ${B.last || '—'}${stale != null && stale > 7 ? `　<span style="color:#e8b04a">⚠️ 已經 ${stale} 天沒有新資料，整理者可能還沒更新</span>` : ''}</div>
  </div>
  <div class="panel" style="padding:14px 18px;margin-top:12px;line-height:1.75">
    <b>🎯 實際準不準？（${S.start ? S.start.slice(0, 7) : ''} 起共 ${S.flips ?? '—'} 次訊號轉向）</b>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin:10px 0">
      <div><div class="wtip" style="margin:0">網路上常說的勝率</div><div style="font-size:22px">${S.win_rate ?? '—'}%</div><div class="wtip" style="margin:0">沒把「持平」的 ${S.flats ?? '—'} 次算進去</div></div>
      <div><div class="wtip" style="margin:0">平均每次賺賠</div><div style="font-size:22px" class="${S.avg > 0 ? 'up' : 'down'}">${f(S.avg)}</div><div class="wtip" style="margin:0">贏的次數多，但賺得少、賠得多</div></div>
      <div><div class="wtip" style="margin:0">偏多／偏空訊號命中率</div><div style="font-size:22px">${S.bull_wr ?? '—'}% ／ ${S.bear_wr ?? '—'}%</div><div class="wtip" style="margin:0">算進持平後，接近丟銅板</div></div>
      <div><div class="wtip" style="margin:0">照訊號操作 vs 一直抱 0050</div><div style="font-size:22px"><span class="${S.ret_b > 0 ? 'up' : 'down'}">${f(S.ret_b)}</span> ／ <span class="${S.ret_0050 > 0 ? 'up' : 'down'}">${f(S.ret_0050)}</span></div><div class="wtip" style="margin:0">同一段期間累積報酬（照訊號＝每次轉向就跟著買進或放空）</div></div>
    </div>
    <div class="wtip" style="margin:0">💡 龍蝦助理的看法：拿來當「散戶情緒溫度計」很有參考價值——她開始恐慌停損，通常代表市場氣氛很悲觀；但不要單獨拿來買賣，最好搭配財報健診、法人動向一起看。</div>
  </div>
  <h3 style="margin:18px 0 8px;font-size:17px">📌 近 14 天她提到的標的</h3>
  <div class="panel" style="overflow-x:auto"><table class="btable num"><thead><tr><th style="text-align:left">標的</th><th>則數</th><th>偏多</th><th>偏空</th><th>綜合（依強度加權）</th><th>最近一則</th></tr></thead><tbody>${recRows || '<tr><td colspan="6" class="empty">近 14 天沒有貼文</td></tr>'}</tbody></table></div>
  <h3 style="margin:18px 0 8px;font-size:17px">🗒️ 最近 30 則貼文訊號</h3>
  <div class="panel" style="overflow-x:auto"><table class="btable num bnev"><thead><tr><th style="text-align:left">日期</th><th style="text-align:left">標的</th><th style="text-align:left">她的動作</th><th style="text-align:left">反向訊號</th><th style="text-align:left">貼文摘要</th><th>結果</th></tr></thead><tbody>${evRows}</tbody></table></div>
  <div class="wtip">＊她沒寫是哪一檔，以 0050 代表大盤。「結果」只在訊號方向改變時計算（同方向連續貼文只算一次）。娛樂性質為主，僅供參考，非投資建議。</div>`;
}
