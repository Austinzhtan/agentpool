import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUNDLE_DIR, PROJECT_NAME, APP_VERSION, AGENT_ROLES, DEFAULT_SETTINGS } from './config.mjs';
import { db, getMeta, setMeta, addAudit } from './db.mjs';
import { detectLocalAgents } from './detector.mjs';
import { putBlob, readBlobBuffer, sha256Hex, signBlobUrl } from './storage.mjs';

const SCHEMA_VERSION = '1.0';
const USER_MEM_START = '<!-- USER_MEMORY_START -->';
const USER_MEM_END = '<!-- USER_MEMORY_END -->';

function nowIso() {
  return new Date().toISOString();
}

function nowTime() {
  return new Date().toTimeString().slice(0, 8);
}

function resolveBlobSourceDir(bundleDir) {
  const canonical = path.join(bundleDir, 'blobs');
  if (fs.existsSync(canonical)) return canonical;
  const compat = path.join(bundleDir, 'lobs');
  if (fs.existsSync(compat)) return compat;
  return canonical;
}

function extractUserMemoryBlock(memoryPath, overrideNotes) {
  if (typeof overrideNotes === 'string' && overrideNotes.trim()) {
    return overrideNotes.trim();
  }
  if (fs.existsSync(memoryPath)) {
    const raw = fs.readFileSync(memoryPath, 'utf8');
    const s = raw.lastIndexOf(USER_MEM_START);
    const e = raw.lastIndexOf(USER_MEM_END);
    if (s !== -1 && e !== -1 && e > s) {
      const inner = raw.slice(s + USER_MEM_START.length, e).trim();
      if (inner) return inner;
    }
  }
  return '- （在此补充项目背景、业务约束、代码规范或需要跨主控 Agent 保留的长期经验）';
}

function buildRulesPayload(agents) {
  return {
    schemaVersion: SCHEMA_VERSION,
    mode_policy: '本机多 Agent（含 Cockpit Tools 同平台多开多号）免费协同优先，并支持通过 Cloudflare Tunnel 直连他机 Agent 跨机协作；无任何收费结算。',
    agent_roles: AGENT_ROLES,
    sanitize_rules: {
      sensitive_files: ['.env', '.env.*', '*.pem', '*.key', 'id_rsa'],
      secret_patterns: ['PRIVATE KEY', 'sk-...', 'AIza...', 'ghp_... / github_pat_...', 'AKIA...'],
      envelope_max_kb: 4,
    },
    app_settings: getMeta('app_settings', DEFAULT_SETTINGS),
    agent_policies: agents.map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      minK: a.minK,
      maxK: a.maxK,
    })),
    migration_policy: {
      bundle_dir: '.agentpool',
      verify_blob_sha256_on_import: true,
      preserve_local_detector_paths: true,
    },
  };
}

function buildMemoryMarkdown({ projectName, exportedAt, conductor, agents, tasks, collabJobs, userNotes }) {
  const doneTasks = tasks.filter((t) => t.status === 'done');
  const activeTasks = tasks.filter((t) => t.status !== 'done');
  const verifiedJobs = collabJobs.filter((j) => j.status === 'verified');

  return `# ${projectName} · 结构化长期记忆 (MEMORY)

> 本文件由 **agentpool** 自动生成并维护，用于在更换主控 Agent 或跨机迁移时无缝传递长期项目上下文。
> 文末「人工/主控沉淀记忆」标记区内的经验记录在后续导出时会被自动保留。

## 1. 项目基础信息
- **项目名称**: ${projectName}
- **最近导出时间**: ${exportedAt}
- **当前主控 Agent**: ${conductor?.agentName || '未指定'} (\`${conductor?.agentId || 'none'}\`)
- **协同原则**: 本机多 Agent 免费协同优先；仅传 ~2 KB SHA-256 脱敏指针信封；本机额度不足或需跨机算力时，保存 Checkpoint 后接力溢出。

## 2. 本机 Agent 能力与角色矩阵
${agents.map((a) => `- **${a.name}** (\`${a.id}\`): 角色=\`${a.role}\`, 池子=[${a.pools.join(', ')}], Min/Max=${a.minK}K/${a.maxK}K, 实测用量=近24h ${a.localUsed24hK}K / 累计 ${a.localTotalK}K`).join('\n')}

