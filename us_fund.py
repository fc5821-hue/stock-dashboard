"""美股財報數字：美國證管會（SEC）EDGAR XBRL 公開資料，免費、官方。

- fetch_us_fund(sym)：追蹤清單裡的美股，用 companyfacts 取得近幾季（依公司自己的會計年度標示，例如 FY27 Q3）。
- build_frames()：全市場用 frames API（每個科目每季一個檔），產生 us_fund.json 給網頁上自己加入的美股用（日曆季）。
SEC 規定請求要附聯絡 Email 的 User-Agent，且每秒不超過 10 次。
"""
import json
import os
import time
import urllib.request
from datetime import date, timedelta

UA = "stock-dashboard hihoneyoops@gmail.com"
BASE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(BASE, "cache", "sec")
REV = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
       "RevenueFromContractWithCustomerIncludingAssessedTax"]
COGS = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"]
_last = [0.0]


def _get(url, cache_name=None, max_age_h=None):
    if cache_name:
        p = os.path.join(CACHE, cache_name)
        if os.path.exists(p) and (max_age_h is None or time.time() - os.path.getmtime(p) < max_age_h * 3600):
            with open(p, encoding="utf-8") as f:
                return json.load(f)
    for i in range(3):
        wait = 0.15 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                j = json.loads(r.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if i == 2:
                raise
            time.sleep(2 + i * 3)
        except Exception:
            if i == 2:
                raise
            time.sleep(2 + i * 3)
    if cache_name:
        os.makedirs(CACHE, exist_ok=True)
        with open(os.path.join(CACHE, cache_name), "w", encoding="utf-8") as f:
            json.dump(j, f)
    return j


def tickers():
    j = _get("https://www.sec.gov/files/company_tickers.json", "company_tickers.json", max_age_h=24 * 7)
    return {v["ticker"].upper(): int(v["cik_str"]) for v in j.values()}


def _days(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _series(facts, names, unit="USD"):
    """公司可能中途換科目名稱：以「最新一期」最新的科目為主，其他科目只補缺的期。"""
    got = [_series1(facts, n, unit) for n in names]
    got = [g for g in got if g[0]]
    if not got:
        return {}, []
    got.sort(key=lambda g: max(g[0]), reverse=True)
    qv, av = dict(got[0][0]), list(got[0][1])
    have = {(s, e) for s, e, _ in av}
    for g in got[1:]:
        for k, v in g[0].items():
            qv.setdefault(k, v)
        av += [x for x in g[1] if (x[0], x[1]) not in have]
    return qv, av


def _series1(facts, n, unit="USD"):
    """回傳 (quarters{end: val}, annuals[(start, end, val)])，同一期取最新申報。"""
    q, ann = {}, {}
    for n in [n]:
        f = facts.get(n)
        if not f:
            continue
        for e in (f.get("units") or {}).get(unit, []):
            if e.get("form") not in ("10-Q", "10-K", "10-Q/A", "10-K/A") or "start" not in e:
                continue
            d = _days(e["start"], e["end"])
            if 75 <= d <= 105:
                if e["end"] not in q or e.get("filed", "") >= q[e["end"]][1]:
                    q[e["end"]] = (e["val"], e.get("filed", ""))
            elif 340 <= d <= 390:
                k = (e["start"], e["end"])
                if k not in ann or e.get("filed", "") >= ann[k][1]:
                    ann[k] = (e["val"], e.get("filed", ""))
        if q:
            break   # 用第一個有資料的科目名稱，避免混用
    qv = {k: v[0] for k, v in q.items()}
    av = [(s, e, v[0]) for (s, e), v in ann.items()]
    # 第四季：年度 − 前三季
    for s, e, v in av:
        if e in qv:
            continue
        ins = [k for k in qv if s < k < e]
        if len(ins) == 3:
            qv[e] = v - sum(qv[k] for k in ins)
    return qv, av


def _instant(facts, name, unit="USD"):
    f = facts.get(name)
    if not f:
        return None, None
    es = [e for e in (f.get("units") or {}).get(unit, []) if e.get("form") in ("10-Q", "10-K") and "start" not in e]
    if not es:
        return None, None
    e = max(es, key=lambda x: (x["end"], x.get("filed", "")))
    return e["val"], e["end"]


def _match(d, keys, back_days=364, tol=12):
    t = date.fromisoformat(d) - timedelta(days=back_days)
    best = [k for k in keys if abs((date.fromisoformat(k) - t).days) <= tol]
    return best[0] if best else None


def _pct(a, b):
    return None if a is None or not b else (a / b - 1) * 100 if b > 0 else None


def _ratio(a, b):
    return None if a is None or not b else a / b * 100


def fetch_us_fund(sym, tick=None):
    tick = tick or tickers()
    cik = tick.get(sym.upper())
    if not cik:
        return None
    j = _get("https://data.sec.gov/api/xbrl/companyfacts/CIK%010d.json" % cik, "facts_%d.json" % cik, max_age_h=20)
    if not j:
        return None
    F = (j.get("facts") or {}).get("us-gaap") or {}
    rev, ann = _series(F, REV)
    if not rev:
        return None
    gp, _ = _series(F, ["GrossProfit"])
    cogs, _ = _series(F, COGS)
    oi, _ = _series(F, ["OperatingIncomeLoss"])
    eps, _ = _series(F, ["EarningsPerShareDiluted", "EarningsPerShareBasic"], unit="USD/shares")
    fye = None
    if ann:
        fye = int(max(ann, key=lambda x: x[1])[1][5:7])

    def label(d):
        if not fye:
            return d[:7]
        y, m = int(d[:4]), int(d[5:7])
        n = ((m - fye - 1) % 12) // 3 + 1
        fy = y if m <= fye else y + 1
        return "FY%02d Q%d" % (fy % 100, n)
    ends = sorted(rev)[-8:]
    quarters = []
    for d in ends:
        r = rev[d]
        g = gp.get(d)
        if g is None and d in cogs:
            g = r - cogs[d]
        p = _match(d, rev.keys())
        pe = _match(d, eps.keys()) if d in eps else None
        quarters.append({"q": label(d), "end": d, "rev": r, "gm": _ratio(g, r), "om": _ratio(oi.get(d), r),
                         "eps": None if eps.get(d) is None else round(eps[d], 2), "rev_yoy": _pct(r, rev.get(p)) if p else None,
                         "eps_yoy": _pct(eps.get(d), eps.get(pe)) if pe else None})
    li, ld = _instant(F, "Liabilities")
    asx, ad = _instant(F, "Assets")
    if li is None:
        eq, _ = _instant(F, "StockholdersEquity")
        li = asx - eq if asx is not None and eq is not None else None
    ac, _ = _instant(F, "AssetsCurrent")
    lc, _ = _instant(F, "LiabilitiesCurrent")
    cash, _ = _instant(F, "CashAndCashEquivalentsAtCarryingValue")
    cf = None
    try:   # 今年累計自由現金流 = 營業現金流 − 資本支出（以最新一份財報的累計期間）
        def ytd(name):
            es = [e for e in ((F.get(name) or {}).get("units") or {}).get("USD", []) if e.get("form") in ("10-Q", "10-K") and "start" in e]
            return {(e["start"], e["end"]): e["val"] for e in es}
        o, c = ytd("NetCashProvidedByUsedInOperatingActivities"), ytd("PaymentsToAcquirePropertyPlantAndEquipment")
        if o:
            k = max(o, key=lambda x: (x[1], -_days(*x)))
            k = max([x for x in o if x[1] == k[1]], key=lambda x: _days(*x))   # 同一截止日取最長（年初至今）
            prev = [x for x in o if abs(_days(x[1], k[1]) - 365) <= 12 and abs(_days(*x) - _days(*k)) <= 12]
            f0 = o[k] - c.get(k, 0)
            f1 = (o[prev[0]] - c.get(prev[0], 0)) if prev else None
            cf = {"q": label(k[1]), "fcf": f0, "fcf_prev": f1}
    except Exception:
        cf = None
    return {"cur": "USD", "src": "SEC EDGAR", "quarters": quarters[-8:],
            "bal": {"q": label(ld) if ld else None, "debt_ratio": _ratio(li, asx), "current_ratio": _ratio(ac, lc), "cash": cash},
            "cf": cf}


# ---------------------------------------------------------------- 全市場（frames）：給網頁上自己加入的美股
def _cq(y, q):
    return "CY%dQ%d" % (y, q)


def build_frames(out_path, log=print):
    tick = tickers()
    cik2t = {}
    for t, c in tick.items():
        if c not in cik2t or len(t) < len(cik2t[c]):
            cik2t[c] = t
    today = date.today()
    y, q = today.year, (today.month - 1) // 3 + 1
    qs = []
    for _ in range(10):
        q -= 1
        if q == 0:
            y, q = y - 1, 4
        qs.append((y, q))
    qs.reverse()   # 由舊到新，最近 10 個已結束的日曆季

    def frame(concept, period, unit="USD"):
        y_, q_ = period
        settled = (today.year * 4 + (today.month - 1) // 3) - (y_ * 4 + q_ - 1) >= 3
        name = "frame_%s_%s_%s.json" % (concept, unit.replace("/", "-"), _cq(y_, q_))
        j = _get("https://data.sec.gov/api/xbrl/frames/us-gaap/%s/%s/%s.json" % (concept, unit, _cq(y_, q_)),
                 name, max_age_h=None if settled else 20)
        return {d["cik"]: d["val"] for d in (j or {}).get("data", [])}
    data = {}   # cik -> {period: {...}}
    for per in qs:
        rv = {}
        for c in REV:
            for k, v in frame(c, per).items():
                rv.setdefault(k, v)
        gp, oi = frame("GrossProfit", per), frame("OperatingIncomeLoss", per)
        eps = frame("EarningsPerShareDiluted", per, "USD-per-shares")
        for k, v in rv.items():
            if k in cik2t and v:
                data.setdefault(k, {})[per] = (v, gp.get(k), oi.get(k), eps.get(k))
    # 負債比：最近兩季的期末數
    li, asx = {}, {}

    def inst(concept, per):
        j = _get("https://data.sec.gov/api/xbrl/frames/us-gaap/%s/USD/%sI.json" % (concept, _cq(*per)),
                 "frame_%sI_%s.json" % (concept, _cq(*per)), max_age_h=20)
        return {d["cik"]: d["val"] for d in (j or {}).get("data", [])}
    for per in qs[-3:]:   # 由舊到新覆蓋，留下最新的
        li.update(inst("Liabilities", per))
        asx.update(inst("Assets", per))
    out = {}
    for k, per_map in data.items():
        ps = sorted(per_map)
        if not ps:
            continue
        rows = []
        for per in ps[-4:]:
            r, g, o, e = per_map[per]
            prev = per_map.get((per[0] - 1, per[1]))
            rows.append(["%dQ%d" % per, r, None if g is None else round(g / r * 100, 1), None if o is None else round(o / r * 100, 1),
                         e, None if not prev or not prev[0] or prev[0] <= 0 else round((r / prev[0] - 1) * 100, 1),
                         None if not prev or prev[3] is None or e is None or not prev[3] or prev[3] <= 0 else round((e / prev[3] - 1) * 100, 1)])
        if ps[-1] < qs[-4]:
            continue   # 一年以上沒有新資料的公司不收
        out[cik2t[k]] = {"q": rows, "d": None if k not in li or k not in asx or not asx[k] else round(li[k] / asx[k] * 100, 1)}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"src": "SEC EDGAR XBRL frames（日曆季）", "cols": ["季", "營收", "毛利率", "營益率", "EPS", "營收年增", "EPS年增"],
                   "items": out}, f, ensure_ascii=False, separators=(",", ":"))
    log("美股全市場財報（SEC frames）：%d 家" % len(out))
    return len(out)


if __name__ == "__main__":
    import sys
    print(json.dumps(fetch_us_fund(sys.argv[1] if len(sys.argv) > 1 else "SNDK"), ensure_ascii=False, indent=1))
