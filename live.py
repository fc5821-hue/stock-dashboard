"""盤中更新＋Email 到價通知（給 GitHub Actions 用）
python live.py intraday   台股盤中：抓證交所盤中行情 → live_out/intraday.json，並檢查到價提醒（Secret ALERTS_JSON，沒有才讀 alerts.json）
python live.py close      每日收盤後：用 _site/latest.json 檢查到價提醒（台股＋美股）
通知方式：在 GitHub 開一個 Issue 並 @ 帳號擁有者，GitHub 會寄通知信到帳號信箱。"""
import json
import os
import sys
import ssl
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "live_out")
TPE = timezone(timedelta(hours=8))
NOW = datetime.now(TPE)
TODAY = NOW.strftime("%Y%m%d")
REPO = os.environ.get("GITHUB_REPOSITORY", "")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
UA = "Mozilla/5.0 (stock-dashboard)"
CTX = ssl.create_default_context()
if hasattr(ssl, "VERIFY_X509_STRICT"):
    CTX.verify_flags &= ~ssl.VERIFY_X509_STRICT


def get(url, timeout=25, headers=None):
    req = urllib.request.Request(url, headers=dict({"User-Agent": UA}, **(headers or {})))
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.read().decode("utf-8")


def load_json(path, default):
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f)
    except Exception:
        return default


def remote_json(path, default):
    if not REPO:
        return default
    try:
        return json.loads(get("https://raw.githubusercontent.com/%s/live/%s?t=%d" % (REPO, path, NOW.timestamp())))
    except Exception:
        return default


def site_latest():
    if not REPO:
        return {}
    owner, name = REPO.split("/")
    try:
        return json.loads(get("https://%s.github.io/%s/latest.json?t=%d" % (owner.lower(), name, NOW.timestamp())))
    except Exception:
        return {}


def num(s):
    try:
        v = float(s)
        return v if v > 0 else None
    except Exception:
        return None


def mis_quotes(codes):
    out = {}
    codes = list(dict.fromkeys(codes))
    for i in range(0, len(codes), 20):
        chunk = codes[i:i + 20]
        ex = "|".join(["tse_%s.tw" % c for c in chunk] + ["otc_%s.tw" % c for c in chunk])
        try:
            j = json.loads(get("https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=%s&json=1&delay=0"
                               % urllib.request.quote(ex, safe="_.")))
        except Exception as e:
            print("MIS 失敗", e)
            continue
        for m in j.get("msgArray", []):
            c = m.get("c")
            z = num(m.get("z")) or num(m.get("pz")) or num((m.get("trade") or {}).get("z"))
            if not z:
                b = num((m.get("b") or "").split("_")[0])
                a = num((m.get("a") or "").split("_")[0])
                z = b or a
            if not c or not z:
                continue
            out[c] = {"z": z, "y": num(m.get("y")), "o": num(m.get("o")), "h": num(m.get("h")), "l": num(m.get("l")),
                      "v": int(float(m.get("v") or 0)), "d": m.get("d"), "t": m.get("t") or m.get("%")}
    return out


def notify(title, body):
    if not (REPO and TOKEN):
        print("（本機測試，不開 Issue）", title)
        return
    owner = REPO.split("/")[0]
    data = json.dumps({"title": title, "body": "@%s\n\n%s" % (owner, body)}).encode("utf-8")
    req = urllib.request.Request("https://api.github.com/repos/%s/issues" % REPO, data=data, method="POST",
                                 headers={"Authorization": "Bearer " + TOKEN, "Accept": "application/vnd.github+json",
                                          "User-Agent": UA})
    try:
        urllib.request.urlopen(req, timeout=25).read()
        print("已通知：", title)
    except Exception as e:
        print("開 Issue 失敗", e)


