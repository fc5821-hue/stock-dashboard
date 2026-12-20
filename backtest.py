"""回測：在 update.py 先算好，網頁只負責顯示。

策略（訊號用當天收盤判斷，隔一個交易日收盤成交，避免偷看未來）：
  ma_cross  均線黃金交叉買進／死亡交叉賣出（20 日線 vs 60 日線）
  ma60_exit 站上季線（60 日線）買進、跌破季線出場
  rev_mom   營收動能：最近公布的 3 個月營收年增都 > 10% 就持有，否則出場（只限台股個股）
            月營收以「次月 10 日公布」計，第 11 天起才能用，避免用到還沒公布的數字。
比較：直接買進持有、大盤（台股 0050、美股 VOO，皆含配息再投入）。
成本：台股手續費 0.1425%（不打折，買賣各一次）＋證交稅（股票 0.3%、ETF 0.1%，賣出時）；美股每次買賣 0.1%。
報酬含配息：持有期間的配息視為再投入。
"""
import math
from datetime import date, timedelta

YEARS = 5
FEE_TW = 0.001425
FEE_US = 0.001
STRATS = [
    ("ma_cross", "均線交叉（20 日線／60 日線）"),
    ("ma60_exit", "跌破季線出場"),
    ("rev_mom", "營收動能（近 3 月年增都 > 10%）"),
]


def tr_series(rows, divs):
    """回傳 [(date, close, tr)]；tr 為含配息再投入的總報酬指數。"""
    dv = {}
    for d, a in divs or []:
        dv[d] = dv.get(d, 0) + a
    out, tr, prev = [], 1.0, None
    for r in rows:
        c = r.get("c")
        if not c or c <= 0:
            continue
        if prev:
            tr *= (c + dv.get(r["d"], 0)) / prev
        out.append((r["d"], c, tr))
        prev = c
    return out


def sma(vals, n):
    out, s = [], 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        out.append(s / n if i >= n - 1 else None)
    return out


