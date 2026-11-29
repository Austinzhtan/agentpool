# agentpool 架构设计与核心规范

本文档系统阐述 **agentpool** 的五大核心架构支柱：**云 Agent 协同闭环**、**本地 SHA-256 指针运输 + Cloudflare Tunnel 内网穿透**、**主 Agent 直连与 HTML 可视化控制台**、**GitHub 与容器化部署**，以及重点设计的 **`.agentpool/` 主控台统一文件夹结构化记忆迁移规范**。

---

## 1. 云 Agent 协同架构与租约验收闭环

在一个项目中，往往需要多个 AI Agent 协同完成长链条任务（规划、重构、审计、跨机检索、测试）。**agentpool** 将协同拓扑收敛为清晰的三层四角色模型：

```text
                    +-------------------------------------------+
                    |      主控 Agent (Conductor / Hub Client)   |
                    |  Antigravity / Claude Code / Codex / ...  |
                    +---------------------+---------------------+
                                          |
                          MCP stdio (10 tools) / HTTP API
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                        agentpool 本机中控台 (Hub / Console)                        |
|  - 状态与账本: src/db.mjs (SQLite WAL: agents, tasks, checkpoints, collab_*)        |
|  - 出站脱敏守卫: src/sanitize.mjs (.env / 私钥 / sk- / AIza / ghp_ / AKIA 拦截)     |
|  - 内容寻址存储: src/storage.mjs (data/blobs/<sha256> + HMAC-SHA256 限时签名 URL)    |
|  - 可视化控制台: public/index.html (三页中控台) + public/collab.html (纯净协作台)    |
+-------------------+---------------------------------------------+-----------------+
                    |                                             |
        本机优先协同 ($0)                              跨机 / 算力溢出 (Checkpoint 接力)
                    |                                             |
                    v                                             v
+---------------------------------------+     +-------------------------------------+
|        本机在线 Agent 群 (Local)       |     |   外部 / 他机执行节点 (Remote / Pool)  |
|  src/detector.mjs 自动探测 10 类工具   |     |  1. Cloudflare Tunnel + remoteWorker|
|  WorkBuddy / Codex / Claude / Cursor  |     |  2. 零命令行提示词接入的远程 Agent    |
|  Gemini CLI / Windsurf / Trae / Kiro  |     |  3. 低/中/高三级溢出池 (Min/Max 熔断) |
+---------------------------------------+     +-------------------------------------+
```

### 1.1 任务租约与校验状态机

无论是本机协同还是跨机协作（`src/collabService.mjs` + `src/poolService.mjs`），所有任务均遵守严格的 **Dispatch -> Lease -> Verify** 闭环：

1. **Dispatch（派发与指针登记）**
   - 主控通过 MCP（`pool_dispatch_task` / `collab_dispatch_job`）或 HTTP API 提交任务正文。
   - `src/sanitize.mjs` 执行出站拦截：检测敏感文件名（`.env`、`.pem`、`.key`、`id_rsa`）及凭证模式，自动替换为 `[REDACTED]` 并记入 `audit_logs`。
   - `src/storage.mjs` 计算脱敏后内容的 `SHA-256`，落盘至 `data/blobs/<sha256>`，生成约 **~2 KB 的指针信封**（含 `checkpointId`、`inputSha256`、`inputUrl` 限时 HMAC 签名）。
   - 任务状态置为 `open`（跨机协作）或 `running`（主控调度）。
2. **Claim & Lease（租约领取与心跳保活）**
   - 他机 Worker（`src/remoteWorker.mjs`）或零命令行提示词接入的外部 Agent 通过 `POST /api/collab/nodes/register` 上线，并每 4 秒发送心跳（`collabService.mjs` 中以 15 秒窗口判定 `online`/`offline`）。
   - 执行节点调用 `POST /api/collab/jobs/claim` 领取匹配的 `open` 任务，状态原子更新为 `claimed`，并写入 `lease_holder`。
3. **Fetch & Verify Input（只拉取脱敏指针资料）**
   - 执行节点通过 `GET /api/blobs/<sha256>?exp=<ts>&sig=<hmac>` 拉取正文，在本地重算 `SHA-256` 并与信封内 `inputSha256` 比对一致后才开始执行。
4. **Handoff / Overflow（断点保存与接力）**
   - 当本机额度不足或原执行节点需要退出时，系统保存 `Checkpoint`（记录 `checkpoints` 表及 `chain_json`），将任务切换至平台池（`overflow-platform`）或释放租约交由下一节点（`handoff` / `relay`）。
   - 平台池任务受 `max_k` 硬封顶保护（`burnTask` 达 100% 自动硬熔断为 `paused`）。
