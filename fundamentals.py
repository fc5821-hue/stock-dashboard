"""財報健診：抓台股季報數字（FinMind 公開 API，免登入）並讀取 analysis.json 的文字分析。
由 update.py 呼叫；也可單獨執行 `python fundamentals.py 2330` 看抓到的數字。"""
import json
import os
import sys
import time
import urllib.request
from datetime import date, datetime

BASE = os.path.dirname(os.path.abspath(__file__))
ANALYSIS = os.path.join(BASE, "analysis.json")
CACHE = os.path.join(BASE, "cache", "fund")
API = "https://api.finmindtrade.com/api/v4/data?dataset=%s&data_id=%s&start_date=%s"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) stock-dashboard"


def _get(dataset, code, start):
    url = API % (dataset, code, start)
    for i in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                j = json.loads(r.read().decode("utf-8"))
            if j.get("status") not in (200, None) and j.get("msg") != "success":
                raise ValueError(j.get("msg"))
            return j.get("data") or []
        except Exception:
            if i == 2:
                raise
            time.sleep(2 + i * 3)


def _pivot(rows):
    out = {}
    for r in rows:
        out.setdefault(r["date"], {})[r["type"]] = r["value"]
    return out


def _q(d):  # '2026-09-30' -> '2026Q3'
    y, m, _ = d.split("-")
    return "%sQ%d" % (y, (int(m) - 1) // 3 + 1)


def _pct(a, b):
    return None if a is None or b in (None, 0) else (a / b - 1) * 100


def _ratio(a, b):
    return None if a is None or b in (None, 0) else a / b * 100


def fetch_tw_fund(code):
    """回傳近 8 季損益、最新資產負債、今年累計現金流。快取一天。"""
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, "%s_%s.json" % (code, date.today().isoformat()))
    if os.path.exists(cp):
        with open(cp, encoding="utf-8") as f:
            return json.load(f)
    start = "%d-01-01" % (date.today().year - 3)
    inc = _pivot(_get("TaiwanStockFinancialStatements", code, start))
    bal = _pivot(_get("TaiwanStockBalanceSheet", code, start))
    cf = _pivot(_get("TaiwanStockCashFlowsStatement", code, start))
    if not inc:
        return None
    ds = sorted(inc)
    quarters = []
    for d in ds[-8:]:
        x = inc[d]
        rev, gp, op, ni = x.get("Revenue"), x.get("GrossProfit"), x.get("OperatingIncome"), x.get("IncomeAfterTaxes")
        prev = inc.get("%d%s" % (int(d[:4]) - 1, d[4:]), {})
        quarters.append({
            "q": _q(d), "rev": rev, "eps": x.get("EPS"),
            "gm": _ratio(gp, rev), "om": _ratio(op, rev), "nm": _ratio(ni, rev),
            "rev_yoy": _pct(rev, prev.get("Revenue")), "eps_yoy": _pct(x.get("EPS"), prev.get("EPS")),
        })
    lb = bal.get(sorted(bal)[-1]) if bal else {}
    bal_out = {
        "q": _q(sorted(bal)[-1]) if bal else None,
        "debt_ratio": _ratio(lb.get("Liabilities"), lb.get("TotalAssets")),
        "current_ratio": _ratio(lb.get("CurrentAssets"), lb.get("CurrentLiabilities")),
        "cash": lb.get("CashAndCashEquivalents"),
    }
    cf_out = None
    if cf:
        last = sorted(cf)[-1]
        c = cf[last]
        prev = cf.get("%d%s" % (int(last[:4]) - 1, last[4:]), {})
        ocf, capex = c.get("CashFlowsFromOperatingActivities"), c.get("PropertyAndPlantAndEquipment")
        pocf, pcapex = prev.get("CashFlowsFromOperatingActivities"), prev.get("PropertyAndPlantAndEquipment")
        fcf = None if ocf is None else ocf + (capex or 0)
        pfcf = None if pocf is None else pocf + (pcapex or 0)
        cf_out = {"q": _q(last), "ocf": ocf, "capex": capex, "fcf": fcf, "fcf_prev": pfcf, "ocf_yoy": _pct(ocf, pocf)}
    out = {"quarters": quarters, "bal": bal_out, "cf": cf_out, "fetched": datetime.now().strftime("%Y-%m-%d %H:%M")}
    for f in os.listdir(CACHE):
        if f.startswith(code + "_"):
            os.remove(os.path.join(CACHE, f))
    with open(cp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    return out


def load_analysis():
    if not os.path.exists(ANALYSIS):
        return {}
    with open(ANALYSIS, encoding="utf-8-sig") as f:
        return json.load(f)


def build(tw_out, us_out, log=print, src=None):
    """依 analysis.json 有寫分析的股票產生財報健診資料。"""
    an = load_analysis()
    items = []
    US_ETF = {"VOO", "QQQ", "SPY", "VT", "VTI", "BND", "SCHD", "IVV", "DIA", "SMH", "SOXX", "TLT"}
    try:
        import us_fund
        _tick = us_fund.tickers()
    except Exception as e:
        us_fund, _tick = None, None
        if src:
            src("SEC EDGAR 美股財報", False, str(e))
    for o in tw_out + us_out:
        a = an.get(o["code"])
        mk = "tw" if o in tw_out else "us"
        rec = {"code": o["code"], "name": o["name"], "mk": mk, "an": a, "fund": None}
        is_etf = (a or {}).get("kind") == "etf" or o["code"].startswith("00") or o["code"] in US_ETF
        if mk == "us" and not is_etf and us_fund and _tick:
            try:
                rec["fund"] = us_fund.fetch_us_fund(o["code"], _tick)
                if src:
                    src("SEC EDGAR 美股財報（財報健診）", True)
            except Exception as e:
                log("   美股財報抓取失敗", o["code"], e)
                if src:
                    src("SEC EDGAR 美股財報（財報健診）", False, "%s：%s" % (o["code"], e))
        if not a:   # 沒有文字分析：網頁顯示「尚無分析」（有財報數字就一併顯示），不要空白
            if mk == "tw" and not is_etf:
                try:
                    rec["fund"] = fetch_tw_fund(o["code"])
                except Exception:
                    pass
            items.append(rec)
            continue
        if rec["mk"] == "tw" and a.get("kind") != "etf":
            try:
                rec["fund"] = fetch_tw_fund(o["code"])
                if src:
                    src("FinMind 季報（財報健診）", True)
            except Exception as e:
                log("   財報抓取失敗", o["code"], e)
                if src:
                    src("FinMind 季報（財報健診）", False, "%s：%s" % (o["code"], e))
        items.append(rec)
    return items


if __name__ == "__main__":
    print(json.dumps(fetch_tw_fund(sys.argv[1] if len(sys.argv) > 1 else "2330"), ensure_ascii=False, indent=1))
