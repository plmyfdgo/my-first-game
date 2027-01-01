# 上班也要打一場 — Cloudflare 部署說明（Workers Builds 優先）

## 部署步驟（GitHub → Cloudflare Workers Builds）

repo 已改成 Worker＋Static Assets，Workers Builds 表單照下面填：

- **Build command：留空**
- **Deploy command：`npx wrangler deploy`**（必填，填這行）
- **Preview command：`npx wrangler preview`**（保持預設即可）
- Root directory：留空（`/`）

部署後開 `https://my-first-game.<你的subdomain>.workers.dev/actions`，確認 `dbBound:true`；再建表：本機 `npx wrangler d1 migrations apply shangban-db --remote`，或 Dashboard D1 → shangban-db → Console 貼 `schema.sql` 全文執行。之後開首頁雙人建房驗證連線。

---

這包是完整版：前端（小寫 `index.html`＋`assets/`）＋後端（`_worker.js`，Pages advanced mode）＋資料庫（Cloudflare D1）。雙人連線對戰、辦公室 RPG 三人連線、三方領地戰連線、排行榜戰績全部保留，行為與原 Muse 空間一致。3D 是 three.js 程式即時建模，沒有 `.glb` 模型檔；圖片（羊咩咩立繪、場地圖）與音效（快遞歌 mp3）都在 `assets/`，全部相對路徑（`./assets/...`），前端 API 打同網域 `./actions`，沒有本機路徑或 Muse 暫存網址。

## 包內容

| 檔案 | 用途 |
|---|---|
| `index.html` | 遊戲主入口（小寫，勿改名） |
| `assets/` | JS、CSS、立繪／場地圖 jpg、快遞歌 mp3 |
| `_worker.js` | 後端：12 個連線／排行榜 actions（POST `/actions`） |
| `_routes.json` | 只讓 `/actions` 進 Worker，靜態檔直接由 Pages 送 |
| `wrangler.toml` | Pages＋D1 綁定設定（不要填假的 database_id 佔位符，會讓部署失敗） |
| `migrations/0001_init.sql`、`schema.sql` | D1 資料表（同一份 schema） |
| `package.json` | wrangler 指令捷徑 |
| `icon.webp` | 遊戲圖示 |
| `source/` | 原始碼參考（client／server），不參與部署，改版時對照用 |

後端 12 個 actions：`createOnlineRoom`、`joinOnlineRoom`、`getOnlineRoom`、`startOnlineRoom`、`leaveOnlineRoom`、`backToOnlineLobby`、`updateOnlineSelf`、`updateOnlineAi`、`updateOnlineInput`、`updateOnlineSnapshot`、`recordResult`、`getStats`。

## 部署步驟（GitHub → Cloudflare Pages Git 部署）

Cloudflare 後台 Workers & Pages → Create → Pages → Connect to Git，選這個 repo，production branch `main`，設定照下面填：

- **Build command：留空**（不要填 `npm run build` 以外的東西；本專案沒有建置步驟，靜態檔直接部署）
- **Deploy command：留空**（Pages Git 部署會自己部署；不要填 `wrangler deploy`，那是 Worker 用的，會失敗）
- **Build output directory：`/`**（repo 根目錄，`index.html` 在最上層）
- Root directory：留空（`/`）

D1 綁定：`wrangler.toml` 已宣告 binding `DB` → database_name `shangban-db`，且不寫 database_id，新版 wrangler 部署時會自動建立/綁定。因為 wrangler.toml 是 Pages 設定的 source of truth，Dashboard 的 Bindings 頁會顯示唯讀，這是正常的，不要在 Dashboard 另外加。部署後：

1. 開 `https://<專案名>.pages.dev/actions`，確認 `dbBound:true`。若 `dbBound:false`：到 Dashboard 建 D1 資料庫 `shangban-db`，把它的真實 database_id（UUID）加回 wrangler.toml 的 `[[d1_databases]]` 區塊再 push，不要填假佔位符。
2. 建表（migration）：本機跑 `npx wrangler d1 migrations apply shangban-db --remote`，或在 Dashboard D1 → shangban-db → Console 貼上 `schema.sql` 全文執行。
3. 再開 `/actions` 與首頁驗證，雙人建房加入測試連線。

