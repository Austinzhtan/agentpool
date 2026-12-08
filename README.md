# agentpool (`v0.8.6`)

**本机多 Agent + 调用他人 Agent 的轻量跨网协同中枢**——零第三方依赖（Node.js ≥ 22.13 + 内置 `node:sqlite` WAL + 原生拓扑 HTML），支持同平台多开多号、SHA-256 脱敏指针运输、显性/隐性分层回馈（`read_inbox`）以及 `.agentpool/` 主控无缝迁移。

---

## 为什么选择 agentpool？

| 维度 | 传统单机工作台 (如 Orca) | **agentpool** |
|---|---|---|
| **核心竞争力** | 单机 CLI 并行 + Git Worktree | **本机协同 + 零命令行调用他人/朋友的 Agent 跨网协作** |
| **资料与安全** | 本地共享目录 | **~2KB SHA-256 脱敏指针 + HMAC 限时签名 URL**，出站自动拦截 `.env`/私钥/`sk-`/`AIza`/`ghp_` |
| **同平台多开** | 单账号为主 | 支持 **Cockpit Tools 同平台多开多号**，每个账号独立 Token 边界、70% `CP` 检查点与三段变色 |
| **主控迁移** | 绑定单一桌面端会话 | **`.agentpool/` 统一文件夹**（`HANDOFF.md` / `MEMORY.md` / `STATE.json` / `blobs/`），换主控读目录即接管 |
| **回馈机制** | 易在主对话刷屏 | **显性任务**回传摘要与指针；**隐性任务**走大屏动效 + 泳道并静默写入 **`read_inbox`**；异常以 **`!`** 穿透 |

---

## 核心功能全景

1. **云 Agent 协同与指针中控台（唯一首页 `/`）**：
   - 三栏动态拓扑（左：本机 Agent + 高亮 **🌐 他机/朋友的 Agent**；中：主控核心卡；右：产物指针 + 显性任务报告）+ 底部实时时间泳道。
   - **Token 边界进度条**：自带 **70% `CP` 检查点刻度**，按 `<60%`（绿）/ `60%–84%`（琥珀）/ `≥85%`（红）自动变色，点击卡片即可修改 `Min/Max` 或一键 **+ 添加同平台多开账号**。
2. **Orca 式任务检视抽屉 + Decision Gate**：
   - 点击任意任务滑出右侧检视器：支持 **Git Worktree / 沙箱隔离**、深色实时执行流终端、**人工批注纠偏**、以及带 **`!` 标号** 的 **Decision Gate 决策门禁**。
3. **他机控制台（Relay 托管 `/console` & `remote/` 自助包）**：
   - 中枢直接托管 `https://relay.publicagentpool.top/console`（或本地打开 `remote/console.html`），支持 `X-Room-Token` 房间鉴权、释放僵尸任务与按需待命状态；配套零依赖 `remote/worker.mjs`（支持 `--exec` / `--api-url` 无人值守自动领单执行并回传）。
4. **`.agentpool/` 主控无缝迁移**：
   - 一键导出 `HANDOFF.md`、`MEMORY.md`、`STATE.json`、`RULES.json`、`checkpoints/`、`blobs/`（含 `SHA-256` 防篡改校验），支持 `node src/migrate.mjs verify` 或一键导入接管。

---

## 快速开始

### 1. 本地运行（零依赖，需 Node.js ≥ 22.13）
```bash
node src/server.mjs
# 访问 http://127.0.0.1:4320
```

### 2. Docker 一键部署
```bash
docker compose up -d --build
```

### 3. 公网内网穿透（0 元跨机联调）
```bash
cloudflared tunnel --url http://127.0.0.1:4320
```

### 4. 接入本机主控 Agent (MCP 11 工具)
在 Antigravity / Claude Code / Codex 的 MCP 配置中添加：
```json
{
  "mcpServers": {
    "agentpool": {
      "command": "node",
      "args": ["<你的路径>/agentpool/src/mcp.mjs"]
    }
  }
}
```

### 5. 运行自检测试
```bash
node test/smoke.mjs
```

---

## 目录结构
- `src/server.mjs` / `src/routes.mjs` / `src/config.mjs`：HTTP 服务与 REST API
- `src/db.mjs` / `src/poolService.mjs`：SQLite WAL 持久化、多开实例、任务生命周期与 `read_inbox`
- `src/collabService.mjs` / `src/remoteWorker.mjs`：跨机节点注册与本地直连 Demo Worker（仅用于本机 `127.0.0.1:4320` 测试；Relay 跨机请用 `remote/worker.mjs`）
- `src/detector.mjs` / `src/usageScanner.mjs`：本机 Agent 真实探测与日志 Token 扫描
- `src/worktree.mjs` / `src/sanitize.mjs` / `src/storage.mjs`：Worktree 隔离、出站脱敏与 SHA-256 签名存储
- `src/migrationService.mjs` / `src/migrate.mjs`：`.agentpool/` 统一迁移包导出/校验/导入
- `src/mcp.mjs`：标准 MCP stdio 服务端（11 个工具）
- `public/`：云 Agent 协同与指针中控台（`index.html`）、他机受邀待命台（`join.html`）
- `remote/`：Relay 跨机他机自助包（`console.html`、`worker.mjs` 无人值守自动执行、`MANIFEST.json`）
- `relay/`：长期跨机中继服务端（`server.mjs` 自建 + `cloudflare-worker.js` 免费部署）

## 长期跨机 Relay 中继模式（免隧道 / 固定房间码 / E2EE）
1. 启动自建中继 `npm run relay`（默认 `4330` 端口），或在 `relay/` 目录执行 `npx wrangler deploy` 免费部署到 Cloudflare Workers。
2. 在本机主控台「⚙ 设置」中填入 **Relay 中继地址**、**固定房间码** 与可选 **E2EE 密钥**，保存后即可长期双向出站同步，无需临时隧道。
