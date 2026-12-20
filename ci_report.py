"""GitHub Actions 失敗回報：失敗時開 issue（同一個 workflow 只開一張，之後在同一張補充），成功時自動關閉。

用法（在 workflow 裡）：
  python ci_report.py failed-step   讀 STEPS_JSON（toJSON(steps)），輸出第一個失敗的步驟名稱到 GITHUB_OUTPUT 的 failed
  python ci_report.py report        讀 WF_NAME、WF_STATUS（success/failure）、FAILED_STEP，開／關 issue
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

TW = timezone(timedelta(hours=8))
REPO = os.environ.get("GITHUB_REPOSITORY", "")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
RUN_URL = "%s/%s/actions/runs/%s" % (os.environ.get("GITHUB_SERVER_URL", "https://github.com"), REPO, os.environ.get("GITHUB_RUN_ID", ""))
STEP_NAMES = {   # 步驟 id → 中文名稱
    "fetch": "抓資料並產生網頁", "alerts": "檢查到價提醒", "livebranch": "上傳盤中資料", "upload": "上傳網頁",
    "live": "抓盤中行情並檢查提醒", "deploy": "部署網頁", "checkout": "下載程式", "python": "安裝 Python", "cache": "讀取快取",
}


def api(method, path, body=None):
    req = urllib.request.Request("https://api.github.com/repos/%s%s" % (REPO, path), method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + TOKEN, "Accept": "application/vnd.github+json",
                                          "User-Agent": "stock-dashboard-ci"})
    with urllib.request.urlopen(req, timeout=30) as r:
        t = r.read()
        return json.loads(t) if t else None


def failed_step():
    try:
        steps = json.loads(os.environ.get("STEPS_JSON") or "{}")
    except Exception:
        steps = {}
    bad = [k for k, v in steps.items() if (v or {}).get("outcome") == "failure" and (v or {}).get("conclusion") == "failure"]
    name = STEP_NAMES.get(bad[0], bad[0]) if bad else ""
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write("failed=%s\n" % name)
    print("failed step:", name or "(none)")


def report():
    wf = os.environ.get("WF_NAME", "workflow")
    status = os.environ.get("WF_STATUS", "")
    step = os.environ.get("FAILED_STEP") or "未知步驟"
    label = "自動回報"
    marker = "<!-- ci-report:%s -->" % wf
    today = datetime.now(TW).strftime("%Y-%m-%d")
    now = datetime.now(TW).strftime("%Y-%m-%d %H:%M")
    issues = api("GET", "/issues?state=open&per_page=100") or []   # 不用 label 篩選：剛建立的 label 索引會延遲
    mine = [i for i in issues if marker in (i.get("body") or "")]
    if status == "success":
        for i in mine:
            api("POST", "/issues/%d/comments" % i["number"], {"body": "✅ %s 已恢復正常（%s）。自動關閉。\n\n%s" % (wf, now, RUN_URL)})
            api("PATCH", "/issues/%d" % i["number"], {"state": "closed"})
            print("closed #%d" % i["number"])
        return
    if status != "failure":   # 被新一輪取消（cancelled）不算失敗
        return
    text = "**%s** 在「%s」這一步失敗（%s 台灣時間）。\n\n執行紀錄：%s\n\n通常是資料來源暫時連不上，下一次排程會自動再試；恢復後這張單會自動關閉。若連續失敗，請點上方連結看錯誤訊息。" % (wf, step, now, RUN_URL)
    if mine:
        i = mine[0]
        # 同一天、同一步驟只補充一次，避免每 15 分鐘寄一次信
        last = api("GET", "/issues/%d/comments?per_page=100" % i["number"]) or []
        bodies = [i.get("body") or ""] + [c.get("body") or "" for c in last]
        if any(today in b and ("「%s」" % step) in b for b in bodies):
            print("already reported today for", step)
            return
        api("POST", "/issues/%d/comments" % i["number"], {"body": text})
        print("commented #%d" % i["number"])
        return
    try:
        api("POST", "/labels", {"name": label, "color": "d73a4a", "description": "workflow 失敗自動回報"})
    except Exception:
        pass
    i = api("POST", "/issues", {"title": "⚠️ %s 失敗：%s（%s）" % (wf, step, today), "body": text + "\n\n" + marker, "labels": [label]})
    print("opened #%d" % i["number"])


if __name__ == "__main__":
    {"failed-step": failed_step, "report": report}[sys.argv[1]]()
