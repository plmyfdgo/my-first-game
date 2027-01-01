# 上班也要打一場

Cloudflare Pages 完整版部署包（Pages＋後端，連線保留）。部署步驟見 [README-部署說明.md](README-部署說明.md)。

- `index.html`：遊戲入口（圖片/音效已內嵌）
- `_worker.js`：連線與排行榜後端（同網域 `/actions`）
- `migrations/`、`schema.sql`：D1 資料庫 schema
