# -*- coding: utf-8 -*-
"""補強分析：
1. etf_holdings()：ETF 成分股與產業比重（持股「真正曝險」用）
   - 台股 ETF：MoneyDJ 持股明細（每月更新）
   - QQQ：Invesco 官方 API；VOO／IVV／SPY：State Street SPY 每日持股（三者都追蹤標普 500）
2. market_temp()：市場溫度計（貪婪 ↔ 恐懼），每項 0～100 分，越高越貪婪
   - 加權指數、標普 500 距 200 日線；VIX；台股融資餘額 20 日變化；外資台指期淨未平倉；巴逆逆貼文情緒
   - 美國 10 年期公債殖利率只顯示、不計分
每一項失敗都不影響其他項目，失敗的項目不列入平均。
"""
import io
import json
import re
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timedelta

TW_ETF_EXTRA = ["0050", "0056", "006208", "00878", "00919", "00929", "00713", "00692", "00881", "00891", "00631L"]
US_ETF = {"QQQ": "qqq", "VOO": "sp500", "IVV": "sp500", "SPY": "sp500"}


def _clamp(v, lo=0, hi=100):
    return max(lo, min(hi, v))


def _strip(h):
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", h, flags=re.S)
    t = re.sub(r"<[^>]+>", " ", t)
    return re.sub(r"\s+", " ", t.replace("&nbsp;", " "))


# ---------------------------------------------------------------- ETF 成分股
def _moneydj(H, code):
    url = "https://www.moneydj.com/ETF/X/Basic/Basic0007a.xdjhtm?etfid=%s.TW" % code
    t = _strip(H.http_get(url, "moneydj", min_interval=1.2).decode("utf-8", "replace"))
    m = re.search(r"持股明細 資料日期：(\d{4}/\d{2}/\d{2}) 股票名稱 持股\(千股\) 比例 增減 (.*)", t)
    if not m:
        raise ValueError("找不到持股明細")
    date, body = m.group(1), m.group(2)
    items = []
    for nm, w in re.findall(r"(\S+?) [\d,]+\.\d+ (\d+\.\d+) [+\-]?[\d.]+%", body):
        if nm in ("股票名稱",):
            continue
        items.append({"name": nm.rstrip("*"), "w": float(w)})
        if len(items) >= 60:
            break
    ind = []
    mi = re.search(r"比例\(%\) (.*?) [^ ]+-持股明細", t)
    if mi:
        for nm, w in re.findall(r"(\S+) [\d,]+\.\d+ (\d+\.\d+)", mi.group(1)):
            ind.append({"name": nm, "w": float(w)})
    if not items:
        raise ValueError("持股明細解析不到資料")
    return {"date": date.replace("/", "-"), "src": "MoneyDJ", "items": items, "ind": ind}


def _invesco(H, tk):
    url = "https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/%s/holdings/fund?idType=ticker&productType=ETF" % tk
    j = H.get_json(url, "invesco", min_interval=1)
    items = [{"code": h["ticker"], "name": h.get("issuerName") or h["ticker"], "w": round(float(h["percentageOfTotalNetAssets"]), 3)}
             for h in j.get("holdings", []) if h.get("ticker") and h.get("securityTypeCode") == "COM"]
    items.sort(key=lambda x: -x["w"])
    return {"date": j.get("effectiveBusinessDate"), "src": "Invesco 官方", "items": items[:60], "ind": []}


def _xlsx_rows(raw):
    z = zipfile.ZipFile(io.BytesIO(raw))
    ss = []
    if "xl/sharedStrings.xml" in z.namelist():
        x = z.read("xl/sharedStrings.xml").decode("utf-8")
        for si in re.findall(r"<si>(.*?)</si>", x, flags=re.S):
            ss.append("".join(re.findall(r"<t[^>]*>(.*?)</t>", si, flags=re.S)))
    sh = [n for n in z.namelist() if n.startswith("xl/worksheets/sheet")][0]
    x = z.read(sh).decode("utf-8")
    rows = []
    for r in re.findall(r"<row[^>]*>(.*?)</row>", x, flags=re.S):
        cells = {}
        for ref, attrs, body in re.findall(r'<c r="([A-Z]+)\d+"([^>]*)>(.*?)</c>', r, flags=re.S):
            v = re.search(r"<v>(.*?)</v>", body)
            v = v.group(1) if v else "".join(re.findall(r"<t[^>]*>(.*?)</t>", body))
            if 't="s"' in attrs and v != "":
                v = ss[int(v)]
            cells[ref] = v
        rows.append(cells)
    return rows


