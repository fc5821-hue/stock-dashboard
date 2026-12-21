# -*- coding: utf-8 -*-
"""巴逆逆（8zz）反指標：讀社群整理好的公開資料，壓縮成網頁要用的格式。

資料來源：github.com/hansai-art/8zz-Contrarian-Indicator-TradingView 的 docs/events.json
（作者整理巴逆逆臉書公開貼文 → AI 分類成「偏多／偏空」反向訊號，並算好歷史結果）。
我們只讀、不改，網頁上註明出處。抓不到時沿用上次的快取。
"""
import json
import os
from datetime import datetime, timedelta

SRC_URL = "https://raw.githubusercontent.com/hansai-art/8zz-Contrarian-Indicator-TradingView/main/docs/events.json"
SRC_PAGE = "https://github.com/hansai-art/8zz-Contrarian-Indicator-TradingView"

# 不是台股代號的常見標的，給中文名稱
NAMES = {
    "MU": "美光", "TSM": "台積電 ADR", "NVDA": "輝達", "AAPL": "蘋果", "TSLA": "特斯拉", "SMCI": "美超微",
    "SI=F": "白銀期貨", "GC=F": "黃金期貨", "CL=F": "原油期貨", "^TWII": "加權指數", "BTC-USD": "比特幣", "ETH-USD": "以太幣",
    "00631L": "元大台灣50正2", "00635U": "期元大S&P黃金", "00981A": "主動統一台股增長", "00632R": "元大台灣50反1",
}


def _final(curve):
    try:
        return round(curve[-1]["value"] - 100, 1)
    except Exception:
        return None


def _post_text(tooltip):
    # tooltip 格式：「動作 | 代號\n指標: … | 強度: …\nFB 12/09 09:05 貼文內容…」
    lines = (tooltip or "").split("\n")
    act = lines[0].split("|")[0].strip() if lines else ""
    text = ""
    for ln in lines[2:]:
        text += (" " if text else "") + ln.strip()
    if text.startswith("FB "):
        parts = text.split(" ", 3)   # FB 12/09 09:05 內容
        text = parts[3] if len(parts) > 3 else ""
    return act, text[:160]


def build(get_json, cache_file, log=print, src=None):
    raw = None
    try:
        raw = get_json(SRC_URL, "github_raw", timeout=40)
        if not isinstance(raw, dict) or "events" not in raw:
            raise ValueError("格式不對")
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(raw, f, ensure_ascii=False)
        src and src("巴逆逆指標", True)
    except Exception as e:
        log("巴逆逆指標下載失敗，改用上次資料：", e)
        src and src("巴逆逆指標", False, str(e)[:80])
        if os.path.exists(cache_file):
            with open(cache_file, encoding="utf-8") as f:
                raw = json.load(f)
    if not raw:
        return None

    ev = sorted(raw.get("events", []), key=lambda e: e.get("unix_ms", 0))
    st = raw.get("stats", {})
    mb = st.get("mode_b", st)
    out_ev = []
    for e in ev[-60:]:
        act, text = _post_text(e.get("tooltip"))
        out_ev.append({
            "d": e.get("date"), "t": (e.get("time_utc") or "")[:16],
            "tk": e.get("ticker"), "fb": bool(e.get("ticker_is_fallback")),
            "dir": e.get("direction"), "s": e.get("strength"),
            "act": act, "txt": text, "url": e.get("source_url") or "",
            "flip": bool(e.get("is_flip")), "res": e.get("outcome"), "pnl": e.get("pnl_pct"),
        })

    # 近 14 天各標的的訊號（偏多次數、偏空次數、強度加總）
    last_day = ev[-1]["date"] if ev else None
    recent = {}
    if last_day:
        cut = (datetime.strptime(last_day, "%Y-%m-%d") - timedelta(days=14)).strftime("%Y-%m-%d")
        for e in ev:
            if e.get("date", "") < cut:
                continue
            r = recent.setdefault(e["ticker"], {"up": 0, "dn": 0, "score": 0, "last": None, "n": 0})
            r["n"] += 1
            if e.get("direction", 0) > 0:
                r["up"] += 1
            else:
                r["dn"] += 1
            r["score"] += (e.get("direction") or 0) * (e.get("strength") or 1)
            r["last"] = e.get("date")

    curves = raw.get("equity_curves", {}) or {}
    return {
        "src": SRC_PAGE,
        "gen": (st.get("generated_at") or "")[:10],
        "last": last_day,
        "names": NAMES,
        "stats": {
            "total": st.get("total_events"), "flips": mb.get("resolved_flips"),
            "wins": mb.get("wins"), "losses": mb.get("losses"), "flats": mb.get("flats"),
            "win_rate": mb.get("win_rate"), "avg": mb.get("avg_pnl_pct"),
            "bull_wr": mb.get("bullish_win_rate"), "bear_wr": mb.get("bearish_win_rate"),
            "ret_b": _final(curves.get("mode_b")), "ret_0050": _final(curves.get("benchmark_0050")),
            "start": (curves.get("benchmark_0050") or [{}])[0].get("date"),
        },
        "recent": recent,
        "events": out_ev,
    }