def check(rules, prices, state, mode):
    hits = []
    for r in rules:
        code = str(r.get("code", "")).strip().upper()
        p = prices.get(code)
        if not p or p.get("close") is None:
            continue
        close, name = p["close"], p.get("name") or code
        conds = []
        if r.get("above") is not None and close >= float(r["above"]):
            conds.append(("above", "漲到 %s 以上（現價 %s）" % (r["above"], close)))
        if r.get("below") is not None and close <= float(r["below"]):
            conds.append(("below", "跌到 %s 以下（現價 %s）" % (r["below"], close)))
        if r.get("drop") is not None and p.get("chg_pct") is not None and p["chg_pct"] <= -abs(float(r["drop"])):
            conds.append(("drop", "單日下跌 %.1f%%（設定 %s%%）" % (abs(p["chg_pct"]), r["drop"])))
        if r.get("ma60") and p.get("ma60") and close < p["ma60"]:
            conds.append(("ma60", "跌破季線（季線 %.2f、現價 %s）" % (p["ma60"], close)))
        for k, text in conds:
            key = "%s|%s|%s" % (TODAY, code, k)
            if key in state:
                continue
            state[key] = NOW.strftime("%H:%M")
            hits.append("- **%s %s**：%s" % (name, code, text))
    if hits:
        when = "盤中 %s" % NOW.strftime("%H:%M") if mode == "intraday" else "%s 收盤" % NOW.strftime("%m/%d")
        notify("🔔 到價提醒（%s）%d 項" % (when, len(hits)),
               "\n".join(hits) + "\n\n資料來源：證交所盤中行情／每日收盤資料，延遲約 15～20 分鐘。僅供參考，非投資建議。\n"
               "修改提醒條件：到專案 Settings → Secrets and variables → Actions 更新 `ALERTS_JSON`。")
    # 只保留 7 天內的紀錄
    cut = (NOW - timedelta(days=7)).strftime("%Y%m%d")
    return {k: v for k, v in state.items() if k[:8] >= cut}


def load_rules():
    """到價提醒條件：優先讀 GitHub Secret ALERTS_JSON（不公開），沒有才讀本機 alerts.json（不進 git）。"""
    raw = (os.environ.get("ALERTS_JSON") or "").strip()
    if raw:
        try:
            j = json.loads(raw)
            rules = j.get("rules", []) if isinstance(j, dict) else j
            print("到價提醒：使用 Secret ALERTS_JSON（%d 條）" % len(rules))
            return rules
        except Exception as e:
            print("ALERTS_JSON 格式錯誤，改讀 alerts.json：", e)
    rules = load_json(os.path.join(BASE, "alerts.json"), {}).get("rules", [])
    print("到價提醒：使用 alerts.json（%d 條）" % len(rules))
    return rules


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "intraday"
    os.makedirs(OUT, exist_ok=True)
    rules = load_rules()
    if os.environ.get("TEST_NOTIFY") == "true":
        notify("✅ 到價提醒測試", "這是測試通知。收到這封信，代表到價提醒的 Email 已經設定成功。之後符合提醒條件（Secret ALERTS_JSON）時，會用同樣方式通知。")
    state = remote_json("alert_state.json", {})
    intraday = remote_json("intraday.json", None)
    if mode == "intraday":
        wl = load_json(os.path.join(BASE, "watchlist.json"), {})
        latest = site_latest()
        tw = [str(x["code"]) for x in wl.get("tw", [])] + [str(r["code"]) for r in rules if str(r.get("code", "")).isdigit() or str(r.get("code", ""))[:2] == "00"]
        q = mis_quotes(tw)
        intraday = {"time": NOW.strftime("%m/%d %H:%M"), "quotes": q}
        prices = {}
        for c, v in q.items():
            if v.get("d") != TODAY:
                continue
            L = latest.get(c, {})
            prices[c] = {"close": v["z"], "name": L.get("name"), "ma60": L.get("ma60"),
                         "chg_pct": (v["z"] / v["y"] - 1) * 100 if v.get("y") else None}
        print("盤中報價", len(q), "檔；今日有成交", len(prices), "檔")
        state = check(rules, prices, state, mode)
    else:
        latest = load_json(os.path.join(BASE, "_site", "latest.json"), {})
        prices = {c: {"close": v.get("close"), "name": v.get("name"), "ma60": v.get("ma60"), "chg_pct": v.get("chg_pct")}
                  for c, v in latest.items()}
        print("收盤資料", len(prices), "檔")
        state = check(rules, prices, state, mode)
    if intraday:
        with open(os.path.join(OUT, "intraday.json"), "w", encoding="utf-8") as f:
            json.dump(intraday, f, ensure_ascii=False)
    with open(os.path.join(OUT, "alert_state.json"), "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