def _spy(H):
    url = "https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-spy.xlsx"
    rows = _xlsx_rows(H.http_get(url, "ssga", min_interval=1))
    hdr, items, date = None, [], None
    for r in rows:
        vals = list(r.values())
        if not hdr:
            if any(str(v).startswith("As of") for v in vals):
                date = next(str(v) for v in vals if str(v).startswith("As of"))
            if "Ticker" in vals and "Weight" in vals:
                hdr = {v: k for k, v in r.items()}
            continue
        tk, nm, w = r.get(hdr["Ticker"]), r.get(hdr["Name"]), r.get(hdr["Weight"])
        try:
            w = float(w)
        except Exception:
            continue
        if tk and tk not in ("-", "CASH_USD"):
            items.append({"code": tk.replace(".", "-") if tk != "BRK.B" else "BRK-B", "name": nm, "w": round(w, 3)})
    items.sort(key=lambda x: -x["w"])
    if not items:
        raise ValueError("SPY 持股解析不到資料")
    try:
        d = datetime.strptime(date.replace("As of", "").strip(), "%d-%b-%Y").strftime("%Y-%m-%d")
    except Exception:
        d = date
    return {"date": d, "src": "State Street（SPY，代表標普 500）", "items": items[:60], "ind": []}


def etf_holdings(H, tw_codes, us_codes):
    out = {}
    cache = H.cache_load(H.cache_path("insight", "etf_holdings.json")) or {}
    tw = sorted(set(c for c in tw_codes if c.startswith("00")) | set(TW_ETF_EXTRA))
    for c in tw:
        try:
            out[c] = _moneydj(H, c)
            H.src("ETF 成分股（MoneyDJ）", True)
        except Exception as e:
            H.src("ETF 成分股（MoneyDJ）", False, "%s：%s" % (c, str(e)[:60]))
            if c in cache:
                out[c] = cache[c]
    sp = None
    for tk in sorted(set(us_codes) | set(US_ETF)):
        kind = US_ETF.get(tk)
        if not kind:
            continue
        try:
            if kind == "qqq":
                out[tk] = _invesco(H, tk)
            else:
                sp = sp or _spy(H)
                out[tk] = dict(sp)
            H.src("ETF 成分股（美股）", True)
        except Exception as e:
            H.src("ETF 成分股（美股）", False, "%s：%s" % (tk, str(e)[:60]))
            if tk in cache:
                out[tk] = cache[tk]
    H.cache_save(H.cache_path("insight", "etf_holdings.json"), out)
    return out


# ---------------------------------------------------------------- 市場溫度計
def _ma_gap(rows, n=200):
    c = [r["c"] for r in rows if r.get("c") is not None]
    if len(c) < n:
        return None, None
    ma = sum(c[-n:]) / n
    return round((c[-1] / ma - 1) * 100, 2), c[-1]


def _margin(H, trade_dates):
    """台股融資餘額（金額，仟元）最新一天 vs 約 20 個交易日前。"""
    def one(d):
        ds = d.replace("-", "")
        cp = H.cache_path("insight", "margin_%s.json" % ds)
        c = H.cache_load(cp)
        if c:
            return c
        j = H.get_json("https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=%s&selectType=MS&response=json" % ds, "twse", min_interval=2.5)
        if j.get("stat") != "OK":
            raise ValueError(j.get("stat"))
        for row in j["tables"][0]["data"]:
            if "金額" in row[0]:
                v = {"d": d, "bal": float(row[5].replace(",", "")), "prev": float(row[4].replace(",", ""))}
                if d != trade_dates[-1]:
                    H.cache_save(cp, v)
                return v
        raise ValueError("找不到融資金額")
    now = None
    for d in reversed(trade_dates[-3:]):
        try:
            now = one(d)
            break
        except Exception:
            continue
    if not now:
        raise ValueError("最新融資資料抓不到")
    i = trade_dates.index(now["d"])
    old = one(trade_dates[max(0, i - 20)])
    return now, old


