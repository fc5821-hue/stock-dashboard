# 台股・美股觀察儀表板

個人自選股的日線分析網頁：K 線、三大法人、月營收、殖利率、財報健診、跟大盤比較、持股損益（含手續費、證交稅）。

- 網頁：https://chimeivera.github.io/stock-dashboard/
- 每天由 GitHub 自動抓資料、自動更新，**不需要開著任何電腦**。
- 持股只存在每個人自己的瀏覽器，不會上傳。
- 資料僅供參考，不構成投資建議。

---

## 想要一個「自己的」儀表板？（約 10 分鐘，免費）

只是想看的話，直接打開上面的網址就好，不用設定。
想追蹤**自己的股票清單**，照下面做：

### 1. 申請 GitHub 帳號
到 https://github.com/signup 免費註冊。

### 2. 複製這個專案
1. 登入後打開 https://github.com/Chimeivera/stock-dashboard
2. 點右上角綠色 **Use this template** → **Create a new repository**
3. Repository name 填 `stock-dashboard`，選 **Public**，按 **Create repository**

### 3. 開啟網頁功能
1. 在你的新專案點上方 **Settings**
2. 左邊選 **Pages**
3. **Source** 選 **GitHub Actions**

### 4. 第一次產生網頁
1. 點上方 **Actions**，如果看到提示，按綠色按鈕啟用
2. 左邊點 **自動更新儀表板** → 右邊 **Run workflow** → **Run workflow**
3. 等 3～5 分鐘，出現綠色勾勾就完成
4. 你的網址是：`https://你的帳號.github.io/stock-dashboard/`

之後每天會自動更新：台股約 15:40、美股約 06:40（台灣時間，GitHub 偶爾會晚幾十分鐘）。

### 5. 改成自己的股票
1. 在專案裡點 `watchlist.json` → 右上角鉛筆圖示（Edit）
2. 照格式增加或刪除股票：

```json
{
  "tw": [
    { "code": "2330", "name": "台積電" },
    { "code": "00878", "name": "國泰永續高股息" }
  ],
  "us": [
    { "symbol": "VOO", "name": "標普500 ETF" }
  ]
}
```

3. 按 **Commit changes**，幾分鐘後網頁會自動更新

注意：每一項之間要有逗號，最後一項後面不要逗號；文字用英文雙引號 `"`。

### 6.（選用）改聯絡信箱
`update.py` 裡的 `CONTACT = "..."` 改成你的信箱，或刪掉引號內的文字就不顯示。

### 7.（選用）Email 到價提醒
提醒條件放在 **GitHub Secret**，別人看不到（不要放在公開的檔案裡）：
1. 專案 **Settings** → **Secrets and variables** → **Actions** → **New repository secret**
2. Name 填 `ALERTS_JSON`，Secret 貼上提醒條件，格式參考 `alerts.example.json`：

```json
{"rules": [{"code": "2330", "below": 1900, "drop": 5}, {"code": "0050", "below": 80, "ma60": true}]}
```

`above` 漲到以上、`below` 跌到以下、`drop` 單日跌超過幾 %、`ma60` 跌破季線。也可以在網頁個股頁設定好提醒後，按「想收 Email 通知？」→「複製」，直接貼進 Secret。
台股盤中每 15 分鐘、每天收盤後自動檢查，符合條件會寄信到 GitHub 帳號信箱。Secret 存好後無法再打開查看，要修改就整段重新貼上。本機測試可以把 `alerts.example.json` 複製成 `alerts.json`（不會上傳）。
---

## 常見問題

- **「財報健診」分頁沒有我新加的股票？** 財報健診的文字分析寫在 `analysis.json`，目前只有原本 12 檔；新股票其他分頁都會正常顯示。
- **更新失敗會通知嗎？** 會。workflow 失敗時會自動開一張 Issue（標題含日期和失敗的步驟，GitHub 會寄信通知），同一個問題只開一張；下一次成功後會自動關閉。
- **資料怪怪的？** 每次更新都會做資料健檢，異常時沿用上次正常的資料，並在「資料來源狀態」頁顯示警告。
- **某天沒更新？** 到 **Actions** 看最近一次是否失敗（紅色叉叉），點進去可看原因；按 **Run workflow** 可以手動再跑一次。證交所偶爾會限流，通常下一次就會恢復。
- **GitHub 停止自動更新？** 專案 60 天沒有任何變動，GitHub 會暫停排程，到 Actions 按一下啟用即可。

## 資料來源

臺灣證券交易所、證券櫃檯買賣中心、公開資訊觀測站（股價、三大法人、月營收、本益比、殖利率）；FinMind（台股季報）；Yahoo Finance（美股、大盤指數、匯率、ETF 配息）。

## 授權

圖表使用 TradingView Lightweight Charts（Apache 2.0）。
