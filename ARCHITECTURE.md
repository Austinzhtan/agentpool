# agentpool 架构说明 (`v0.7.0`)

## 1. 总体分层
1. **接入与展现层 (`public/`)**：云 Agent 协同与指针中控台（`index.html` + `styles.css` + `app.js`）、他机受邀引导台（`join.html`）、GitHub Pages 静态演示降级（`demoFallback.js`）。
2. **协议与路由层 (`src/routes.mjs`, `src/mcp.mjs`)**：同源复用业务服务，同时提供 REST API 与标准 MCP stdio（11 个工具，含 `pool_read_inbox`、`pool_export_bundle`、`pool_import_bundle`）。
3. **核心业务层 (`src/poolService.mjs`, `src/collabService.mjs`, `src/migrationService.mjs`)**：
   - 本机多开实例管理（`addAgentInstance` / `removeAgentInstance`）与真实日志扫描（`usageScanner.mjs`）；
   - 显性/隐性任务分层与 `read_inbox` 聚合；
   - Decision Gate 门禁（`gate_json`）、实时事件流（`events_json`）与 Worktree 隔离（`worktree.mjs`）。
4. **存储与安全层 (`src/db.mjs`, `src/storage.mjs`, `src/sanitize.mjs`)**：
   - `node:sqlite` WAL 模式持久化（`meta`, `agents`, `tasks`, `checkpoints`, `ledger`, `audit_logs`, `inbox`, `collab_nodes`, `collab_jobs`）；
   - 出站正则脱敏 + SHA-256 内容寻址 + HMAC 限时签名 URL。