5. **Submit & Verify（产物回传与主控验收）**
   - 执行节点回传产物正文，中控台再次脱敏、落盘生成 `output_sha256` 与 `output_url`，状态变为 `completed`。
   - 主控核验产物 `SHA-256` 一致并确认本地 Blob 存在（`verifyJob` / `acceptTask`），状态转为 `verified` / `done`，同时按实际消耗结算并自动退回未用冻结预算（多退少补）。

---

## 2. 本地 SHA-256 指针运输 + Cloudflare Tunnel 内网穿透

### 2.1 为什么采用「本地指针」而非全量文本传递？
- **上下文压缩 99.9%**：多 Agent 接力时不再将数 MB 代码库或长日志重复塞入 Prompt，消息总线仅流转约 2 KB 的 JSON 信封（任务标题、`checkpointId`、`sha256`、签名 `url`）。
- **天然去重与防篡改**：`data/blobs/<sha256>` 以内容 SHA-256 为文件名存储；任何字节篡改都会在接收端 SHA-256 校验阶段直接失败。
- **限时最小权限下载**：`signBlobUrl(sha256, ttlSec)` 使用 `HMAC-SHA256(SIGN_SECRET, "${sha256}:${exp}")` 生成签名，服务端通过 `crypto.timingSafeEqual` 校验且过期即失效，不暴露本机其他目录。

### 2.2 零服务器成本跨机网络：Cloudflare Tunnel
无需购买公网云服务器、无需路由器端口映射：
1. 本机启动 `node src/server.mjs`（默认监听 `0.0.0.0:4320`）。
2. 启动 Cloudflare Quick Tunnel：
   - Windows: `.\scripts\start-tunnel.ps1`（自动调用 `bin/cloudflared.exe` 或全局 `cloudflared`）
   - macOS/Linux: `./scripts/start-tunnel.sh`
   - 或手动执行：`cloudflared tunnel --url http://127.0.0.1:4320`
3. 使用 Cloudflare 分配的 `https://<random>.trycloudflare.com/collab.html` 打开协作台：
   - `public/collab.js` 会自动检测公网 `window.location.origin`，并实时改写界面上的**「零命令行接入提示词」**与 Worker 启动命令中的 `--hub` 地址。
   - 远端机器的 Agent（即使在另一网络/另一城市）直接通过该 HTTPS 地址注册、领取租约并拉取脱敏指针资料，数据全程只经过你本机存储与加密隧道。

---

## 3. 主 Agent 对话直连 + HTML 可视化控制台

**agentpool** 同时面向「AI 主控对话交互」与「人类运维可视化监督」：

- **主 Agent 对话直连（MCP stdio + HTTP API）**：
  - `src/mcp.mjs` 实现标准 JSON-RPC 2.0 MCP 服务端（支持 `initialize`、`tools/list`、`tools/call` 及忽略通知消息），向主 Agent 暴露 10 个核心工具：
    `pool_get_rules`、`pool_conductor_connect`、`pool_dispatch_task`、`pool_overflow_platform`、`pool_accept_task`、`pool_status`、`pool_export_bundle`、`pool_import_bundle`、`collab_dispatch_job`、`collab_verify_job`。
  - 即使宿主环境未配置 MCP，主控面板和协作台也直接提供「零命令行接入提示词」，主 Agent 只需能发起 HTTP 请求或执行工具即可接入。
- **自带双 HTML 控制台**：
  - `public/index.html`（三页中控台）：项目页（KPI + 主控接入/切换 + `.agentpool/` 迁移面板 + 审计抽屉 + 任务接力监控）、池子页（分级单价 + Agent 角色/Min/Max 矩阵 + 本地日志实测 Token）、消费页（抽成调节 + 逐单分账 + 收支对比图）。
  - `public/collab.html`（纯净跨机协作实测台）：左右拓扑图展示本机节点与他机节点、一键拉起测试 Worker、零命令行提示词生成与实时事件时间线。

---

## 4. 主控台统一文件夹迁移规范（`.agentpool/`）

### 4.1 设计目标
在传统开发流中，项目上下文锁定在某个特定 Agent 的会话历史里；一旦该 Agent 额度耗尽、上下文溢出，或用户想从 Antigravity 切换到 Claude Code / Codex / Cursor，所有背景记忆与任务状态都会断裂。