## 3. 活跃与待恢复上下文 (${activeTasks.length} 个任务)
${activeTasks.length
    ? activeTasks.map((t) => `- \`${t.id}\` [${t.checkpointId}] **${t.title}** (${t.mode}/${t.status}) — 链路: ${t.chain.join(' -> ')}${t.blobSha256 ? ` · 指针: \`${t.blobSha256.slice(0, 12)}...\`` : ''}`).join('\n')
    : '- 暂无进行中的任务'}

## 4. 已完成事项与验收结论
${doneTasks.length
    ? doneTasks.map((t) => `- \`${t.id}\` **${t.title}**: ${t.feedbackSummary || '已完成验收'}`).join('\n')
    : '- 暂无已完成任务'}
${verifiedJobs.length
    ? '\n### 跨机协作已验收记录\n' + verifiedJobs.map((j) => `- \`${j.id}\` **${j.title}** (由 \`${j.leaseHolder || 'remote'}\` 完成, 输出 SHA-256: \`${(j.outputSha256 || '').slice(0, 12)}...\`)`).join('\n')
    : ''}

## 5. 人工/主控沉淀记忆（跨迁移保留区）
${USER_MEM_START}
${userNotes}
${USER_MEM_END}
`;
}

function buildHandoffMarkdown({ projectName, exportedAt, conductor, nextConductor, tasks, collabJobs, auditLogs, handoffNotes, takeoverPrompt }) {
  const activeTasks = tasks.filter((t) => t.status !== 'done');
  const openOrPendingJobs = collabJobs.filter((j) => j.status !== 'verified');
  const recentAudits = auditLogs.slice(-6);

  return `# ${projectName} · 主控台交接入口 (HANDOFF)

> **新主控 Agent 第一阅读入口**：请先阅读本文件与同目录下的 \`MEMORY.md\`、\`RULES.json\`、\`STATE.json\`，再执行接管。

## 交接元数据
- **导出时间**: ${exportedAt}
- **原主控 Agent**: ${conductor?.agentName || '未连接'} (\`${conductor?.agentId || 'none'}\`)
- **目标接管 Agent**: ${nextConductor || '任意新主控 Agent（自动识别或手动指定）'}
- **Schema 版本**: \`${SCHEMA_VERSION}\`

## 新主控 3 步无缝接管协议
1. **读取统一目录**: 读取 \`.agentpool/HANDOFF.md\`、\`.agentpool/MEMORY.md\`、\`.agentpool/RULES.json\` 与 \`.agentpool/STATE.json\`。
2. **恢复中控台状态并校验指针**:
   - **MCP 方式**: 调用 \`pool_import_bundle\`（可选传 \`newConductorId\`）
   - **HTTP API**: 调用 \`POST /api/conductor/bundle/import\`
   - **CLI 方式**: 运行 \`node src/migrate.mjs import --dir ./.agentpool\`
3. **继续执行未完成检查点**: 从 \`checkpoints/\` 读取对应 \`CP-*.json\` 的恢复提示，通过指针 \`blobs/<sha256>\` 拉取脱敏上下文，无需重新扫描全仓。

## 活跃任务与检查点 (${activeTasks.length})
| 任务 ID | 标题 | 模式 | 状态 | 检查点 | 进度 | 指针 SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
${activeTasks.length
    ? activeTasks.map((t) => `| \`${t.id}\` | ${t.title} | ${t.mode} | ${t.status} | \`${t.checkpointId}\` | ${t.usedK}K / ${t.maxK}K | \`${t.blobSha256 ? t.blobSha256.slice(0, 16) + '...' : '无'}\` |`).join('\n')
    : '| - | 暂无未完成任务 | - | - | - | - | - |'}

## 待处理/待验收跨机任务 (${openOrPendingJobs.length})
${openOrPendingJobs.length
    ? openOrPendingJobs.map((j) => `- \`${j.id}\` **${j.title}** · 状态=\`${j.status}\` · 检查点=\`${j.checkpointId}\` · 租约=\`${j.leaseHolder || '未领取'}\``).join('\n')
    : '- 暂无待处理跨机协作任务'}