## 部署步驟（替代：Wrangler CLI）

前置：Cloudflare 帳號、Node.js 18 以上。解壓縮後在資料夾內執行：

```bash
npm install            # 安裝 wrangler
npx wrangler login     # 登入 Cloudflare
```

### 1. 建立 D1 資料庫

```bash
npx wrangler d1 create shangban-db
```

輸出會給一組 `database_id`。`wrangler.toml` 預設不寫 database_id（新版 wrangler 會依 database_name 自動綁定）；只有部署後 `/actions` 顯示 `dbBound:false` 時，才把真實 id 加進 `[[d1_databases]]` 區塊。千萬不要填假佔位符，wrangler 驗證會失敗。binding 名稱 `DB` 不要改，後端靠它找資料庫。

### 2. 建立資料表

```bash
npx wrangler d1 migrations apply shangban-db --remote
```

### 3. 部署到 Pages

```bash
npx wrangler pages deploy .
```

第一次會問專案名稱（預設 `shangban-da-yi-chang`，可自取；之後網址是 `https://<專案名>.pages.dev`）。部署完成後 D1 綁定會依 `wrangler.toml` 一併設定。

### 4. 驗證連線

1. 開 `https://<專案名>.pages.dev/actions`，應回 `{"ok":true,"service":"shangban-actions","dbBound":true}`。`dbBound:false` 表示 D1 綁定沒設好，回步驟 1–3 檢查。
2. 開首頁玩單人對 NPC，確認畫面、3D 競技場、音效正常。
3. 雙人連線：自己建房拿 6 碼房號，另一台裝置開同網址輸入房號加入，滿 2 人開打。
4. RPG／領地戰連線同樣建房／輸入房號（領地戰注意陣營槽位不要撞）。
5. 打完一場回首頁看排行榜戰績有沒有新增。

## 替代部署（Cloudflare 後台拖放上傳）

不想用 CLI 也可以，但 D1 綁定要在後台手動設：

1. 後台 Workers & Pages → Create → Pages → Upload assets，上傳整個解壓縮資料夾（或 zip）。`index.html` 必須在最上層，不要多包一層資料夾。
2. 後台 D1 → Create database，名稱 `shangban-db`，進 Console 把 `schema.sql` 全文貼上執行建表。
3. 回 Pages 專案 → Settings → Functions → D1 database bindings，新增 binding：Variable name 填 `DB`，選 `shangban-db`，Production 與 Preview 都要設。
4. 重新部署一次（Deployments → 上傳同一包），綁定才會生效。
5. 照上面步驟 4 驗證。

注意：後台拖放不會讀 `wrangler.toml`，所以綁定一定要手動設；之後每次改版重新上傳整包即可，D1 資料（排行榜）會保留。

## 本機測試

```bash
npx wrangler d1 migrations apply shangban-db --local
npx wrangler pages dev .
```

開它給的本機網址即可測連線（兩台裝置測要同網段或用 `--ip 0.0.0.0`）。

## 注意事項

- **免費額度**：連線是輪詢同步（對戰中約每 0.18 秒讀一次房間、房主約每 0.2 秒寫一次快照），會吃 Workers 請求數與 D1 讀寫額度。朋友小規模玩免費方案通常夠；人多或長時間開房前，先看 Cloudflare 官方免費額度，超過會當日暫停後端（單人模式不受影響）。
- **資料不互通**：這包的 D1 是全新資料庫，排行榜從零開始，與原 Muse 空間的戰績、房間互不相通；原空間不受影響。
- **房間清理**：房間 3 小時沒活動會在下次建房時自動清掉，與原版一致。
- **改版**：前端 bundle 已打包完成；要改遊戲內容需回 Muse 空間改完重新打包，不要直接改 `assets/` 裡的壓縮 JS。`source/` 是對照用的原始碼。
- **自訂網域**：Pages 專案 Settings → Custom domains 綁自己的網域即可，API 是相對路徑不用改設定，也不需要 Firebase 授權網域之類的設定。
