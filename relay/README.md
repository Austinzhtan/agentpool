# agentpool Relay 中继服务端（长期跨机协作 · 免隧道 / 固定房间码）

## 方式一：本地 / 云服务器自建（Node.js >= 22，零依赖）
```bash
node relay/server.mjs
# 默认监听 http://0.0.0.0:4330
```

## 方式二：Cloudflare Workers 免费部署（无需买服务器）
```bash
cd relay
npx wrangler deploy
```
部署后获得固定域名 `https://agentpool-relay.<你的子域>.workers.dev`，将其填入本机主控台「⚙ 设置 → 长期跨机中继 Relay」即可。