def _taifex(H):
    end = datetime.now()
    start = end - timedelta(days=40)
    data = urllib.parse.urlencode({"queryStartDate": start.strftime("%Y/%m/%d"), "queryEndDate": end.strftime("%Y/%m/%d"),
                                   "commodityId": "TXF"}).encode()
    req = urllib.request.Request("https://www.taifex.com.tw/cht/3/futContractsDateDown", data=data,
                                 headers={"User-Agent": H.UA, "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=30, context=H.SSL_CTX) as r:
        raw = r.read()
    txt = raw.decode("big5", "replace") if not raw[:3] == b"\xef\xbb\xbf" else raw.decode("utf-8-sig")
    pts = []
    for ln in txt.splitlines()[1:]:
        f = ln.split(",")
        if len(f) >= 14 and "外資" in f[2]:
            pts.append((f[0].replace("/", "-"), int(f[13])))
    if not pts:
        raise ValueError("期交所沒有回傳外資資料")
    return pts


def market_temp(H, trade_dates, banini=None):
    items, extra = [], []

    def add(key, name, score, value, note, date=None, src=None):
        items.append({"k": key, "name": name, "score": None if score is None else int(round(_clamp(score))),
                      "value": value, "note": note, "date": date, "src": src})

    for sym, nm in (("^TWII", "加權指數"), ("^GSPC", "標普 500")):
        try:
            r = H.yahoo_chart(sym, "2y")["rows"]
            gap, last = _ma_gap(r)
            if gap is None:
                raise ValueError("資料不足 200 天")
            add("ma_" + sym.strip("^").lower(), nm + " 距 200 日線", 50 + gap * 4, "%+.1f%%" % gap,
                "高於長期均線越多越熱；跌破代表偏弱", r[-1]["d"], "Yahoo Finance")
            H.src("市場溫度計", True)
        except Exception as e:
            H.src("市場溫度計", False, "%s：%s" % (sym, str(e)[:50]))
    try:
        r = H.yahoo_chart("^VIX", "3mo")["rows"]
        v = r[-1]["c"]
        add("vix", "VIX 恐慌指數（美股）", 100 - (v - 10) * 5, "%.1f" % v,
            "低於 15 代表市場很放心，高於 25 代表恐慌", r[-1]["d"], "Yahoo Finance")
    except Exception as e:
        H.src("市場溫度計", False, "VIX：%s" % str(e)[:50])
    try:
        now, old = _margin(H, trade_dates)
        chg = (now["bal"] / old["bal"] - 1) * 100
        add("margin", "台股融資餘額 20 日變化", 50 + chg * 4, "%+.1f%%（%s 億）" % (chg, format(round(now["bal"] / 1e5), ",")),
            "散戶借錢買股增加越快越熱；大減代表斷頭、恐慌", now["d"], "證交所")
    except Exception as e:
        H.src("市場溫度計", False, "融資：%s" % str(e)[:50])
    try:
        pts = _taifex(H)
        d, net = pts[-1]
        prev = pts[-21][1] if len(pts) > 20 else pts[0][1]
        add("fut", "外資台指期淨部位", 70 + net / 2000, "%s 口" % format(net, ","),
            "負數＝外資在期貨押下跌（避險或看空）；和 20 個交易日前比 %s 口" % format(net - prev, "+,"), d, "期交所")
    except Exception as e:
        H.src("市場溫度計", False, "期貨：%s" % str(e)[:50])
    if banini and banini.get("recent"):
        up = sum(r["up"] for r in banini["recent"].values())
        dn = sum(r["dn"] for r in banini["recent"].values())
        if up + dn:
            add("banini", "巴逆逆情緒（近 14 天）", 50 - 50 * (up - dn) / (up + dn),
                "停損恐慌 %d 則／買進樂觀 %d 則" % (up, dn), "她越恐慌＝散戶越悲觀（分數越低）", banini.get("last"), "hansai-art 整理")
    try:
        r = H.yahoo_chart("^TNX", "3mo")["rows"]
        v, p = r[-1]["c"], r[max(0, len(r) - 21)]["c"]
        extra.append({"name": "美國 10 年期公債殖利率", "value": "%.2f%%" % v, "chg": round(v - p, 2), "date": r[-1]["d"],
                      "note": "殖利率快速上升通常壓抑股價（特別是科技股）"})
    except Exception:
        pass
    sc = [i["score"] for i in items if i["score"] is not None]
    score = round(sum(sc) / len(sc)) if sc else None
    return {"score": score, "items": items, "extra": extra, "n": len(sc)}
