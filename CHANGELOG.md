# Changelog

## v0.8.3 — 他机在线判定与跨房间派单修复
- **在线/离线判定**：他机每次 `/jobs/claim` 领单即视为一次心跳（`relay/server.mjs`、`relay/cloudflare-worker.js`）；Relay 在线阈值 20s → 90s；本机默认 `heartbeatTimeoutSec` 15 → 90，旧存值 <60 自动升级（`src/config.mjs`、`src/poolService.mjs`）。
- **派单进错房间**：邀请弹窗中修改中枢地址/房间码后自动应用到本机并同步，保证展示给他机的配置与本机一致（`public/app.js`）。
- **旧地址迁移**：本机设置中残留的 `*.workers.dev` 中枢地址自动切换为 `https://relay.publicagentpool.top`（国内可达）。
- 冒烟测试 `node test/smoke.mjs` 通过。

## v0.8.2
- 双模式邀请弹窗（平台默认中枢 / 企业私有中枢）、全局 Toast、自动用户名兜底、任务抽屉简化与自动 SHA-256 验收。