**agentpool** 定义了项目级可移植中枢目录规范 **`.agentpool/`**：**让项目文件夹本身携带完整的“项目大脑”，任何新主控 Agent 只需读取 `.agentpool/` 即可无缝接管。**

### 4.2 目录结构契约（Schema `1.0`）

```text
<project-root>/.agentpool/
├── HANDOFF.md              # [第一阅读入口] 交接清单、3步接管协议、活跃任务表、最近审计日志与零命令行接管提示词
├── MEMORY.md               # 结构化长期记忆（含 <!-- USER_MEMORY_START -->...<!-- USER_MEMORY_END --> 跨迁移人工保留区）
├── STATE.json              # 完整运行时状态快照（meta、agents、tasks、checkpoints、ledger、auditLogs、collabNodes、collabJobs、blobs 清单）
├── RULES.json              # 协同策略契约（本机优先原则、池子单价、脱敏规则、硬熔断阈值、法律声明）
├── checkpoints/            # 断点快照目录
│   ├── index.json          # 检查点总索引
│   └── CP-xxxx.json        # 单个任务/协作任务的断点详情与 resumeHint 恢复指引
└── blobs/                  # 内容寻址资料仓（以 SHA-256 为文件名存放脱敏后的任务输入与产物正文）
    └── <sha256>
```

> 兼容性说明：导入引擎 `src/migrationService.mjs` 优先读取 `blobs/`，若旧目录仅存在 `lobs/` 别名目录也会自动兼容识别。

### 4.3 导出、校验与无缝接管流程

由 `src/migrationService.mjs` 与 `src/migrate.mjs` 实现核心迁移引擎：

1. **导出快照（`exportBundle`）**
   - 触发方式：HTML 控制台点击「一键导出至 .agentpool/」、MCP 调用 `pool_export_bundle`、HTTP `POST /api/conductor/bundle/export`，或 CLI `node src/migrate.mjs export`。
   - 自动收集 SQLite 全量状态与所有关联 `blobs`（校验源 Blob SHA-256 一致性），生成 `checkpoints/CP-*.json`、`STATE.json`、`RULES.json`、`MEMORY.md`（保留人工记忆块）与 `HANDOFF.md`。
2. **完整性校验（`inspectBundle`）**
   - 检查必备文件是否存在、JSON Schema 是否合法，并逐一重算 `.agentpool/blobs/<sha256>` 的实际 SHA-256，防止文件损坏或篡改。
3. **新主控接管导入（`importBundle`）**
   - 触发方式：新主控读取 `HANDOFF.md` / `MEMORY.md` 后，调用 MCP `pool_import_bundle`、HTTP `POST /api/conductor/bundle/import`，或 CLI `node src/migrate.mjs import --conductor <agentId>`。
   - **安全事务流程**：
     1. 在操作数据库前先校验所有 Blobs 的 SHA-256（任何哈希不匹配直接抛出 `400` 拒绝导入）；
     2. 将校验通过的 Blobs 写入目标机器的 `data/blobs/`；
     3. 在 SQLite `BEGIN IMMEDIATE ... COMMIT` 事务内恢复全部表状态；
     4. 重新探测新主机的本机 Agent 路径（`detector.mjs`），同时保留原角色与 Min/Max 配置；
     5. 对 `collab_jobs` 的 `inputUrl` / `outputUrl` 使用新机器的 `SIGN_SECRET` **自动重签名**，确保跨机指针链接在迁移后立即可用；
     6. 绑定新主控身份并追加 `[主控迁移]` 审计日志。

---

## 5. GitHub 发布与 GitHub Pages 静态预览机制

- **仓库洁净规范（`.gitignore`）**：自动排除运行期生成的 `data/*.db*`、`data/blobs/`、`bin/cloudflared*`、`.env` 与私有密钥文件，仅保留 `.gitkeep`、`.env.example` 与 `examples/sample-project/.agentpool/` 示例包。
- **双模式前端（`public/demoFallback.js`）**：
  - `public/` 所有 HTML/JS/CSS 均采用相对路径（`./`），无需任何构建步骤。
  - 当连接本地/Docker/Tunnel 运行的 `node src/server.mjs` 时，页面调用真实 `/api/*` 与 SQLite WAL 交互；
  - 当发布到 **GitHub Pages** 等纯静态托管环境时（`.github/workflows/pages.yml`），前端检测到无后端 API 后自动切换为交互式静态演示模式，让访客直接在浏览器体验三页中控台、`.agentpool/` 导出预览与跨机协作台。
