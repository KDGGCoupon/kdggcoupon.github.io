# 肯德基優惠碼整理站（GitHub Pages 版）

每天自動掃描肯德基官網系統，把所有有效優惠代碼整理成一個好查的網站：
搜尋餐點/代碼、品項多選、排除品項、價格/時段/通路篩選、排序、過濾重複，
一鍵複製代碼前往官網點餐。免費架在 GitHub Pages，Google 搜得到。

## 上線步驟（照著做，約 10 分鐘）

### 1. 註冊 GitHub 帳號
1. 打開 https://github.com ，點右上角 **Sign up**
2. 輸入你的 Email、設定密碼、取一個使用者名稱（這會變成網址的一部分，例如 `huangyd`）
3. 照畫面完成驗證、到信箱點確認連結

### 2. 建立倉庫（repo）
1. 登入後點右上角 **＋** → **New repository**
2. Repository name 填 `kfc-coupon`（網址會變成 `你的帳號.github.io/kfc-coupon`）
3. 選 **Public**（公開，Pages 免費版需要）
4. 不要勾選任何初始化選項，按 **Create repository**

### 3. 上傳檔案
1. 在新建好的 repo 頁面，點 **uploading an existing file** 連結
   （或 **Add file → Upload files**）
2. 把這個資料夾裡的**所有檔案和資料夾**拖進去：
   `index.html`、`assets/`、`data/`、`scripts/`、`.github/`、`README.md`、
   `robots.txt`、`sitemap.xml`、`.nojekyll`
   - 注意：`.github` 和 `.nojekyll` 是隱藏檔，拖曳時要確認有一起選到；
     如果拖不進去，改用「Add file → Create new file」，檔名輸入
     `.github/workflows/update.yml`，把內容貼上存檔
3. 按下方 **Commit changes**

### 4. 開啟 GitHub Pages
1. 進 repo 上方的 **Settings** → 左側 **Pages**
2. Source 選 **Deploy from a branch**
3. Branch 選 **main**、資料夾選 **/ (root)**，按 **Save**
4. 等 1～2 分鐘，頁面上方會出現你的網址：
   `https://你的帳號.github.io/kfc-coupon/`

### 5. 設定每日自動更新權限
1. 進 **Settings** → 左側 **Actions** → **General**
2. 拉到最下方 **Workflow permissions**，選 **Read and write permissions**，按 **Save**
3. 進上方 **Actions** 頁籤，左側點「每日更新優惠券資料」，
   按 **Run workflow** 手動跑一次確認成功（約 5 分鐘）
4. 之後每天台灣時間凌晨 00:00 會自動掃描更新，不用你管

### 6. 讓 Google 找得到（可選，建議）
1. 上線後把 `sitemap.xml` 和 `robots.txt` 裡的 `YOUR-USERNAME` 換成你的 GitHub 帳號
   （在 GitHub 網頁上點檔案 → 鉛筆圖示編輯 → Commit）
2. 到 Google Search Console（https://search.google.com/search-console）
   新增你的網址並提交 sitemap，幾天後搜「肯德基優惠碼」就有機會找到

## 之後想綁自己的網域
買好網域後，進 Settings → Pages → Custom domain 填入網域，
再到網域商那邊設定 DNS 指向 GitHub Pages 即可，網站不用搬家。

## 檔案說明
- `index.html` + `assets/`：網站本體（純靜態，無框架，載入快）
- `data/coupons.json`：優惠券資料，由爬蟲產生
- `scripts/fetch_coupons.py`：爬蟲（Python 3，無第三方套件）
- `.github/workflows/update.yml`：每天 00:00（台灣時間）自動更新

## 注意事項
- 本站為非官方整理站，資料來自肯德基官網系統，實際以門市接受為準
- 頂部橫幅是站長的 ShopBack 與 PK 雙饗卡推薦連結（已標明）
