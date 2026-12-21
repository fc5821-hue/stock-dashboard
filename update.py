# -*- coding: utf-8 -*-
"""個人台股＋美股分析儀表板：抓資料並產生單一靜態 index.html。

用法：python update.py
只使用 Python 標準函式庫（不需另外安裝套件）。
"""
import json
import shutil
import os
import re
import ssl
import sys
import time
import urllib.request
import urllib.error
from datetime import datetime, date, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(BASE, "cache")
WATCHLIST = os.path.join(BASE, "watchlist.json")
HOLDINGS = os.path.join(BASE, "holdings.json")
PUBLIC_DIR = os.environ.get("PUBLIC_DIR") or os.path.join(BASE, "public")
CONTACT = ""   # 只在本機讀取，內容絕不送到外部
TEMPLATE = os.path.join(BASE, "template.html")
OUTPUT = os.path.join(BASE, "index.html")
LWC_DIR = os.path.join(BASE, "vendor", "lightweight-charts-4.2.0")
LWC_FILE = os.path.join(LWC_DIR, "lightweight-charts.standalone.production.js")
LWC_URL = "https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js"

TPE = timezone(timedelta(hours=8))
NOW = datetime.now(TPE)
TODAY = NOW.date()
HISTORY_MONTHS = 13          # 台股抓 13 個月（算 52 週高低）
INST_DAYS = 20               # 三大法人近 20 個交易日
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

# 證交所/櫃買憑證缺 Subject Key Identifier，Python 3.13 起的嚴格模式會拒絕；
# 這裡仍驗證憑證鏈與主機名稱，只關閉 X509 strict 檢查。
SSL_CTX = ssl.create_default_context()
if hasattr(ssl, "VERIFY_X509_STRICT"):
    SSL_CTX.verify_flags &= ~ssl.VERIFY_X509_STRICT

SOURCES = {}   # 來源名稱 -> {"ok": n, "fail": n, "notes": [...]}
_last_req = {}


def log(*a):
    print(*a, flush=True)


def src(name, ok, note=None):
    s = SOURCES.setdefault(name, {"ok": 0, "fail": 0, "notes": []})
    s["ok" if ok else "fail"] += 1
    if note and len(s["notes"]) < 6:
        s["notes"].append(note)