## 交接备注
${handoffNotes ? handoffNotes : '- 保持「本机协同优先，不足再调平台池，外发必脱敏」原则继续推进当前任务。'}

## 最近审计日志
${recentAudits.length ? recentAudits.map((l) => `- \`${l}\``).join('\n') : '- 暂无审计记录'}

## 零命令行接管提示词（可直接复制给新主控 Agent）
\`\`\`text
${takeoverPrompt}
\`\`\`
`;
}

export function buildTakeoverPrompt(bundleRelDir = '.agentpool', origin = 'http://127.0.0.1:4320') {
  return [
    `你现在是本项目的接管主控 Agent，请按以下步骤完成无缝迁移：`,
    `1. 读取项目目录下的 ${bundleRelDir}/HANDOFF.md、${bundleRelDir}/MEMORY.md、${bundleRelDir}/RULES.json 和 ${bundleRelDir}/STATE.json，恢复项目记忆与规则边界；`,
    `2. 调用 MCP 工具 pool_import_bundle（或请求 POST ${origin}/api/conductor/bundle/import）校验所有 blobs/ SHA-256 并载入 SQLite 中控台状态，再连接注册你的主控身份；`,
    `3. 读取未读隐性回馈 GET ${origin}/api/conductor/inbox 与长期中继状态 GET ${origin}/api/relay/status，确保跨机节点同步不断档；`,
    `4. 检查 ${bundleRelDir}/checkpoints/ 中未完成的 CP-*.json 断点，直接读取对应 blobs/<sha256> 继续推进任务，并在完成后验收回流。`,
  ].join('\n');
}

function collectReferencedBlobs(tasks, checkpoints, collabJobs) {
  const set = new Set();
  for (const t of tasks) if (t.blobSha256) set.add(t.blobSha256);
  for (const c of checkpoints) if (c.artifactSha256) set.add(c.artifactSha256);
  for (const j of collabJobs) {
    if (j.inputSha256) set.add(j.inputSha256);
    if (j.outputSha256) set.add(j.outputSha256);
  }
  return Array.from(set);
}

