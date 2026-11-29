# agentpool · 云 Agent 协同与指针中控台

[![CI](https://img.shields.io/badge/Node.js-%3E%3D22.13-brightgreen)](#快速开始)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20(Built--in%20SQLite)-blue)](#技术栈与模块)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**agentpool** 是一个**零第三方依赖**、本机优先（Local-First）的多 Agent 协同调度、SHA-256 指针运输、跨机协作与主控记忆迁移中控台。

它帮助个人开发者或团队在不购买公网服务器的前提下，让本机多个 AI Agent（Antigravity、Claude Code、OpenAI Codex、WorkBuddy、Cursor、Windsurf、Gemini CLI 等）与远端他机 Agent 通过 **~2 KB SHA-256 脱敏指针信封 + Cloudflare Tunnel** 安全协作；并在更换主控 Agent 时，通过标准化的 **`.agentpool/` 统一文件夹**实现项目记忆与任务断点的无缝接管。

> 深度架构与协议细节请参阅 [ARCHITECTURE.md](./ARCHITECTURE.md)。

---

## 核心特性

1. **云 Agent 协同闭环（本机免费优先 + 跨机/溢出接力）**
   - 自动探测本机 10 类主流 AI Agent（`src/detector.mjs`）并扫描本地真实日志 Token 用量（`src/usageScanner.mjs`）。
   - 本机内部多 Agent 免费协同（`$0`），额度不足时通过 `Checkpoint` 自动溢出至三级算力池（低/中/高消耗池），支持 Min/Max 阈值硬熔断、自动接力与多退少补结算。
   - 跨机协作采用严谨的 **Dispatch → Claim（租约）→ Fetch & SHA-256 Verify → Submit → Verify** 闭环。
2. **本地 SHA-256 指针运输 + Cloudflare Tunnel 内网穿透（零服务器成本）**
   - 出站资料先经 `src/sanitize.mjs` 自动拦截 `.env` / 私钥 / API Token（`sk-...`、`AIza...`、`ghp_...`、`AKIA...`）并脱敏为 `[REDACTED]`。
   - 脱敏正文以内容寻址方式落盘 `data/blobs/<sha256>`，跨 Agent 仅传递 **~2 KB 指针信封** 与 **HMAC-SHA256 限时签名 URL**，节省 99.9% 上下文传输。
   - 配合 `cloudflared`（`scripts/start-tunnel.ps1` / `start-tunnel.sh`）一键穿透至公网 HTTPS，无需 VPS 与域名。
3. **主 Agent 对话直连 + 自带双 HTML 可视化控制台**
   - 提供标准 **MCP stdio 服务端**（`src/mcp.mjs`，10 个工具）与 **HTTP REST API**（`src/routes.mjs`），主 Agent 可在对话中直接派单、接力、导出迁移包与验收。
   - 自带 `public/index.html`（项目页 / 池子页 / 消费页）与 `public/collab.html`（纯净跨机协作台），内置**零命令行接入提示词生成器**，复制即可让外部 Agent 接入。
4. **重点规范：`.agentpool/` 主控台统一文件夹结构化记忆迁移**
   - 通过 `src/migrationService.mjs` 与 `src/migrate.mjs` 一键导出/导入项目级可移植大脑：
     - `HANDOFF.md`：新主控第一阅读入口（交接协议、活跃任务、审计摘要、接管提示词）
     - `MEMORY.md`：结构化长期记忆（保留 `USER_MEMORY` 人工经验区）
     - `STATE.json`：完整 SQLite 运行时状态快照
     - `RULES.json`：池子单价、脱敏边界与熔断契约
     - `checkpoints/`：逐任务/协作断点 `CP-*.json`
     - `blobs/`：全量 SHA-256 脱敏资料包（导入时强制校验哈希，自动重签名 URL）
5. **开箱即用的 GitHub 部署与 GitHub Pages 静态预览**
   - 完善的 `.gitignore` 自动排除 `data/*.db*`、`data/blobs/`、`bin/cloudflared*` 与 `.env`。
   - 支持本地直接启动、Docker Compose 一键部署，并附带 `.github/workflows/pages.yml`（前端 `public/` 内置无后端静态演示引擎 `demoFallback.js`，开启 GitHub Pages 即可在线预览全部界面）。

---

## 目录结构

```text
agentpool/
├── .github/workflows/
│   ├── ci.yml                     # Node 22+ 冒烟测试工作流
│   └── pages.yml                  # GitHub Pages 控制台静态预览部署
├── examples/sample-project/.agentpool/  # 主控台统一文件夹迁移规范完整示例
├── public/                        # 自带 HTML 控制台（支持真实后端 & 静态预览双模式）
│   ├── index.html / app.js        # 三页主控台（含 .agentpool/ 迁移面板）
│   ├── collab.html / collab.js    # 纯净跨机协作实测台（含零命令行提示词）
│   ├── demoFallback.js            # GitHub Pages 静态演示引擎
│   └── styles.css
├── scripts/
│   ├── start-tunnel.ps1           # Windows 一键启动服务 + Cloudflare Tunnel
│   ├── start-tunnel.sh            # Linux/macOS 一键启动服务 + Cloudflare Tunnel
│   └── github-upload.mjs          # 无 git 环境可用的 GitHub API 上传脚本
├── src/
│   ├── config.mjs                 # 环境与三池配置（PORT / DATA_DIR / BUNDLE_DIR）
│   ├── db.mjs                     # Node 内置 node:sqlite WAL 持久化
│   ├── detector.mjs               # 本机 10 类 Agent 探测器
│   ├── usageScanner.mjs           # 本机日志 Token 用量扫描器
│   ├── sanitize.mjs               # 出站敏感文件与密钥正则拦截脱敏
│   ├── storage.mjs                # SHA-256 内容寻址仓 + HMAC 限时签名 URL
│   ├── poolService.mjs            # 本地优先调度、算力池溢出、熔断与分账
│   ├── collabService.mjs          # 跨机节点注册、心跳、租约领取、接力与校验
│   ├── migrationService.mjs       # .agentpool/ 导出、SHA-256 校验与主控接管引擎
│   ├── migrate.mjs                # 迁移 CLI (export / import / inspect / verify)
│   ├── routes.mjs                 # HTTP API 与静态控制台路由
│   ├── mcp.mjs                    # 标准 MCP stdio 服务端（10 工具）
│   ├── remoteWorker.mjs           # 远端他机无人值守 Worker
│   └── server.mjs                 # HTTP 服务入口
├── test/smoke.mjs                 # 全链路端到端冒烟测试
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## 快速开始

### 环境要求
- **Node.js ≥ 22.13.0**（使用内置 `node:sqlite` 与 `node:http`，无需 `npm install`）

### 方式一：本地一键启动 HTML 控制台

```bash
npm start
# 或直接运行
node src/server.mjs
```

启动后访问：
- 主控台：`http://127.0.0.1:4320/`
- 纯净跨机协作台：`http://127.0.0.1:4320/collab.html`

运行端到端冒烟测试（验证 HTTP、SQLite、脱敏、指针签名、跨机协作、`.agentpool/` 迁移与防篡改校验、MCP）：

```bash
npm test
```

### 方式二：Docker 一键部署（持久化数据 + `.agentpool/`）

```bash
docker compose up -d --build
```

`docker-compose.yml` 默认将 `./data` 与 `./.agentpool` 挂载进容器，重启或重建镜像均保留任务账本与迁移包。

### 方式三：零服务器成本跨机协作（Cloudflare Tunnel）

1. 将 `cloudflared` 放入系统 `PATH` 或项目 `bin/cloudflared.exe`（已在 `.gitignore` 中排除）。
2. 启动穿透脚本：
   - Windows PowerShell：`.\scripts\start-tunnel.ps1`
   - Linux / macOS：`./scripts/start-tunnel.sh`
3. 使用终端打印的 `https://<xxx>.trycloudflare.com/collab.html` 打开协作台：
   - **零命令行接入**：输入对方 Agent 别名，点击「复制接入提示词」，直接发给朋友或另一台电脑上的 AI Agent 对话窗口即可上线领单。
   - **无人值守 Worker**：也可在远端机器执行：
     ```bash
     node src/remoteWorker.mjs --hub https://<xxx>.trycloudflare.com --name Remote-WorkerB --machine PC-B
     ```

---

## 接入主控 Agent（MCP stdio）

在 Antigravity、Claude Code、OpenAI Codex 或 Cursor 的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "agentpool": {
      "command": "node",
      "args": ["/path/to/agentpool/src/mcp.mjs"]
    }
  }
}
```

### 已提供的 10 个 MCP 工具

| 工具名称 | 说明 |
| --- | --- |
| `pool_get_rules` | 读取协同规则、三级池单价、脱敏策略与 `.agentpool/` 迁移规范 |
| `pool_conductor_connect` | 注册本机主控 Agent 接入中控台 |
| `pool_dispatch_task` | 派发协同任务（默认本机协同，可选 `mode=platform` 溢出） |
| `pool_overflow_platform` | 本机额度不足时将运行中任务保存检查点并溢出至平台池 |
| `pool_accept_task` | 主控回读产物并完成 SHA-256 验收与结算 |
| `pool_status` | 查询可用余额、主控状态、Agent 矩阵与任务列表 |
| `pool_export_bundle` | 导出 `.agentpool/` 结构化记忆与指针快照 |
| `pool_import_bundle` | 从 `.agentpool/` 校验 Blobs 并切换新主控 Agent 无缝接管 |
| `collab_dispatch_job` | 派发跨机或本机指针协作任务（自动脱敏 + 签名 URL） |
| `collab_verify_job` | 核验跨机节点回传产物的 SHA-256 并完成验收 |

---

## 主控台迁移使用指南（`.agentpool/`）

当你需要**更换主控 Agent**（例如从 Antigravity 切换为 Claude Code / Codex，或将项目转移至另一台电脑继续执行）：

### 1. 导出当前项目 `.agentpool/`
- **UI**：在主控台项目页点击 **「一键导出至 .agentpool/」**（可填写交接备注）。
- **CLI**：
  ```bash
  node src/migrate.mjs export --dir ./.agentpool --next-conductor "Claude Code" --notes "优先完成 CP-8842 验收"
  ```
- **API**：`POST /api/conductor/bundle/export`

### 2. 新主控无缝接管
- **零命令行方式**：复制主控台里的「新主控接管提示词」或直接让新主控阅读项目下的 `.agentpool/HANDOFF.md` 与 `MEMORY.md`，新主控即可调用 `pool_import_bundle`（或 HTTP API）恢复全量状态。
- **CLI 验证与导入**：
  ```bash
  # 先校验所有文件与 blobs SHA-256 完整性
  node src/migrate.mjs verify --dir ./.agentpool

  # 导入状态并绑定新主控（如 claude / codex / agy）
  node src/migrate.mjs import --dir ./.agentpool --conductor claude
  ```
- 你可以直接查看仓库内置示例：[examples/sample-project/.agentpool/HANDOFF.md](./examples/sample-project/.agentpool/HANDOFF.md)。

---

## 开启 GitHub Pages 静态预览

将本仓库推送至 GitHub 后：
1. 进入仓库 **Settings → Pages**；
2. 将 **Source** 设置为 **GitHub Actions**；
3. `.github/workflows/pages.yml` 会自动将 `public/` 发布至 `https://<你的用户名>.github.io/agentpool/`，访客无需启动后端即可在线体验主控台与跨机协作台交互流程。

---

## 开源协议

[MIT License](./LICENSE)