def http_get(url, host_key, min_interval=0.6, retries=3, timeout=25):
    """GET with per-host throttle + retry. 回傳 bytes；失敗丟例外。"""
    last_err = None
    for attempt in range(retries):
        wait = min_interval - (time.time() - _last_req.get(host_key, 0))
        if wait > 0:
            time.sleep(wait)
        _last_req[host_key] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json,text/csv,*/*"})
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as r:
                return r.read()
        except Exception as e:  # noqa
            last_err = e
            time.sleep(2 + attempt * 3)
    raise last_err


def get_json(url, host_key, **kw):
    raw = http_get(url, host_key, **kw)
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception:
        raise ValueError("回傳內容不是 JSON（可能被限流）：" + raw[:80].decode("utf-8", "replace"))


def cache_path(*parts):
    p = os.path.join(CACHE, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def cache_load(path):
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None
    return None


def cache_save(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)


def num(s):
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return float(s)
    s = str(s).replace(",", "").replace("+", "").strip()
    s = re.sub(r"[^0-9.\-]", "", s)
    if s in ("", "-", ".", "--"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def roc_to_iso(s):
    s = s.strip().replace("*", "")
    y, m, d = s.split("/")
    return "%04d-%02d-%02d" % (int(y) + 1911, int(m), int(d))


def months_back(n):
    y, m = TODAY.year, TODAY.month
    out = []
    for _ in range(n):
        out.append((y, m))
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return list(reversed(out))


# ---------------------------------------------------------------- 台股：日成交
def twse_month(code, y, m):
    """證交所 STOCK_DAY。回傳 (rows, name) 或 None（查無資料）。"""
    is_current = (y, m) == (TODAY.year, TODAY.month)
    cp = cache_path("twse_day", "%s_%04d%02d.json" % (code, y, m))
    if not is_current:
        c = cache_load(cp)
        if c is not None:
            return c["rows"], c.get("name")
    url = ("https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=%04d%02d01&stockNo=%s&response=json"
           % (y, m, code))
    j = get_json(url, "twse")
    if j.get("stat") != "OK" or not j.get("data"):
        return None
    name = None
    mt = re.search(r"\d+年\d+月\s+\S+\s+(\S+)", j.get("title", ""))
    if mt:
        name = mt.group(1)
    rows = []
    for r in j["data"]:
        c_ = num(r[6])
        if c_ is None:
            continue
        chg = r[7].strip()
        rows.append({"d": roc_to_iso(r[0]), "o": num(r[3]), "h": num(r[4]), "l": num(r[5]), "c": c_,
                     "v": round((num(r[1]) or 0) / 1000.0),  # 股 -> 張
                     "chg": None if chg.startswith("X") else num(chg)})
    if not is_current:
        cache_save(cp, {"rows": rows, "name": name})
    return rows, name


def tpex_month(code, y, m):
    """櫃買中心 個股日成交。"""
    is_current = (y, m) == (TODAY.year, TODAY.month)
    cp = cache_path("tpex_day", "%s_%04d%02d.json" % (code, y, m))
    if not is_current:
        c = cache_load(cp)
        if c is not None:
            return c["rows"], c.get("name")
    url = ("https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=%s&date=%04d/%02d/01&response=json"
           % (code, y, m))
    j = get_json(url, "tpex")
    tables = j.get("tables") or []
    if not tables or not tables[0].get("data"):
        return None
    t = tables[0]
    name = None
    mt = re.match(r"\s*\S+\s+(\S+)", t.get("subtitle", ""))
    if mt:
        name = mt.group(1)
    rows = []
    for r in t["data"]:
        c_ = num(r[6])
        if c_ is None:
            continue
        rows.append({"d": roc_to_iso(r[0]), "o": num(r[3]), "h": num(r[4]), "l": num(r[5]), "c": c_,
                     "v": round(num(r[1]) or 0),  # 已是張（仟股）
                     "chg": num(r[7])})
    if not is_current:
        cache_save(cp, {"rows": rows, "name": name})
    return rows, name


def fetch_tw_prices(item):
    code = item["code"]
    market = (item.get("market") or "").lower()
    order = ["twse", "tpex"] if market != "tpex" else ["tpex", "twse"]
    if market == "twse":
        order = ["twse"]
    errors = []
    for mk in order:
        fn = twse_month if mk == "twse" else tpex_month
        label = "證交所 STOCK_DAY" if mk == "twse" else "櫃買中心 個股日成交"
        rows, name, got_any = [], None, False
        try:
            months = months_back(HISTORY_MONTHS)
            # 先試最近兩個月，判斷是否為此市場
            probe = fn(code, *months[-1]) or fn(code, *months[-2])
            if probe is None:
                errors.append("%s 查無 %s" % (label, code))
                continue
            for (y, m) in months:
                try:
                    res = fn(code, y, m)
                except Exception as e:  # 單月失敗不致命
                    errors.append("%s %s %d/%02d 失敗：%s" % (label, code, y, m, e))
                    continue
                if res:
                    got_any = True
                    rows.extend(res[0])
                    name = res[1] or name
            if got_any:
                rows.sort(key=lambda r: r["d"])
                src(label, True)
                errors = [e for e in errors if "查無" not in e]  # 自動判斷市場時的「查無」不算錯誤
                return {"rows": rows, "name": name, "market": mk, "source": label, "errors": errors}
        except Exception as e:
            errors.append("%s %s 失敗：%s" % (label, code, e))
            src(label, False, "%s：%s" % (code, e))
    # 備援 1：FinMind
    try:
        start = (TODAY - timedelta(days=HISTORY_MONTHS * 31)).isoformat()
        j = get_json("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=%s&start_date=%s" % (code, start),
                     "finmind", retries=2, timeout=40)
        fr = [x for x in (j.get("data") or []) if (x.get("close") or 0) > 0]
        if not fr:
            raise ValueError(j.get("msg") or "查無資料")
        rows = [{"d": x["date"], "o": x.get("open"), "h": x.get("max"), "l": x.get("min"), "c": x["close"],
                 "v": round((x.get("Trading_Volume") or 0) / 1000.0), "chg": x.get("spread")} for x in fr]
        rows.sort(key=lambda r: r["d"])
        src("FinMind 台股日線（備援）", True)
        return {"rows": rows, "name": None, "market": market or "twse", "source": "FinMind（備援）", "errors": errors}
    except Exception as e:
        errors.append("FinMind %s 失敗：%s" % (code, e))
        src("FinMind 台股日線（備援）", False, "%s：%s" % (code, e))
    # 備援 2：Yahoo
    for suffix in ([".TW", ".TWO"] if market != "tpex" else [".TWO", ".TW"]):
        try:
            res = yahoo_chart(code + suffix, "1y")
            for r in res["rows"]:
                r["v"] = round(r["v"] / 1000.0)
            src("Yahoo Finance（台股備援）", True)
            return {"rows": res["rows"], "name": None, "market": "tpex" if suffix == ".TWO" else "twse",
                    "source": "Yahoo Finance（備援）", "errors": errors}
        except Exception as e:
            errors.append("Yahoo %s%s 失敗：%s" % (code, suffix, e))
    src("Yahoo Finance（台股備援）", False, code)
    return {"rows": [], "name": None, "market": market or "twse", "source": None, "errors": errors}


# ---------------------------------------------------------------- 資料健檢：異常時沿用上次正常的資料
WARNINGS = []   # [{"mk", "code", "name", "msg"}]


def health_check(mk, code, rows, source):
    """檢查日線資料。正常：存成「上次正常」並回傳；異常：改用上次正常的資料（沒有就照用），並記下警告。
    回傳 (rows, source, warn)。"""
    cp = cache_path("lastgood", "%s_%s.json" % (mk, re.sub(r"[^0-9A-Za-z._-]", "_", code)))
    prev = cache_load(cp)
    probs = []
    if not rows:
        probs.append("沒有抓到任何股價")
    else:
        if any(not r.get("d") for r in rows):
            probs.append("有資料缺日期")
        bad = [r for r in rows[-60:] if not r.get("c") or r["c"] <= 0]
        if bad:
            probs.append("有 %d 天股價為 0 或空值" % len(bad))
        lim = 11.0 if mk == "tw" else 40.0   # 台股漲跌幅上限 10%；美股沒有上限，放寬
        good = [r for r in rows if r.get("c") and r["c"] > 0]
        for a, b in zip(good[-21:-1], good[-20:]):
            p = (b["c"] / a["c"] - 1) * 100
            if abs(p) > lim:
                probs.append("%s 單日漲跌 %.1f%%（超過 %.0f%%）" % (b["d"], p, lim))
                break
        if prev and prev.get("rows"):
            n0 = len(prev["rows"])
            if n0 >= 40 and len(rows) < n0 * 0.7:
                probs.append("筆數從 %d 筆突然變成 %d 筆" % (n0, len(rows)))
            if rows and prev["rows"][-1]["d"] > rows[-1]["d"]:
                probs.append("最新日期 %s 比上次 %s 還舊" % (rows[-1]["d"], prev["rows"][-1]["d"]))
    if not probs:
        cache_save(cp, {"rows": rows, "source": source, "saved": NOW.strftime("%Y-%m-%d %H:%M")})
        return rows, source, None
    if prev and prev.get("rows"):
        msg = "；".join(probs) + "。已改用 %s 的正常資料（來源：%s）" % (prev.get("saved", "上次"), prev.get("source") or "—")
        return prev["rows"], (prev.get("source") or "") + "（沿用上次）", msg
    return rows, source, "；".join(probs) + "。沒有上次的資料可以替代，請留意數字是否正確"


# ---------------------------------------------------------------- 台股：三大法人
def twse_t86(d):
    ds = d.strftime("%Y%m%d")
    cp = cache_path("t86", "twse_%s.json" % ds)
    c = cache_load(cp)
    if c is not None:
        return c
    j = get_json("https://www.twse.com.tw/rwd/zh/fund/T86?date=%s&selectType=ALLBUT0999&response=json" % ds, "twse")
    if j.get("stat") != "OK" or not j.get("data"):
        return None
    f = j["fields"]

    def idx(pred):
        for i, name in enumerate(f):
            if pred(name):
                return i
        return None
    i_f1 = idx(lambda n: n.startswith("外陸資買賣超") or (n.startswith("外資") and "買賣超" in n and "不含" in n))
    i_f2 = idx(lambda n: n.startswith("外資自營商買賣超"))
    i_t = idx(lambda n: n.startswith("投信買賣超"))
    i_d = idx(lambda n: n == "自營商買賣超股數")
    i_all = idx(lambda n: n.startswith("三大法人買賣超"))
    out = {}
    for r in j["data"]:
        code = r[0].strip()
        fn_ = (num(r[i_f1]) or 0) + (num(r[i_f2]) or 0 if i_f2 is not None else 0)
        out[code] = [round(fn_ / 1000), round((num(r[i_t]) or 0) / 1000),
                     round((num(r[i_d]) or 0) / 1000), round((num(r[i_all]) or 0) / 1000)]
    cache_save(cp, out)
    return out


def tpex_t86(d):
    ds = d.strftime("%Y%m%d")
    cp = cache_path("t86", "tpex_%s.json" % ds)
    c = cache_load(cp)
    if c is not None:
        return c
    j = get_json("https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=%s&response=json"
                 % d.strftime("%Y/%m/%d"), "tpex")
    tables = j.get("tables") or []
    if not tables or not tables[0].get("data"):
        return None
    out = {}
    for r in tables[0]["data"]:
        # 欄位：代號,名稱, 外資(不含自營)x3, 外資自營商x3, 外資合計x3, 投信x3, 自營(自行)x3, 自營(避險)x3, 自營合計x3, 合計
        if len(r) < 24:
            continue
        out[r[0].strip()] = [round((num(r[10]) or 0) / 1000), round((num(r[13]) or 0) / 1000),
                             round((num(r[22]) or 0) / 1000), round((num(r[23]) or 0) / 1000)]
    cache_save(cp, out)
    return out


def fetch_institutional(tw_items, trade_dates):
    """回傳 {code: [[date, 外資, 投信, 自營, 合計], ...]}（單位：張）。"""
    res = {it["code"]: [] for it in tw_items}
    need = {"twse": [it["code"] for it in tw_items if it.get("_market") == "twse"],
            "tpex": [it["code"] for it in tw_items if it.get("_market") == "tpex"]}
    for mk, codes in need.items():
        if not codes:
            continue
        label = "證交所 T86 三大法人" if mk == "twse" else "櫃買中心 三大法人"
        fn = twse_t86 if mk == "twse" else tpex_t86
        ok_days = 0
        for ds in trade_dates[-INST_DAYS:]:
            d = date.fromisoformat(ds)
            try:
                day = fn(d)
            except Exception as e:
                src(label, False, "%s：%s" % (ds, e))
                continue
            if day is None:
                src(label, False, "%s 尚未公布" % ds)
                continue
            ok_days += 1
            for code in codes:
                if code in day:
                    res[code].append([ds] + day[code])
        if ok_days:
            src(label, True)
    return res


# ---------------------------------------------------------------- 台股：月營收
def fetch_revenue(tw_items):
    out = {}
    for mk, url, label in [
        ("twse", "https://openapi.twse.com.tw/v1/opendata/t187ap05_L", "證交所 OpenAPI 月營收（上市）"),
        ("tpex", "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", "櫃買中心 OpenAPI 月營收（上櫃）"),
    ]:
        codes = [it["code"] for it in tw_items if it.get("_market") == mk]
        if not codes:
            continue
        try:
            j = get_json(url, mk, timeout=40)
            for r in j:
                code = (r.get("公司代號") or "").strip()
                if code in codes:
                    ym = r.get("資料年月", "")
                    out[code] = {
                        "ym": "%d年%d月" % (int(ym[:-2]), int(ym[-2:])) if len(ym) >= 4 else ym,
                        "rev": num(r.get("營業收入-當月營收")),          # 千元
                        "mom": num(r.get("營業收入-上月比較增減(%)")),
                        "yoy": num(r.get("營業收入-去年同月增減(%)")),
                        "cum_yoy": num(r.get("累計營業收入-前期比較增減(%)")),
                        "_ym": "%04d-%02d" % (int(ym[:-2]) + 1911, int(ym[-2:])) if len(ym) >= 4 else "",
                    }
            src(label, True)
        except Exception as e:
            src(label, False, str(e))
    return out


# ---------------------------------------------------------------- 台股：月營收歷史（公開資訊觀測站彙總表）
MOPS_HOST = "https://mopsov.twse.com.tw"
_ROW_RE = re.compile(r"<tr align=right><td align=center>\s*([0-9A-Z]+)\s*</td><td align=left>.*?</td>((?:\s*<td nowrap>[^<]*</td>)+)",
                     re.S | re.I)


def mops_month(folder, y, m, kind):
    """抓某月全市場月營收彙總表。回傳 {code: [當月營收千元, 月增%, 年增%, 累計年增%]}；查無回傳 None。"""
    cp = cache_path("rev", "%s_%04d%02d_%d.json" % (folder, y, m, kind))
    # 兩個月前（含）以前的資料已定稿，可以快取
    settled = (TODAY.year * 12 + TODAY.month) - (y * 12 + m) >= 2
    if settled:
        c = cache_load(cp)
        if c is not None:
            return c
    url = "%s/nas/t21/%s/t21sc03_%d_%d_%d.html" % (MOPS_HOST, folder, y - 1911, m, kind)
    try:
        raw = http_get(url, "mops", min_interval=1.2, retries=2)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    html = raw.decode("cp950", "replace").replace("Td", "td").replace("TD", "td")
    out = {}
    for code, cells in _ROW_RE.findall(html):
        vals = [num(v) for v in re.findall(r"<td nowrap>([^<]*)</td>", cells)]
        if len(vals) < 8 or vals[0] is None:
            continue
        out[code] = [vals[0], vals[3], vals[4], vals[7]]
    if not out:
        return None
    if settled:
        cache_save(cp, out)
    return out


def fetch_revenue_hist(tw_items, n_months=12):
    """回傳 {code: [["YYYY-MM", 營收千元, 月增%, 年增%, 累計年增%], ...]}（由舊到新）。"""
    res = {}
    label = "公開資訊觀測站 月營收彙總表（近 12 個月）"
    months = months_back(n_months + 1)[:-1]   # 不含本月（本月營收尚未公布）
    for mk, folder in (("twse", "sii"), ("tpex", "otc")):
        codes = [it["code"] for it in tw_items if it.get("_market") == mk and not it["code"].startswith("00")]
        if not codes:
            continue
        ok = 0
        for (y, m) in months:
            try:
                day = mops_month(folder, y, m, 0)
                if day is None:
                    continue
                miss = [c for c in codes if c not in day]
                if miss:   # 外國企業（KY）在另一張表
                    try:
                        day = dict(day, **(mops_month(folder, y, m, 1) or {}))
                    except Exception:
                        pass
                ok += 1
                for c in codes:
                    if c in day:
                        res.setdefault(c, []).append(["%04d-%02d" % (y, m)] + day[c])
            except Exception as e:
                src(label, False, "%s %d/%02d：%s" % (folder, y, m, e))
        if ok:
            src(label, True)
    return res


# ---------------------------------------------------------------- 本益比／殖利率／股價淨值比
def fetch_valuation(tw_items):
    """回傳 {code: {"pe", "dy", "pb", "date"}}。本益比 0 或空白（虧損）視為 None。"""
    out = {}

    def pos(v):
        v = num(v)
        return v if v and v > 0 else None
    jobs = [("twse", "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", "證交所 OpenAPI BWIBBU_ALL（本益比／殖利率）",
             ("Code", "PEratio", "DividendYield", "PBratio", "Date")),
            ("tpex", "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis",
             "櫃買中心 OpenAPI 本益比／殖利率",
             ("SecuritiesCompanyCode", "PriceEarningRatio", "YieldRatio", "PriceBookRatio", "Date"))]
    for mk, url, label, (kc, kpe, kdy, kpb, kd) in jobs:
        codes = [it["code"] for it in tw_items if it.get("_market") == mk]
        if not codes:
            continue
        try:
            j = get_json(url, mk, timeout=40)
            for r in j:
                c = (r.get(kc) or "").strip()
                if c in codes:
                    d = str(r.get(kd) or "")
                    out[c] = {"pe": pos(r.get(kpe)), "dy": num(r.get(kdy)), "pb": pos(r.get(kpb)),
                              "date": "%d-%s-%s" % (int(d[:-4]) + 1911, d[-4:-2], d[-2:]) if len(d) >= 6 else d}
            src(label, True)
        except Exception as e:
            src(label, False, str(e))
    return out


# ---------------------------------------------------------------- 選股雷達：全市場（上市＋上櫃普通股）篩選用資料
def fetch_radar(trade_dates):
    """回傳 {"cols": [...], "rows": [[...], ...], "date", "rev_ym"}。只收 4 碼、非 0 開頭的普通股。"""
    stock = re.compile(r"^[1-9]\d{3}$")
    base = {}   # code -> dict

    def row(c, mk):
        return base.setdefault(c, {"mk": mk, "code": c})
    # 1) 收盤價、成交量
    for mk, url, kc, kn, kp, kchg, kv, label in [
        ("L", "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", "Code", "Name", "ClosingPrice", "Change", "TradeVolume",
         "證交所 OpenAPI 全市場收盤（選股雷達）"),
        ("O", "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes", "SecuritiesCompanyCode", "CompanyName",
         "Close", "Change", "TradingShares", "櫃買中心 OpenAPI 全市場收盤（選股雷達）")]:
        try:
            j = get_json(url, "twse" if mk == "L" else "tpex", timeout=60)
            dmax = ""
            for r in j:
                c = (r.get(kc) or "").strip()
                if not stock.match(c):
                    continue
                p = num(r.get(kp))
                if not p:
                    continue
                o = row(c, mk)
                o["name"] = (r.get(kn) or "").strip()
                o["close"] = p
                ch = num(r.get(kchg))
                o["chg"] = round(ch / (p - ch) * 100, 2) if ch is not None and p - ch else None
                o["vol"] = round((num(r.get(kv)) or 0) / 1000)
                dmax = max(dmax, str(r.get("Date") or ""))
            src(label, True)
        except Exception as e:
            src(label, False, str(e))
    # 2) 本益比／殖利率／淨值比
    for url, kc, kpe, kdy, kpb, label in [
        ("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", "Code", "PEratio", "DividendYield", "PBratio", "證交所本益比（選股雷達）"),
        ("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis", "SecuritiesCompanyCode", "PriceEarningRatio",
         "YieldRatio", "PriceBookRatio", "櫃買本益比（選股雷達）")]:
        try:
            for r in get_json(url, "twse" if "twse" in url else "tpex", timeout=60):
                c = (r.get(kc) or "").strip()
                if c in base:
                    pe, pb = num(r.get(kpe)), num(r.get(kpb))
                    base[c].update(pe=pe if pe and pe > 0 else None, dy=num(r.get(kdy)), pb=pb if pb and pb > 0 else None)
            src(label, True)
        except Exception as e:
            src(label, False, str(e))
    # 3) 最新月營收（含產業別）
    rev_ym = ""
    for url, mk, label in [("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", "twse", "證交所月營收（選股雷達）"),
                           ("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", "tpex", "櫃買月營收（選股雷達）")]:
        try:
            for r in get_json(url, mk, timeout=60):
                c = (r.get("公司代號") or "").strip()
                if c in base:
                    ym = str(r.get("資料年月") or "")
                    base[c].update(ind=(r.get("產業別") or "").strip(), yoy=num(r.get("營業收入-去年同月增減(%)")),
                                   cum=num(r.get("累計營業收入-前期比較增減(%)")),
                                   ym="%04d-%02d" % (int(ym[:-2]) + 1911, int(ym[-2:])) if len(ym) >= 4 else "")
                    rev_ym = max(rev_ym, base[c]["ym"])
            src(label, True)
        except Exception as e:
            src(label, False, str(e))
    # 4) 近 3 個月營收年增（公開資訊觀測站彙總表，已定稿的月份有快取）
    hist = {}
    if rev_ym:
        y0, m0 = int(rev_ym[:4]), int(rev_ym[5:])
        mons = [((y0 * 12 + m0 - 1 - k) // 12, (y0 * 12 + m0 - 1 - k) % 12 + 1) for k in (2, 1, 0)]
    else:
        mons = months_back(4)[:-1]
    for (y, m) in mons:
        for folder in ("sii", "otc"):
            for kind in (0, 1):
                try:
                    d = mops_month(folder, y, m, kind) or {}
                    for c, v in d.items():
                        if c in base:
                            hist.setdefault(c, {})["%04d-%02d" % (y, m)] = v[2]
                except Exception as e:
                    src("公開資訊觀測站月營收（選股雷達）", False, "%s %d/%02d：%s" % (folder, y, m, e))
    mkeys = ["%04d-%02d" % ym for ym in mons]
    for c, o in base.items():
        h = hist.get(c, {})
        ys = [h.get(k) for k in mkeys]
        o["up3"] = sum(1 for v in ys if v is not None and v > 0) if any(v is not None for v in ys) else None
        o["min3"] = min(v for v in ys if v is not None) if any(v is not None for v in ys) else None
    if hist:
        src("公開資訊觀測站月營收（選股雷達）", True)
    # 5) 三大法人近 5 日（外資＋投信）
    days = []
    for ds in trade_dates[-5:]:
        d = date.fromisoformat(ds)
        day = {}
        for fn in (twse_t86, tpex_t86):
            try:
                day.update(fn(d) or {})
            except Exception as e:
                src("三大法人（選股雷達）", False, "%s：%s" % (ds, e))
        if day:
            days.append(day)
    for c, o in base.items():
        seq = [(dd[c][0] + dd[c][1]) if c in dd else 0 for dd in days]
        o["inst5"] = sum(seq) if days else None
        n = 0
        for v in reversed(seq):
            if v > 0:
                n += 1
            else:
                break
        o["idays"] = n if days else None
    if days:
        src("三大法人（選股雷達）", True)
    cols = ["mk", "code", "name", "ind", "close", "chg", "vol", "pe", "dy", "pb", "yoy", "cum", "up3", "min3", "inst5", "idays"]
    rnd = lambda v: round(v, 1) if isinstance(v, float) else v
    rows = [[rnd(o.get(k)) for k in cols] for o in base.values() if o.get("close")]
    rows.sort(key=lambda r: r[1])
    log("選股雷達：%d 檔" % len(rows))
    return {"cols": cols, "rows": rows, "date": trade_dates[-1] if trade_dates else "", "rev_ym": rev_ym,
            "rev_months": mkeys, "inst_days": len(days)}


def trailing_yield(divs, price, asof):
    """近 12 個月（除息日在 365 天內）配息合計 ÷ 股價。回傳 (殖利率%, 配息合計, 次數)。"""
    if not price:
        return None, None, 0
    cutoff = (date.fromisoformat(asof) - timedelta(days=365)).isoformat()
    got = [a for d, a in (divs or []) if d > cutoff]
    tot = sum(got)
    return round(tot / price * 100, 2), round(tot, 4), len(got)


# ---------------------------------------------------------------- 匯率與持股
def fetch_usdtwd(fallback):
    """美元兌新台幣。只查詢公開匯率，不送出任何持股資料。"""
    try:
        j = get_json("https://query1.finance.yahoo.com/v8/finance/chart/TWD=X?range=5d&interval=1d", "yahoo",
                     min_interval=0.4, retries=2)
        meta = j["chart"]["result"][0]["meta"]
        v = float(meta["regularMarketPrice"])
        if 20 < v < 50:
            src("Yahoo Finance 匯率 USD/TWD", True)
            t = meta.get("regularMarketTime")
            return v, "Yahoo Finance", (datetime.fromtimestamp(t, tz=TPE).strftime("%Y-%m-%d %H:%M") if t else None)
        raise ValueError("匯率數值異常 %s" % v)
    except Exception as e:
        src("Yahoo Finance 匯率 USD/TWD", False, str(e))
    try:
        j = get_json("https://open.er-api.com/v6/latest/USD", "erapi", retries=2)
        v = float(j["rates"]["TWD"])
        if 20 < v < 50:
            src("ExchangeRate-API 匯率（備援）", True)
            return v, "ExchangeRate-API（open.er-api.com）", (j.get("time_last_update_utc") or "")[:16]
        raise ValueError("匯率數值異常 %s" % v)
    except Exception as e:
        src("ExchangeRate-API 匯率（備援）", False, str(e))
    if fallback:
        return float(fallback), "holdings.json 設定的固定匯率", None
    return None, None, None


CLOUD_URL_FILE = os.path.join(BASE, "cloud_url.txt")   # 本機版：有這個檔就從 Google 試算表讀持股（不進 git）


def load_cloud_holdings():
    if not os.path.exists(CLOUD_URL_FILE):
        return None
    with open(CLOUD_URL_FILE, encoding="utf-8-sig") as f:
        url = f.read().strip()
    if not url:
        return None
    try:
        j = get_json(url + ("&" if "?" in url else "?") + "a=get", "gas", retries=2, timeout=30)
        if not j.get("ok"):
            raise RuntimeError(j.get("error") or "試算表回應錯誤")
    except Exception as e:
        log("讀取 Google 試算表持股失敗，改用 holdings.json：", e)
        return None
    tw, us = [], []
    for x in j.get("hold") or []:
        if x.get("mk") == "us":
            us.append({"symbol": x["code"], "shares": x["shares"], "avg_cost": x["avg_cost"]})
        else:
            tw.append({"code": x["code"], "shares": x["shares"], "avg_cost": x["avg_cost"]})
    old = {}
    if os.path.exists(HOLDINGS):
        try:
            with open(HOLDINGS, encoding="utf-8-sig") as f:
                old = json.load(f)
        except Exception:
            old = {}
    h = {"_說明": "這份由 Google 試算表自動產生（cloud_url.txt），要改持股請改試算表",
         "fx_usdtwd": old.get("fx_usdtwd", 32.0), "tw": tw, "us": us}
    with open(HOLDINGS, "w", encoding="utf-8") as f:
        json.dump(h, f, ensure_ascii=False, indent=2)
    log("持股來自 Google 試算表：台股 %d 筆、美股 %d 筆" % (len(tw), len(us)))
    return h


def load_holdings():
    h = load_cloud_holdings()
    if h is not None:
        return h
    if not os.path.exists(HOLDINGS):
        return None
    with open(HOLDINGS, encoding="utf-8-sig") as f:
        return json.load(f)


def build_holdings(h, tw_out, us_out):
    """計算持股損益（本機計算，不計手續費與稅）。"""
    fx, fx_src, fx_time = fetch_usdtwd(h.get("fx_usdtwd"))
    price = {("tw", x["code"]): x for x in tw_out}
    price.update({("us", x["code"]): x for x in us_out})
    rows, errs = [], []
    for mk in ("tw", "us"):
        for it in h.get(mk, []) or []:
            code = str(it.get("code") or it.get("symbol") or "").strip()
            code = code.upper() if mk == "us" else code
            sh, cost = num(it.get("shares")), num(it.get("avg_cost"))
            if not code or not sh or cost is None:
                errs.append("%s 欄位不完整（需要代號、shares、avg_cost）" % (code or "?"))
                continue
            x = price.get((mk, code))
            a = x and x.get("a")
            row = {"mk": mk, "code": code, "name": (x or {}).get("name") or code, "shares": sh, "avg_cost": cost,
                   "cost": round(sh * cost, 4), "price": None}
            if a:
                p = a["close"]
                rate = 1.0 if mk == "tw" else fx
                row.update({"price": p, "date": a["date"], "mv": round(sh * p, 4),
                            "pnl": round(sh * (p - cost), 4), "ret": pct(p, cost),
                            "day_pnl": None if a["chg"] is None else round(sh * a["chg"], 4)})
                if rate:
                    row.update({"mv_twd": round(row["mv"] * rate), "cost_twd": round(row["cost"] * rate),
                                "pnl_twd": round(row["pnl"] * rate),
                                "day_pnl_twd": None if row["day_pnl"] is None else round(row["day_pnl"] * rate)})
            else:
                errs.append("%s 取不到價格" % code)
            rows.append(row)
    valid = [r for r in rows if r.get("mv_twd") is not None]
    tot_mv = sum(r["mv_twd"] for r in valid)
    tot_cost = sum(r["cost_twd"] for r in valid)
    for r in valid:
        r["weight"] = round(r["mv_twd"] / tot_mv * 100, 2) if tot_mv else None
    if any(r["mk"] == "us" for r in rows) and not fx:
        errs.append("取不到美元匯率，美股未計入總計")
    return {
        "example": bool(h.get("_example")), "rows": rows, "errors": errs,
        "fx": fx, "fx_src": fx_src, "fx_time": fx_time,
        "total": {"mv": tot_mv, "cost": tot_cost, "pnl": tot_mv - tot_cost, "ret": pct(tot_mv, tot_cost),
                  "day_pnl": sum(r.get("day_pnl_twd") or 0 for r in valid), "n": len(valid)},
    }


# ---------------------------------------------------------------- 美股
def yahoo_chart(symbol, rng="1y"):
    last = None
    for host in ("query1", "query2"):
        url = "https://%s.finance.yahoo.com/v8/finance/chart/%s?range=%s&interval=1d&includePrePost=false&events=div" % (
            host, urllib.request.quote(symbol), rng)
        try:
            j = get_json(url, "yahoo", min_interval=0.4, retries=2)
            res = (j.get("chart") or {}).get("result")
            if not res:
                raise ValueError((j.get("chart") or {}).get("error") or "無資料")
            r0 = res[0]
            meta = r0.get("meta", {})
            off = meta.get("gmtoffset", 0)
            ts = r0.get("timestamp") or []
            q = (r0.get("indicators", {}).get("quote") or [{}])[0]
            rows = []
            rmt = meta.get("regularMarketTime")
            rm_day = (datetime.fromtimestamp(rmt + off, tz=timezone.utc).strftime("%Y-%m-%d") if rmt else None)
            for i, t in enumerate(ts):
                c = q.get("close", [None])[i]
                d0 = datetime.fromtimestamp(t + off, tz=timezone.utc).strftime("%Y-%m-%d")
                if c is None and i == len(ts) - 1 and d0 == rm_day and meta.get("regularMarketPrice"):
                    # 最新一筆日線尚未結算時，用報價資訊補上
                    c = meta["regularMarketPrice"]
                    q = {k: list(v) for k, v in q.items()}
                    q["close"][i] = c
                    q["high"][i] = q["high"][i] or meta.get("regularMarketDayHigh") or c
                    q["low"][i] = q["low"][i] or meta.get("regularMarketDayLow") or c
                    q["open"][i] = q["open"][i] or c
                    q["volume"][i] = q["volume"][i] or meta.get("regularMarketVolume") or 0
                if c is None:
                    continue
                d = datetime.fromtimestamp(t + off, tz=timezone.utc).strftime("%Y-%m-%d")
                rows.append({"d": d, "o": q["open"][i], "h": q["high"][i], "l": q["low"][i], "c": c,
                             "v": q["volume"][i] or 0, "chg": None})
            # 同一天去重（保留最後）
            ded = {}
            for r in rows:
                ded[r["d"]] = r
            rows = [ded[k] for k in sorted(ded)]
            for r in rows:
                for k in ("o", "h", "l", "c"):
                    if r[k] is not None:
                        r[k] = round(r[k], 4)
            if not rows:
                raise ValueError("無日線資料")
            divs = []
            for v in ((r0.get("events") or {}).get("dividends") or {}).values():
                if v.get("amount") and v.get("date"):
                    divs.append([datetime.fromtimestamp(v["date"] + off, tz=timezone.utc).strftime("%Y-%m-%d"),
                                 round(float(v["amount"]), 6)])
            divs.sort()
            return {"rows": rows, "name": meta.get("shortName") or meta.get("longName"),
                    "currency": meta.get("currency"), "host": host, "divs": divs}
        except Exception as e:
            last = e
    raise last


def stooq_csv(symbol):
    url = "https://stooq.com/q/d/l/?s=%s.us&i=d" % symbol.lower()
    raw = http_get(url, "stooq", retries=1).decode("utf-8", "replace")
    if not raw.startswith("Date,"):
        raise ValueError("stooq 未回傳 CSV（可能需要瀏覽器驗證）")
    rows = []
    cutoff = (TODAY - timedelta(days=380)).isoformat()
    for line in raw.strip().splitlines()[1:]:
        p = line.split(",")
        if len(p) < 6 or p[0] < cutoff:
            continue
        rows.append({"d": p[0], "o": num(p[1]), "h": num(p[2]), "l": num(p[3]), "c": num(p[4]),
                     "v": num(p[5]) or 0, "chg": None})
    if not rows:
        raise ValueError("stooq 無資料")
    return {"rows": rows, "name": None, "currency": "USD"}


def fetch_us(item):
    sym = item["symbol"]
    errors = []
    try:
        r = yahoo_chart(sym, "1y")
        # 1y 日線有時少了最近一個交易日，用 5d 補齊
        try:
            recent = yahoo_chart(sym, "5d")["rows"]
            have = {x["d"]: i for i, x in enumerate(r["rows"])}
            for x in recent:
                if x["d"] in have:
                    r["rows"][have[x["d"]]] = x
                elif x["d"] > r["rows"][-1]["d"]:
                    r["rows"].append(x)
        except Exception as e:
            errors.append("Yahoo %s 近 5 日補資料失敗：%s" % (sym, e))
        src("Yahoo Finance chart API", True)
        r["source"] = "Yahoo Finance"
        r["errors"] = errors
        return r
    except Exception as e:
        errors.append("Yahoo %s 失敗：%s" % (sym, e))
        src("Yahoo Finance chart API", False, "%s：%s" % (sym, e))
    try:
        r = stooq_csv(sym)
        src("Stooq CSV（備援）", True)
        r["source"] = "Stooq（備援）"
        r["errors"] = errors
        return r
    except Exception as e:
        errors.append("Stooq %s 失敗：%s" % (sym, e))
        src("Stooq CSV（備援）", False, "%s：%s" % (sym, e))
    return {"rows": [], "name": None, "source": None, "errors": errors}


# ---------------------------------------------------------------- 指標計算
def sma(vals, n):
    out, s = [], 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        out.append(round(s / n, 4) if i >= n - 1 else None)
    return out


def pct(a, b):
    if a is None or b in (None, 0):
        return None
    return round((a / b - 1) * 100, 2)


def analyze(rows, inst=None, is_tw=True):
    if not rows:
        return None
    closes = [r["c"] for r in rows]
    vols = [r["v"] for r in rows]
    ma5, ma20, ma60 = sma(closes, 5), sma(closes, 20), sma(closes, 60)
    vma20 = sma(vols, 20)
    last = rows[-1]
    prev_c = rows[-2]["c"] if len(rows) > 1 else None
    if last.get("chg") is not None:
        chg = last["chg"]
        prev_c = last["c"] - chg
    else:
        chg = (last["c"] - prev_c) if prev_c is not None else None
    chg_pct = pct(last["c"], prev_c)

    # 52 週（約 365 天）
    cutoff = (date.fromisoformat(last["d"]) - timedelta(days=365)).isoformat()
    win = [r for r in rows if r["d"] > cutoff]
    span_days = (date.fromisoformat(last["d"]) - date.fromisoformat(win[0]["d"])).days
    full52 = span_days >= 350
    hi52 = max((r["h"] or r["c"]) for r in win)
    lo52 = min((r["l"] or r["c"]) for r in win)
    prior = win[:-1]
    alerts = []

    def add(level, text):
        alerts.append({"level": level, "text": text})

    if prior:
        p_hi = max((r["h"] or r["c"]) for r in prior)
        p_lo = min((r["l"] or r["c"]) for r in prior)
        tag = "52 週" if full52 else "資料區間（約 %d 個月）" % max(1, round(span_days / 30))
        if (last["h"] or last["c"]) > p_hi:
            add("up", "創%s新高 %s" % (tag, fmt_price(hi52)))
        if (last["l"] or last["c"]) < p_lo:
            add("down", "創%s新低 %s" % (tag, fmt_price(lo52)))

    # 20 日線穿越（近 3 個交易日內）
    for k in range(len(rows) - 1, max(len(rows) - 4, 0), -1):
        if ma20[k] is None or ma20[k - 1] is None:
            break
        above_now, above_prev = closes[k] > ma20[k], closes[k - 1] > ma20[k - 1]
        if above_now != above_prev:
            when = "今日" if k == len(rows) - 1 else rows[k]["d"][5:].replace("-", "/") + " "
            add("up" if above_now else "down", "%s%s 20 日線（月線 %s）" % (when, "站上" if above_now else "跌破",
                                                                     fmt_price(ma20[k])))
            break
    # 5/20 黃金/死亡交叉（今日）
    if len(rows) > 1 and None not in (ma5[-1], ma20[-1], ma5[-2], ma20[-2]):
        if ma5[-2] <= ma20[-2] and ma5[-1] > ma20[-1]:
            add("up", "5 日線向上穿越 20 日線")
        elif ma5[-2] >= ma20[-2] and ma5[-1] < ma20[-1]:
            add("down", "5 日線向下跌破 20 日線")
    # 量能
    if vma20[-1] and len(vols) > 20:
        avg_prev = sum(vols[-21:-1]) / 20
        if avg_prev and vols[-1] >= 2 * avg_prev:
            add("info", "成交量放大，為前 20 日均量 %.1f 倍" % (vols[-1] / avg_prev))
    # 外資連買連賣
    streak = None
    if inst:
        s, direction = 0, 0
        for row in reversed(inst):
            f = row[1]
            dsg = 1 if f > 0 else (-1 if f < 0 else 0)
            if dsg == 0:
                break
            if direction == 0:
                direction = dsg
            if dsg != direction:
                break
            s += 1
        if s:
            streak = {"dir": direction, "days": s,
                      "sum": sum(r[1] for r in inst[-s:])}
            if s >= 3:
                add("up" if direction > 0 else "down",
                    "外資連%s %d 日，累計 %s 張" % ("買" if direction > 0 else "賣", s,
                                                 format(abs(streak["sum"]), ",")))
        t_s = 0
        for row in reversed(inst):
            if row[2] > 0 and t_s >= 0:
                t_s += 1
            else:
                break
        if t_s >= 3:
            add("up", "投信連買 %d 日" % t_s)

    def ret(n):
        return pct(closes[-1], closes[-1 - n]) if len(closes) > n else None

    return {
        "date": last["d"], "close": last["c"], "chg": None if chg is None else round(chg, 4), "chg_pct": chg_pct,
        "open": last["o"], "high": last["h"], "low": last["l"], "vol": last["v"],
        "vol_ma20": None if vma20[-1] is None else round(vma20[-1]),
        "ma5": ma5[-1], "ma20": ma20[-1], "ma60": ma60[-1],
        "hi52": hi52, "lo52": lo52, "full52": full52, "span_days": span_days,
        "from_hi52": pct(last["c"], hi52), "from_lo52": pct(last["c"], lo52),
        "r5": ret(5), "r20": ret(20), "r60": ret(60), "r120": ret(120),
        "alerts": alerts, "streak": streak,
        "series": {"d": [r["d"] for r in rows], "o": [r["o"] for r in rows], "h": [r["h"] for r in rows],
                   "l": [r["l"] for r in rows], "c": closes, "v": vols, "ma5": ma5, "ma20": ma20, "ma60": ma60},
    }


def fmt_price(p):
    if p is None:
        return "-"
    if p >= 1000:
        return format(round(p, 1), ",.1f").rstrip("0").rstrip(".") if p % 1 else format(int(p), ",")
    return ("%.2f" % p).rstrip("0").rstrip(".") if p % 1 else "%d" % p


# ---------------------------------------------------------------- 主程式
def ensure_lwc():
    if os.path.exists(LWC_FILE) and os.path.getsize(LWC_FILE) > 100000:
        with open(LWC_FILE, encoding="utf-8") as f:
            return f.read()
    os.makedirs(LWC_DIR, exist_ok=True)
    log("下載 lightweight-charts ...")
    raw = http_get(LWC_URL, "cdn").decode("utf-8")
    if "Lightweight Charts" not in raw[:400]:
        raise RuntimeError("lightweight-charts 下載內容異常")
    with open(LWC_FILE, "w", encoding="utf-8") as f:
        f.write(raw)
    return raw


def main():
    with open(WATCHLIST, encoding="utf-8-sig") as f:
        wl = json.load(f)
    tw_items = wl.get("tw", [])
    us_items = wl.get("us", [])
    try:
        holdings = load_holdings()
    except Exception as e:
        holdings = {"_error": "holdings.json 格式錯誤：%s" % e}
    if holdings and not holdings.get("_error"):
        # 持有但不在自選清單的股票，也要抓價格（只送出股票代號）
        have_tw = {str(x["code"]).strip() for x in tw_items}
        have_us = {str(x["symbol"]).strip().upper() for x in us_items}
        for it in holdings.get("tw", []) or []:
            c = str(it.get("code") or "").strip()
            if c and c not in have_tw:
                tw_items.append({"code": c, "name": it.get("name"), "market": it.get("market")})
                have_tw.add(c)
        for it in holdings.get("us", []) or []:
            s = str(it.get("symbol") or it.get("code") or "").strip().upper()
            if s and s not in have_us:
                us_items.append({"symbol": s, "name": it.get("name")})
                have_us.add(s)

    tw_out = []
    for it in tw_items:
        it["code"] = str(it["code"]).strip()
        log("台股", it["code"], "...")
        r = fetch_tw_prices(it)
        r["rows"], r["source"], warn = health_check("tw", it["code"], r["rows"], r["source"])
        it["_market"] = r["market"]
        it["_rows"] = r["rows"]
        nm = it.get("name") or r["name"] or it["code"]
        if warn:
            WARNINGS.append({"mk": "tw", "code": it["code"], "name": nm, "msg": warn})
            log("   ⚠", warn)
        tw_out.append({"code": it["code"], "name": nm,
                       "market": r["market"], "source": r["source"], "errors": r["errors"], "warn": warn})
        log("   ", len(r["rows"]), "筆", r["source"], ("；".join(r["errors"]) if not r["rows"] else ""))

    # 以資料最多的台股交易日當作三大法人日期
    trade_dates = max((it["_rows"] for it in tw_items), key=len, default=[])
    trade_dates = [r["d"] for r in trade_dates]
    log("三大法人 ...")
    inst = fetch_institutional(tw_items, trade_dates) if trade_dates else {}
    log("月營收 ...")
    rev = fetch_revenue(tw_items)
    log("月營收歷史（近 12 個月）...")
    rev_hist = fetch_revenue_hist(tw_items)
    log("本益比／殖利率 ...")
    val = fetch_valuation(tw_items)
    log("選股雷達（全市場）...")
    try:
        radar = fetch_radar(trade_dates)
    except Exception as e:
        log("選股雷達失敗：", e)
        radar = None

    for it, o in zip(tw_items, tw_out):
        o["inst"] = inst.get(it["code"], [])
        o["rev_hist"] = rev_hist.get(it["code"], [])
        latest = rev.get(it["code"])
        h_last = o["rev_hist"][-1] if o["rev_hist"] else None
        if h_last and (not latest or h_last[0] > latest.get("_ym", "")):
            y, m = h_last[0].split("-")
            latest = {"ym": "%d年%d月" % (int(y) - 1911, int(m)), "rev": h_last[1], "mom": h_last[2],
                      "yoy": h_last[3], "cum_yoy": h_last[4], "_ym": h_last[0]}
        o["revenue"] = latest
        o["a"] = analyze(it["_rows"], o["inst"], True)
        v = val.get(it["code"])
        if v and v.get("dy") is not None:
            o["val"] = dict(v, est=False)
        elif o["a"]:
            # ETF 等沒有證交所殖利率：用 Yahoo 近 12 個月配息 ÷ 收盤價推算
            try:
                yh = yahoo_chart(it["code"] + (".TWO" if it.get("_market") == "tpex" else ".TW"), "1y")
                dy, dsum, dn = trailing_yield(yh.get("divs"), o["a"]["close"], o["a"]["date"])
                o["val"] = {"pe": (v or {}).get("pe"), "pb": (v or {}).get("pb"), "dy": dy, "div_sum": dsum,
                            "div_n": dn, "est": True, "date": o["a"]["date"]}
                src("Yahoo Finance 配息紀錄（台股 ETF 殖利率推算）", True)
            except Exception as e:
                o["val"] = v
                src("Yahoo Finance 配息紀錄（台股 ETF 殖利率推算）", False, "%s：%s" % (it["code"], e))
        r = o["revenue"]
        if o["a"] and r and r.get("yoy") is not None and r["yoy"] > 20:
            mth = re.sub(r"^\d+年", "", r.get("ym") or "")
            o["a"]["alerts"].append({"level": "up", "text": "%s營收年增 %.1f%%（>20%%）" % (mth, r["yoy"])})

    us_out = []
    for it in us_items:
        sym = str(it["symbol"]).strip().upper()
        log("美股", sym, "...")
        r = fetch_us({"symbol": sym})
        r["rows"], r["source"], warn = health_check("us", sym, r["rows"], r.get("source"))
        a = analyze(r["rows"], None, False)
        nm = it.get("name") or r.get("name") or sym
        if warn:
            WARNINGS.append({"mk": "us", "code": sym, "name": nm, "msg": warn})
            log("   ⚠", warn)
        o = {"code": sym, "name": nm, "source": r.get("source"),
             "errors": r.get("errors", []), "a": a, "val": None, "warn": warn}
        if a and "divs" in r:   # 只有 Yahoo 成功時才有配息紀錄
            dy, dsum, dn = trailing_yield(r["divs"], a["close"], a["date"])
            o["val"] = {"dy": dy if dn else None, "div_sum": dsum, "div_n": dn, "est": False, "pe": None, "pb": None,
                        "date": a["date"]}
        us_out.append(o)
        log("   ", len(r["rows"]), "筆", r.get("source"))

    hold = None
    if holdings:
        if holdings.get("_error"):
            hold = {"rows": [], "errors": [holdings["_error"]], "total": None}
        else:
            log("持股損益（本機計算）...")
            hold = build_holdings(holdings, tw_out, us_out)

    log("大盤指數 ...")
    bench = {}
    for key, sym, nm, mk in (("TWII", "^TWII", "台股加權指數", "tw"), ("GSPC", "^GSPC", "標普 500 指數", "us"),
                             ("IXIC", "^IXIC", "那斯達克綜合指數", "us")):
        try:
            r = yahoo_chart(sym, "2y")
            bench[key] = {"name": nm, "mk": mk, "d": [x["d"] for x in r["rows"]], "c": [x["c"] for x in r["rows"]]}
            src("Yahoo Finance 大盤指數", True)
        except Exception as e:
            src("Yahoo Finance 大盤指數", False, "%s：%s" % (sym, e))

    log("財報健診 ...")
    try:
        import fundamentals
        health = fundamentals.build(tw_out, us_out, log=log, src=src)
    except Exception as e:
        health = []
        src("財報健診", False, str(e))

    log("回測（近 5 年）...")
    try:
        import backtest
        _rev_memo = {}

        def _mops(folder, y, m):
            k = (folder, y, m)
            if k not in _rev_memo:
                try:
                    _rev_memo[k] = mops_month(folder, y, m, 0) or {}
                except Exception:
                    _rev_memo[k] = {}
            return _rev_memo[k]

        def rev_hist_bt(code, market):
            folder = "otc" if market == "tpex" else "sii"
            out = {}
            for (y, m) in months_back(backtest.YEARS * 12 + 6)[:-1]:
                v = _mops(folder, y, m).get(code)
                if v:
                    out["%04d-%02d" % (y, m)] = v[2]
            return out
        bt_items = [{"mk": "tw", "code": o["code"], "name": o["name"], "market": o.get("market"), "is_etf": o["code"].startswith("00"),
                     "yahoo": o["code"] + (".TWO" if o.get("market") == "tpex" else ".TW")} for o in tw_out if o.get("a")]
        bt_items += [{"mk": "us", "code": o["code"], "name": o["name"], "is_etf": o["code"] in ("VOO", "QQQ", "SPY", "VT", "VTI", "BND", "SCHD"),
                      "yahoo": o["code"]} for o in us_out if o.get("a")]
        bt = backtest.build(bt_items, lambda s: yahoo_chart(s, "10y"), rev_hist_bt, log=log, src=src)
    except Exception as e:
        bt = None
        src("回測", False, str(e))

    log("巴逆逆指標 ...")
    try:
        import banini
        bn = banini.build(get_json, cache_path("banini_events.json"), log=log, src=src)
    except Exception as e:
        bn = None
        src("巴逆逆指標", False, str(e)[:80])

    log("ETF 成分股、市場溫度計 ...")
    try:
        import insight
        H = sys.modules[__name__]
        etfh = insight.etf_holdings(H, [o["code"] for o in tw_out], [o["code"] for o in us_out])
    except Exception as e:
        etfh = None
        src("ETF 成分股（MoneyDJ）", False, str(e)[:80])
    try:
        mtemp = insight.market_temp(sys.modules[__name__], trade_dates, bn)
    except Exception as e:
        mtemp = None
        src("市場溫度計", False, str(e)[:80])

    data = {
        "generated": NOW.strftime("%Y-%m-%d %H:%M"),
        "tw": tw_out, "us": us_out, "hold": hold, "health": health, "bench": bench,
        "sources": [{"name": k, **v} for k, v in SOURCES.items()],
        "radar": radar,
        "warnings": WARNINGS,
        "backtest": bt,
        "banini": bn,
        "etfh": etfh,
        "mtemp": mtemp,
    }
    lwc = ensure_lwc()
    with open(TEMPLATE, encoding="utf-8") as f:
        tpl = f.read()
    with open(os.path.join(BASE, "cloud.js"), encoding="utf-8") as f:
        js = f.read() + "\n"
    with open(os.path.join(BASE, "custom.js"), encoding="utf-8") as f:
        js += f.read()
    with open(os.path.join(BASE, "extra.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    with open(os.path.join(BASE, "radar.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    with open(os.path.join(BASE, "backtest.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    with open(os.path.join(BASE, "tech.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    with open(os.path.join(BASE, "banini.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    with open(os.path.join(BASE, "insight.js"), encoding="utf-8") as f:
        js += "\n" + f.read()
    tpl = tpl.replace("/*__CUSTOM__*/", js)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    # 加入主畫面（PWA）只在公開版啟用；本機 file:// 版不掛 manifest
    pwa = ('<link rel="manifest" href="./manifest.webmanifest"><meta name="theme-color" content="#0b1626">'
           '<link rel="icon" href="./icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="./icon-192.png">'
           '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="股票儀表板">')
    pub_tpl = tpl.replace("<!--__PWA__-->", pwa)
    tpl = tpl.replace("<!--__PWA__-->", "")
    html = tpl.replace("/*__LWC__*/", lwc.replace("</script", "<\\/script")).replace("/*__DATA__*/null", payload)
    with open(OUTPUT, "w", encoding="utf-8") as f:
        f.write(html)
    # 公開版（手機／分享用）：不含 holdings.json 的持股，訪客在自己的瀏覽器輸入持股
    try:
        fx, fx_src, fx_time = fetch_usdtwd(None)
    except Exception:
        fx, fx_src, fx_time = None, None, None
    pub = dict(data, hold=None, public=True, contact=CONTACT,
               fx={"fx": fx, "src": fx_src, "time": fx_time})
    ppay = json.dumps(pub, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    os.makedirs(PUBLIC_DIR, exist_ok=True)
    with open(os.path.join(PUBLIC_DIR, "index.html"), "w", encoding="utf-8") as f:
        f.write(pub_tpl.replace("/*__LWC__*/", lwc.replace("</script", "<\\/script")).replace("/*__DATA__*/null", ppay))
    latest = {o["code"]: {"name": o["name"], "close": o["a"]["close"], "chg_pct": o["a"]["chg_pct"], "ma60": o["a"]["ma60"],
                          "date": o["a"]["date"]} for o in tw_out + us_out if o.get("a")}
    with open(os.path.join(PUBLIC_DIR, "latest.json"), "w", encoding="utf-8") as f:
        json.dump(latest, f, ensure_ascii=False)
    man = os.path.join(BASE, "manual.html")
    if os.path.exists(man):
        shutil.copy(man, os.path.join(PUBLIC_DIR, "manual.html"))
    for asset in ("manifest.webmanifest", "sw.js", "icon.svg", "icon-192.png", "icon-512.png"):
        if os.path.exists(os.path.join(BASE, asset)):
            shutil.copy(os.path.join(BASE, asset), os.path.join(PUBLIC_DIR, asset))
    # 美股全市場財報（給網頁上自己加入的美股用，只在開啟時才下載）
    try:
        import us_fund
        us_fund.build_frames(os.path.join(PUBLIC_DIR, "us_fund.json"), log=log)
    except Exception as e:
        log("美股全市場財報失敗：", e)
    log("公開版：", os.path.join(PUBLIC_DIR, "index.html"))
    log("\n資料來源狀態：")
    for s in data["sources"]:
        log("  %-28s 成功 %d  失敗 %d  %s" % (s["name"], s["ok"], s["fail"], "；".join(s["notes"])))
    log("\n已產生：", OUTPUT)


if __name__ == "__main__":
    sys.exit(main())