export function exportBundle(options = {}) {
  const bundleDir = path.resolve(options.bundleDir || BUNDLE_DIR);
  const projectName = String(options.projectName || PROJECT_NAME);
  const exportedAt = nowIso();

  const meta = {
    avail_balance: getMeta('avail_balance', 120.0),
    fee_rate: getMeta('fee_rate', 10),
    intercepted_count: getMeta('intercepted_count', 0),
    relay_count: getMeta('relay_count', 0),
    selected_pool: getMeta('selected_pool', 'mid'),
    conductor: getMeta('conductor', { connected: false, agentId: 'agy', agentName: 'Google Antigravity', connectedAt: null }),
  };

  const agents = db.prepare('SELECT * FROM agents').all().map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    pools: JSON.parse(r.pools_json || '[]'),
    minK: r.min_k,
    maxK: r.max_k,
    buyUsedK: r.buy_used_k,
    sellUsedK: r.sell_used_k,
    sellTotalK: r.sell_total_k,
    buyUSD: r.buy_usd,
    sellUSD: r.sell_usd,
    localUsed24hK: r.local_used_24h_k || 0,
    localTotalK: r.local_total_k || 0,
    usageSource: r.usage_source || '',
    status: r.status,
    detectedPath: r.detected_path || '',
  }));

  const tasks = db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC').all().map((r) => ({
    id: r.id,
    title: r.title,
    sourceProject: r.source_project,
    checkpointId: r.checkpoint_id,
    mode: r.mode,
    pool: r.pool,
    estK: r.est_k,
    usedK: r.used_k,
    maxK: r.max_k,
    frozenUSD: r.frozen_usd,
    actualUSD: r.actual_usd,
    refundUSD: r.refund_usd,
    status: r.status,
    envelopeKB: r.envelope_kb,
    rawKB: r.raw_kb,
    blobSha256: r.blob_sha256,
    chain: JSON.parse(r.chain_json || '[]'),
    feedbackSummary: r.feedback_summary,
    createdAt: r.created_at,
  }));

  const checkpoints = db.prepare('SELECT * FROM checkpoints ORDER BY created_at DESC').all().map((c) => ({
    id: c.id,
    taskId: c.task_id,
    actor: c.actor,
    summary: c.summary,
    artifactSha256: c.artifact_sha256,
    createdAt: c.created_at,
  }));

  const ledger = db.prepare('SELECT * FROM ledger ORDER BY id ASC').all().map((l) => ({
    id: l.id,
    taskId: l.task_id,
    direction: l.direction,
    amountUSD: l.amount_usd,
    feeUSD: l.fee_usd,
    sellerUSD: l.seller_usd,
    note: l.note,
    createdAt: l.created_at,
  }));

  const auditRows = db.prepare('SELECT category, message, created_at FROM audit_logs ORDER BY id ASC').all();
  const auditLogs = auditRows.map((r) => `${r.created_at} [${r.category}] ${r.message}`);

  const collabNodes = db.prepare('SELECT * FROM collab_nodes ORDER BY last_seen DESC').all().map((n) => ({
    id: n.id,
    name: n.name,
    kind: n.kind,
    machine: n.machine,
    status: n.status,
    lastSeen: n.last_seen,
    capabilities: JSON.parse(n.capabilities_json || '[]'),
  }));

  const collabJobs = db.prepare('SELECT * FROM collab_jobs ORDER BY created_at DESC').all().map((j) => ({
    id: j.id,
    title: j.title,
    targetKind: j.target_kind,
    targetNodeId: j.target_node_id,
    fromNode: j.from_node,
    inputSha256: j.input_sha256,
    outputSha256: j.output_sha256,
    outputPreview: j.output_preview,
    checkpointId: j.checkpoint_id,
    status: j.status,
    leaseHolder: j.lease_holder,
    events: JSON.parse(j.events_json || '[]'),
    createdAt: j.created_at,
    updatedAt: j.updated_at,
  }));

  const cpDir = path.join(bundleDir, 'checkpoints');
  const blobsOutDir = path.join(bundleDir, 'blobs');
  fs.mkdirSync(cpDir, { recursive: true });
  fs.mkdirSync(blobsOutDir, { recursive: true });

  const blobHashes = collectReferencedBlobs(tasks, checkpoints, collabJobs);
  const blobManifest = [];
  for (const sha of blobHashes) {
    const buf = readBlobBuffer(sha);
    if (!buf) continue;
    const actualSha = sha256Hex(buf);
    if (actualSha !== sha) {
      throw Object.assign(new Error(`本地 Blob 校验异常: ${sha}`), { status: 500 });
    }
    fs.writeFileSync(path.join(blobsOutDir, sha), buf);
    blobManifest.push({ sha256: sha, bytes: buf.length, path: `blobs/${sha}` });
  }

  // Write individual checkpoint snapshot files
  const checkpointFiles = [];
  const cpMap = new Map(checkpoints.map((c) => [c.id, c]));

  for (const t of tasks) {
    const cpRow = cpMap.get(t.checkpointId);
    const cpDoc = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'task',
      checkpointId: t.checkpointId,
      taskId: t.id,
      title: t.title,
      sourceProject: t.sourceProject,
      mode: t.mode,
      pool: t.pool,
      status: t.status,
      usedK: t.usedK,
      maxK: t.maxK,
      chain: t.chain,
      artifactSha256: t.blobSha256 || cpRow?.artifactSha256 || null,
      blobPath: t.blobSha256 ? `blobs/${t.blobSha256}` : null,
      summary: cpRow?.summary || (t.status === 'done' ? '任务已完成验收' : '任务断点已导出'),
      resumeHint: t.status === 'done'
        ? '已完成任务，无需继续执行，可直接参考 feedbackSummary。'
        : `从断点 ${t.checkpointId} 接管任务「${t.title}」，当前链路: ${t.chain.join(' -> ')}。`,
      updatedAt: exportedAt,
    };
    const fname = `${t.checkpointId}.json`;
    fs.writeFileSync(path.join(cpDir, fname), JSON.stringify(cpDoc, null, 2), 'utf8');
    checkpointFiles.push({ checkpointId: t.checkpointId, kind: 'task', status: t.status, file: `checkpoints/${fname}` });
  }

  for (const j of collabJobs) {
    const cpDoc = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'collab_job',
      checkpointId: j.checkpointId,
      jobId: j.id,
      title: j.title,
      targetKind: j.targetKind,
      targetNodeId: j.targetNodeId,
      status: j.status,
      leaseHolder: j.leaseHolder,
      inputSha256: j.inputSha256,
      inputBlobPath: `blobs/${j.inputSha256}`,
      outputSha256: j.outputSha256,
      outputBlobPath: j.outputSha256 ? `blobs/${j.outputSha256}` : null,
      events: j.events,
      resumeHint: `跨机任务状态=${j.status}，输入指针 blobs/${j.inputSha256}${j.outputSha256 ? `，输出指针 blobs/${j.outputSha256}` : ''}。`,
      updatedAt: j.updatedAt,
    };
    const fname = `${j.checkpointId}.json`;
    fs.writeFileSync(path.join(cpDir, fname), JSON.stringify(cpDoc, null, 2), 'utf8');
    checkpointFiles.push({ checkpointId: j.checkpointId, kind: 'collab_job', status: j.status, file: `checkpoints/${fname}` });
  }

  fs.writeFileSync(path.join(cpDir, 'index.json'), JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    checkpoints: checkpointFiles,
  }, null, 2), 'utf8');

  const rules = buildRulesPayload(agents);
  fs.writeFileSync(path.join(bundleDir, 'RULES.json'), JSON.stringify(rules, null, 2), 'utf8');

  const state = {
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    project: projectName,
    exportedAt,
    sourceHost: os.hostname(),
    conductor: meta.conductor,
    meta: {
      avail_balance: meta.avail_balance,
      fee_rate: meta.fee_rate,
      intercepted_count: meta.intercepted_count,
      relay_count: meta.relay_count,
      selected_pool: meta.selected_pool,
    },
    agents,
    tasks,
    checkpoints,
    ledger,
    auditLogs: auditRows,
    collabNodes,
    collabJobs,
    blobs: blobManifest,
  };
  fs.writeFileSync(path.join(bundleDir, 'STATE.json'), JSON.stringify(state, null, 2), 'utf8');

  const memoryPath = path.join(bundleDir, 'MEMORY.md');
  const userNotes = extractUserMemoryBlock(memoryPath, options.memoryNotes);
  const memoryMarkdown = buildMemoryMarkdown({ projectName, exportedAt, conductor: meta.conductor, agents, tasks, collabJobs, userNotes });
  fs.writeFileSync(memoryPath, memoryMarkdown, 'utf8');

  const takeoverPrompt = buildTakeoverPrompt('.agentpool', options.origin || 'http://127.0.0.1:4320');
  const handoffMarkdown = buildHandoffMarkdown({
    projectName,
    exportedAt,
    conductor: meta.conductor,
    nextConductor: options.nextConductor,
    tasks,
    collabJobs,
    auditLogs,
    handoffNotes: options.handoffNotes,
    takeoverPrompt,
  });
  fs.writeFileSync(path.join(bundleDir, 'HANDOFF.md'), handoffMarkdown, 'utf8');

  addAudit('迁移导出', `已导出 .agentpool/ 迁移包 (${tasks.length} 任务, ${checkpointFiles.length} 检查点, ${blobManifest.length} Blobs)`);

  return {
    ok: true,
    bundleDir,
    exportedAt,
    counts: {
      agents: agents.length,
      tasks: tasks.length,
      checkpoints: checkpointFiles.length,
      collabJobs: collabJobs.length,
      blobs: blobManifest.length,
    },
    files: ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/index.json', ...checkpointFiles.map((c) => c.file), ...blobManifest.map((b) => b.path)],
    takeoverPrompt,
    handoffMarkdown,
    memoryMarkdown,
    state,
    rules,
  };
}

