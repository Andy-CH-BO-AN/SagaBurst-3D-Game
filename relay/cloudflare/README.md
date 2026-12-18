# SagaBurst Online Co-op Relay (Cloudflare Workers + Durable Objects)

讓部署在 **GitHub Pages (`https://...`)** 或本機瀏覽器的 SagaBurst 可以透過 **`wss://` ＋ 房間碼** 跨網際網路雙人連線（1 Host + 1 Guest），完全相容既有 `CoopProtocol`（JSON 控制訊框 ＋ 20 Hz Binary 快照）。

採用 **Durable Objects SQLite + WebSocket Hibernation API**，可在 **Cloudflare Workers 免費方案** 執行。

## 快速部署（3 步驟）

```bash
cd relay/cloudflare
npm install
npx wrangler login
npm run deploy
```

部署成功後會拿到一個網址，例如：
`https://sagaburst-coop-relay.<你的帳號>.workers.dev`

驗證健康檢查：開啟 `https://sagaburst-coop-relay.<你的帳號>.workers.dev/health`，看到 `{"ok":true,"service":"sagaburst-coop-relay","protocol":"v1"}` 即代表就緒。

## 綁定到 GitHub Pages（免每次手動貼網址）

1. 到你的 GitHub Repo → **Settings → Secrets and variables → Actions → Variables**
2. 新增 Repository Variable：
   - Name: `VITE_COOP_RELAY_URL`
   - Value: `wss://sagaburst-coop-relay.<你的帳號>.workers.dev`
3. 到 **Actions → Deploy Pages Preview（或推到 `main`）** 執行部署，即可直接開啟 GitHub Pages 並使用線上房間碼連線。