def rev_signal(days, rev):
    """rev: {"YYYY-MM": 年增%}。回傳每天是否符合（以已公布資料判斷）。"""
    sig = []
    for d in days:
        y, m, dd = int(d[:4]), int(d[5:7]), int(d[8:10])
        # 這天能看到的最新月份：dd > 10 → 上個月；否則上上個月
        k = y * 12 + (m - 1) - (1 if dd > 10 else 2)
        ys = [rev.get("%04d-%02d" % ((k - i) // 12, (k - i) % 12 + 1)) for i in range(3)]
        sig.append(None if any(v is None for v in ys) else all(v > 10 for v in ys))
    return sig


def simulate(ser, want, cost_buy, cost_sell):
    """want[i]：第 i 天收盤後是否想持有（None＝資料不足，視為不持有）。隔天收盤成交。"""
    eq, pos, curve, trades, entry = 1.0, False, [], [], None
    for i in range(len(ser)):
        if i > 0 and pos:
            eq *= ser[i][2] / ser[i - 1][2]
        # 執行前一天的訊號
        if i > 0:
            w = bool(want[i - 1])
            if w and not pos:
                eq *= 1 - cost_buy
                pos, entry = True, (ser[i][0], eq)
            elif not w and pos:
                eq *= 1 - cost_sell
                pos = False
                trades.append({"in": entry[0], "out": ser[i][0], "ret": round((eq / entry[1] - 1) * 100, 2)})
        curve.append(eq)
    if pos:   # 期末仍持有：以最後收盤價計算（不扣賣出成本），列為未平倉
        trades.append({"in": entry[0], "out": None, "ret": round((eq / entry[1] - 1) * 100, 2)})
    return curve, trades


def metrics(ser, curve, trades=None, hold_days=None):
    n = len(curve)
    if n < 2:
        return None
    total = curve[-1] / curve[0] - 1
    yrs = max((date.fromisoformat(ser[-1][0]) - date.fromisoformat(ser[0][0])).days / 365.25, 0.01)
    cagr = (curve[-1] / curve[0]) ** (1 / yrs) - 1 if curve[-1] > 0 else -1
    peak, mdd = curve[0], 0.0
    for v in curve:
        peak = max(peak, v)
        mdd = min(mdd, v / peak - 1)
    m = {"total": round(total * 100, 1), "cagr": round(cagr * 100, 1), "mdd": round(mdd * 100, 1)}
    if trades is not None:
        closed = [t for t in trades if t["out"]]
        m["trades"] = len(closed)
        m["win"] = round(sum(1 for t in closed if t["ret"] > 0) / len(closed) * 100, 0) if closed else None
        m["open"] = any(not t["out"] for t in trades)
    if hold_days is not None:
        m["exposure"] = round(hold_days / n * 100, 0)
    return m


def sample(ser, curves, step=10):
    idx = list(range(0, len(ser), step))
    if idx[-1] != len(ser) - 1:
        idx.append(len(ser) - 1)
    return {"d": [ser[i][0] for i in idx], **{k: [round(c[i], 3) for i in idx] for k, c in curves.items()}}


def run_one(ser, bench_ser, is_tw, is_etf, rev=None):
    start = (date.fromisoformat(ser[-1][0]) - timedelta(days=int(YEARS * 365.25))).isoformat()
    # 均線需要前 60 天暖身：用完整資料算均線，再從 start 開始交易
    closes = [s[1] for s in ser]
    ma20, ma60 = sma(closes, 20), sma(closes, 60)
    i0 = next((i for i, s in enumerate(ser) if s[0] >= start), 0)
    i0 = max(i0, 60)
    S = ser[i0:]
    if len(S) < 120:
        return None
    cb = FEE_TW if is_tw else FEE_US
    cs = (FEE_TW + (0.001 if is_etf else 0.003)) if is_tw else FEE_US
    want = {
        "ma_cross": [(ma20[i] is not None and ma60[i] is not None and ma20[i] > ma60[i]) for i in range(i0, len(ser))],
        "ma60_exit": [(ma60[i] is not None and closes[i] > ma60[i]) for i in range(i0, len(ser))],
    }
    if is_tw and not is_etf and rev:
        want["rev_mom"] = rev_signal([s[0] for s in S], rev)
    res, curves = {}, {}
    for k, w in want.items():
        if k == "rev_mom" and sum(1 for v in w if v is not None) < len(w) * 0.8:
            continue   # 營收資料不夠完整就不算
        c, t = simulate(S, w, cb, cs)
        hold = sum(1 for v in w[:-1] if v)
        res[k] = dict(metrics(S, c, t, hold), recent=t[-8:][::-1])
        curves[k] = c
    # 買進持有：第一天買、期末不賣
    bh = [s[2] / S[0][2] * (1 - cb) for s in S]
    res["bh"] = metrics(S, bh)
    curves["bh"] = bh
    if bench_ser:
        bm = {d: tr for d, _, tr in bench_ser}
        b0 = next((bm[s[0]] for s in S if s[0] in bm), None)
        if b0:
            last, bc = b0, []
            for s in S:
                last = bm.get(s[0], last)
                bc.append(last / b0)
            res["bench"] = metrics(S, bc)
            curves["bench"] = bc
    return {"start": S[0][0], "end": S[-1][0], "m": res, "curve": sample(S, curves)}


def build(items, fetch_chart, rev_hist_fn, log=print, src=None):
    """items: [{"mk","code","name","yahoo","is_etf"}]；fetch_chart(sym)->{"rows","divs"}；rev_hist_fn(code, market)->{"YYYY-MM": yoy}"""
    out = {"years": YEARS, "strats": STRATS, "items": {},
           "note": "訊號以當天收盤判斷、隔一個交易日收盤成交；含配息再投入；台股計手續費 0.1425%（不打折）與證交稅，美股每次買賣 0.1%。過去績效不代表未來。"}
    bench = {}
    for mk, sym, nm in (("tw", "0050.TW", "0050（含息）"), ("us", "VOO", "VOO 標普 500（含息）")):
        try:
            r = fetch_chart(sym)
            bench[mk] = tr_series(r["rows"], r.get("divs"))
            cut = (date.fromisoformat(bench[mk][-1][0]) - timedelta(days=int(YEARS * 365.25) + 10)).isoformat()
            out.setdefault("bench_daily", {})[mk] = [[d, round(tr, 4)] for d, _, tr in bench[mk] if d >= cut]
            out.setdefault("bench_name", {})[mk] = nm
        except Exception as e:
            log("回測大盤資料失敗", sym, e)
    ok = 0
    for it in items:
        try:
            r = fetch_chart(it["yahoo"])
            ser = tr_series(r["rows"], r.get("divs"))
            rev = None
            if it["mk"] == "tw" and not it["is_etf"]:
                try:
                    rev = rev_hist_fn(it["code"], it.get("market"))
                except Exception as e:
                    log("回測營收資料失敗", it["code"], e)
            one = run_one(ser, bench.get(it["mk"]), it["mk"] == "tw", it["is_etf"], rev)
            if one:
                one.update(name=it["name"], mk=it["mk"])
                out["items"][it["code"]] = one
                ok += 1
        except Exception as e:
            log("回測失敗", it["code"], e)
            if src:
                src("回測（Yahoo 5 年日線）", False, "%s：%s" % (it["code"], e))
    if src and ok:
        src("回測（Yahoo 5 年日線）", True)
    log("回測：%d 檔" % ok)
    return out