export function inspectBundle(options = {}) {
  const bundleDir = path.resolve(options.bundleDir || BUNDLE_DIR);
  if (!fs.existsSync(bundleDir)) {
    return { exists: false, bundleDir, valid: false, errors: [], warnings: ['尚未导出 .agentpool/ 迁移目录'] };
  }

  const required = ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json'];
  const errors = [];
  const warnings = [];
  const presentFiles = [];

  for (const f of required) {
    if (fs.existsSync(path.join(bundleDir, f))) presentFiles.push(f);
    else errors.push(`缺少必要文件: ${f}`);
  }

  const cpDir = path.join(bundleDir, 'checkpoints');
  const blobsDir = resolveBlobSourceDir(bundleDir);
  if (!fs.existsSync(cpDir)) warnings.push('缺少 checkpoints/ 目录');
  else presentFiles.push('checkpoints/');
  if (!fs.existsSync(blobsDir)) warnings.push('缺少 blobs/ 目录');
  else presentFiles.push(`${path.basename(blobsDir)}/`);

  let state = null;
  let rules = null;
  if (fs.existsSync(path.join(bundleDir, 'STATE.json'))) {
    try {
      state = JSON.parse(fs.readFileSync(path.join(bundleDir, 'STATE.json'), 'utf8'));
    } catch (e) {
      errors.push(`STATE.json 解析失败: ${e.message}`);
    }
  }
  if (fs.existsSync(path.join(bundleDir, 'RULES.json'))) {
    try {
      rules = JSON.parse(fs.readFileSync(path.join(bundleDir, 'RULES.json'), 'utf8'));
    } catch (e) {
      errors.push(`RULES.json 解析失败: ${e.message}`);
    }
  }

  let verifiedBlobs = 0;
  if (state?.blobs && Array.isArray(state.blobs)) {
    for (const b of state.blobs) {
      const p = path.join(blobsDir, b.sha256);
      if (!fs.existsSync(p)) {
        errors.push(`缺失指针文件: blobs/${b.sha256}`);
        continue;
      }
      const actual = sha256Hex(fs.readFileSync(p));
      if (actual !== b.sha256) {
        errors.push(`指针 SHA-256 校验失败: blobs/${b.sha256} (实际 ${actual.slice(0, 12)}...)`);
      } else {
        verifiedBlobs += 1;
      }
    }
  }

  const handoffMarkdown = fs.existsSync(path.join(bundleDir, 'HANDOFF.md'))
    ? fs.readFileSync(path.join(bundleDir, 'HANDOFF.md'), 'utf8')
    : '';
  const memoryMarkdown = fs.existsSync(path.join(bundleDir, 'MEMORY.md'))
    ? fs.readFileSync(path.join(bundleDir, 'MEMORY.md'), 'utf8')
    : '';

  return {
    exists: true,
    bundleDir,
    valid: errors.length === 0,
    errors,
    warnings,
    files: presentFiles,
    summary: state ? {
      schemaVersion: state.schemaVersion,
      project: state.project,
      exportedAt: state.exportedAt,
      sourceHost: state.sourceHost,
      conductor: state.conductor,
      counts: {
        agents: state.agents?.length || 0,
        tasks: state.tasks?.length || 0,
        checkpoints: state.checkpoints?.length || 0,
        collabJobs: state.collabJobs?.length || 0,
        blobs: state.blobs?.length || 0,
        verifiedBlobs,
      },
    } : null,
    handoffMarkdown,
    memoryMarkdown,
    rules,
    state,
    takeoverPrompt: buildTakeoverPrompt('.agentpool', options.origin || 'http://127.0.0.1:4320'),
  };
}

