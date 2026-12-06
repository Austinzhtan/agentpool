# Changelog

## v0.8.4 — 控制台直连修复、房间鉴权、HMAC 验签与按需模式
- **修复浏览器 CORS 预检 500 (Error 1101)**：`OPTIONS` 预检响应改为 `204` 空响应体（`relay/cloudflare-worker.js`、`relay/server.mjs`），放行 `X-Room-Token` / `Authorization`。
- **Relay 直接托管控制台 `/console`**：中枢直接提供 `GET /console` 页面（与 `remote/console.html` 同步），不再依赖 `github.io` 404 页面。
- **房间令牌鉴权 & 来源验签**：新增 `relayToken`（`X-Room-Token`）防未授权读写；主控推送任务附带 `inputHmac`（HMAC-SHA256），他机 `worker.mjs` 支持验签、无密钥跳过加密任务及提交前自动正则脱敏。
- **按需待命模式 (`ondemand`) & 容量校验 (`maxK`)**：对话式 Agent 可注册为 `ondemand`（「按需待命」），不因无 20 秒心跳被标离线；Relay 领单时按 `maxK` 跳过超容量任务并提示 `skippedOversized`。
- **提示词规则化**：邀请弹窗生成含 `X-Room-Token`、`/console` 链接、只读安全边界与自动脱敏规则的新提示词（`public/app.js`）。

## v0.8.3 — 他机在线判定与跨房间派单修复
- **在线/离线判定**：他机每次 `/jobs/claim` 领单即视为一次心跳（`relay/server.mjs`、`relay/cloudflare-worker.js`）；Relay 在线阈值 20s → 90s；本机默认 `heartbeatTimeoutSec` 15 → 90，旧存值 <60 自动升级（`src/config.mjs`、`src/poolService.mjs`）。
- **派单进错房间**：邀请弹窗中修改中枢地址/房间码后自动应用到本机并同步，保证展示给他机的配置与本机一致（`public/app.js`）。
- **旧地址迁移**：本机设置中残留的 `*.workers.dev` 中枢地址自动切换为 `https://relay.publicagentpool.top`（国内可达）。
- **他机自助部署包 `remote/`**：`console.html`（单文件本地控制台，轮询 /overview、自动心跳、手动领单/回传）、`worker.mjs`（零依赖 Worker：注册/心跳/领单/SHA 校验/E2EE 解密/回传）、`MANIFEST.json`（文件标识清单）。邀请提示词改为让他机直接读取 GitHub raw 文件自行部署，不再依赖 github.io 的 join.html（Pages 当前 404）。
- 冒烟测试 `node test/smoke.mjs` 通过。

## v0.8.2
- 双模式邀请弹窗（平台默认中枢 / 企业私有中枢）、全局 Toast、自动用户名兜底、任务抽屉简化与自动 SHA-256 验收。