export function importBundle(options = {}) {
  const bundleDir = path.resolve(options.bundleDir || BUNDLE_DIR);
  const verifyBlobs = options.verifyBlobs !== false;

  let state = options.bundle || null;
  let blobsDir = null;

  if (!state) {
    const statePath = path.join(bundleDir, 'STATE.json');
    if (!fs.existsSync(statePath)) {
      throw Object.assign(new Error(`未找到迁移文件: ${statePath}`), { status: 404 });
    }
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    blobsDir = resolveBlobSourceDir(bundleDir);
  }

  if (!state || !state.schemaVersion || !Array.isArray(state.agents) || !Array.isArray(state.tasks)) {
    throw Object.assign(new Error('无效的 STATE.json 结构'), { status: 400 });
  }

  // Verify and stage all blobs before touching SQLite
  let verifiedBlobs = 0;
  if (Array.isArray(state.blobs)) {
    for (const b of state.blobs) {
      let buf = null;
      if (typeof b.contentBase64 === 'string') {
        buf = Buffer.from(b.contentBase64, 'base64');
      } else if (blobsDir) {
        const p = path.join(blobsDir, b.sha256);
        if (!fs.existsSync(p)) {
          throw Object.assign(new Error(`迁移包缺失指针资料: ${b.sha256}`), { status: 400 });
        }
        buf = fs.readFileSync(p);
      }
      if (buf) {
        if (verifyBlobs) {
          const actual = sha256Hex(buf);
          if (actual !== b.sha256) {
            throw Object.assign(new Error(`Blob SHA-256 校验失败: 预期 ${b.sha256} 实际 ${actual}`), { status: 400 });
          }
        }
        putBlob(buf);
        verifiedBlobs += 1;
      }
    }
  }

  // Re-detect local agents on target machine so detectedPath / status stays accurate
  const localDetected = new Map(detectLocalAgents().detected.map((d) => [d.id, d]));

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec('DELETE FROM meta; DELETE FROM agents; DELETE FROM tasks; DELETE FROM checkpoints; DELETE FROM ledger; DELETE FROM audit_logs; DELETE FROM collab_nodes; DELETE FROM collab_jobs;');

    const metaObj = state.meta || {};
    setMeta('avail_balance', Number(metaObj.avail_balance ?? 120.0));
    setMeta('fee_rate', Number(metaObj.fee_rate ?? 10));
    setMeta('intercepted_count', Number(metaObj.intercepted_count ?? 0));
    setMeta('relay_count', Number(metaObj.relay_count ?? 0));
    setMeta('selected_pool', metaObj.selected_pool || 'mid');

    const insAgent = db.prepare(`INSERT INTO agents (id, name, role, pools_json, min_k, max_k, buy_used_k, sell_used_k, sell_total_k, buy_usd, sell_usd, local_used_24h_k, local_total_k, usage_source, status, detected_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const a of state.agents) {
      const det = localDetected.get(a.id);
      const status = det ? `已探测 · ${det.sourceType}` : (a.status || '已迁移(待探测)');
      const detPath = det ? det.detectedPath : (a.detectedPath || '');
      insAgent.run(
        a.id,
        a.name,
        a.role || '仅本机协同',
        JSON.stringify(a.pools || ['mid']),
        Number(a.minK || 20),
        Number(a.maxK || 2000),
        Number(a.buyUsedK || 0),
        Number(a.sellUsedK || 0),
        Number(a.sellTotalK || 2000),
        Number(a.buyUSD || 0),
        Number(a.sellUSD || 0),
        Number(a.localUsed24hK || 0),
        Number(a.localTotalK || 0),
        a.usageSource || '迁移载入',
        status,
        detPath,
      );
    }

    const insTask = db.prepare(`INSERT INTO tasks (id, title, source_project, checkpoint_id, mode, pool, est_k, used_k, max_k, frozen_usd, actual_usd, refund_usd, status, envelope_kb, raw_kb, blob_sha256, chain_json, feedback_summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const t of state.tasks) {
      insTask.run(
        t.id,
        t.title,
        t.sourceProject || state.project || '迁移项目',
        t.checkpointId || 'CP-0000',
        t.mode || 'local',
        t.pool || 'mid',
        Number(t.estK || 100),
        Number(t.usedK || 0),
        Number(t.maxK || 500),
        Number(t.frozenUSD || 0),
        Number(t.actualUSD || 0),
        Number(t.refundUSD || 0),
        t.status || 'running',
        Number(t.envelopeKB || 2.0),
        Number(t.rawKB || 1000),
        t.blobSha256 || null,
        JSON.stringify(t.chain || []),
        t.feedbackSummary || null,
        t.createdAt || nowIso(),
      );
    }

    const insCp = db.prepare('INSERT INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const c of state.checkpoints || []) {
      insCp.run(c.id, c.taskId, c.actor || '主控', c.summary || '', c.artifactSha256 || null, c.createdAt || nowIso());
    }

    const insLedger = db.prepare('INSERT INTO ledger (task_id, direction, amount_usd, fee_usd, seller_usd, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const l of state.ledger || []) {
      insLedger.run(l.taskId, l.direction || 'platform_settle', Number(l.amountUSD || 0), Number(l.feeUSD || 0), Number(l.sellerUSD || 0), l.note || '', l.createdAt || nowIso());
    }

    const insAudit = db.prepare('INSERT INTO audit_logs (category, message, created_at) VALUES (?, ?, ?)');
    for (const a of state.auditLogs || []) {
      if (typeof a === 'string') {
        insAudit.run('历史', a, nowTime());
      } else {
        insAudit.run(a.category || '历史', a.message || '', a.created_at || nowTime());
      }
    }

    const insNode = db.prepare('INSERT INTO collab_nodes (id, name, kind, machine, status, last_seen, capabilities_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const n of state.collabNodes || []) {
      insNode.run(n.id, n.name, n.kind || 'remote', n.machine || 'Remote-Host', n.status || 'offline', n.lastSeen || nowIso(), JSON.stringify(n.capabilities || []));
    }

    const insJob = db.prepare(`INSERT INTO collab_jobs (id, title, target_kind, target_node_id, from_node, input_sha256, input_url, output_sha256, output_url, output_preview, checkpoint_id, status, lease_holder, events_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const j of state.collabJobs || []) {
      const freshInUrl = j.inputSha256 ? signBlobUrl(j.inputSha256, 7200) : '';
      const freshOutUrl = j.outputSha256 ? signBlobUrl(j.outputSha256, 7200) : null;
      insJob.run(
        j.id,
        j.title,
        j.targetKind || 'remote',
        j.targetNodeId || null,
        j.fromNode || '原主控',
        j.inputSha256,
        freshInUrl,
        j.outputSha256 || null,
        freshOutUrl,
        j.outputPreview || null,
        j.checkpointId || 'CP-0000',
        j.status || 'open',
        j.leaseHolder || null,
        JSON.stringify(j.events || []),
        j.createdAt || nowIso(),
        j.updatedAt || nowIso(),
      );
    }

    let conductor = state.conductor || { connected: false, agentId: state.agents[0]?.id || 'agy', agentName: state.agents[0]?.name || 'Google Antigravity', connectedAt: null };
    if (options.newConductorId || options.newConductorName) {
      let agentRow = options.newConductorId
        ? db.prepare('SELECT * FROM agents WHERE id = ?').get(options.newConductorId)
        : db.prepare('SELECT * FROM agents WHERE name = ?').get(options.newConductorName);
      if (!agentRow) {
        const nid = options.newConductorId || `custom-${Date.now()}`;
        const nname = options.newConductorName || options.newConductorId;
        const det = localDetected.get(nid);
        insAgent.run(nid, nname, '双向(自用+卖给平台)', JSON.stringify(['mid', 'high']), 50, 4000, 0, 0, 2000, 0, 0, 0, 0, '迁移接管注册', det ? `已探测 · ${det.sourceType}` : '已接管注册', det?.detectedPath || '');
        agentRow = db.prepare('SELECT * FROM agents WHERE id = ?').get(nid);
      }
      conductor = { connected: true, agentId: agentRow.id, agentName: agentRow.name, connectedAt: nowTime() };
    }
    setMeta('conductor', conductor);

    addAudit('主控迁移', `已从 .agentpool/ 载入 ${state.tasks.length} 个任务与 ${verifiedBlobs} 个校验指针，当前主控：${conductor.agentName}`);
    db.exec('COMMIT;');

    return {
      ok: true,
      bundleDir,
      importedAt: nowIso(),
      conductor,
      verifiedBlobs,
      counts: {
        agents: state.agents.length,
        tasks: state.tasks.length,
        checkpoints: (state.checkpoints || []).length,
        collabJobs: (state.collabJobs || []).length,
      },
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function handoffConductor(options = {}) {
  let conductor = getMeta('conductor');
  if (options.newConductorId) {
    const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(options.newConductorId);
    if (!row) throw Object.assign(new Error('目标主控 Agent 不存在'), { status: 404 });
    conductor = { connected: true, agentId: row.id, agentName: row.name, connectedAt: nowTime() };
    setMeta('conductor', conductor);
    addAudit('主控更换', `主控已切换为 ${row.name} 并触发 .agentpool/ 迁移导出`);
  }
  const bundle = exportBundle({
    ...options,
    nextConductor: options.nextConductor || conductor?.agentName,
  });
  return { ok: true, conductor, bundle };
}
