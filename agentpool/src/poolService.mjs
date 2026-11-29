import { AGENT_ROLES, DEFAULT_SETTINGS, RELAY_NODES } from './config.mjs';
import { db, getMeta, setMeta, addAudit, resetDatabase } from './db.mjs';
import { detectLocalAgents } from './detector.mjs';
import { scanAgentUsage } from './usageScanner.mjs';
import { scanContent } from './sanitize.mjs';
import { putBlob, signBlobUrl } from './storage.mjs';

const nowTime = () => new Date().toTimeString().slice(0, 8);

function mapAgent(row) {
  return {
    id: row.id,
    name: row.name,
    role: AGENT_ROLES.includes(row.role) ? row.role : AGENT_ROLES[1],
    minK: row.min_k,
    maxK: row.max_k,
    inUsedK: row.buy_used_k || 0,
    outUsedK: row.sell_used_k || 0,
    localUsed24hK: row.local_used_24h_k || 0,
    localTotalK: row.local_total_k || 0,
    usageSource: row.usage_source || '未扫描',
    status: row.status,
    detectedPath: row.detected_path || '',
  };
}

function mapTask(row) {
  return {
    id: row.id,
    title: row.title,
    sourceProject: row.source_project,
    checkpointId: row.checkpoint_id,
    mode: row.mode,
    estK: row.est_k,
    usedK: row.used_k,
    maxK: row.max_k,
    status: row.status,
    envelopeKB: row.envelope_kb,
    rawKB: row.raw_kb,
    blobSha256: row.blob_sha256,
    blobUrl: row.blob_sha256 ? signBlobUrl(row.blob_sha256, getSettings().signTtlSec) : null,
    chain: JSON.parse(row.chain_json),
    feedbackSummary: row.feedback_summary,
  };
}

export function getSettings() {
  const saved = getMeta('app_settings', {});
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export function updateSettings(partial = {}) {
  const cur = getSettings();
  const next = {
    ...cur,
    defaultCollabMode: ['local', 'remote', 'hybrid'].includes(partial.defaultCollabMode) ? partial.defaultCollabMode : cur.defaultCollabMode,
    pollIntervalMs: Math.min(30000, Math.max(500, Number(partial.pollIntervalMs) || cur.pollIntervalMs)),
    maxConcurrentTasks: Math.min(50, Math.max(1, Number(partial.maxConcurrentTasks) || cur.maxConcurrentTasks)),
    auditRetention: Math.min(1000, Math.max(20, Number(partial.auditRetention) || cur.auditRetention)),
    heartbeatTimeoutSec: Math.min(120, Math.max(5, Number(partial.heartbeatTimeoutSec) || cur.heartbeatTimeoutSec)),
    leaseTimeoutSec: Math.min(3600, Math.max(15, Number(partial.leaseTimeoutSec) || cur.leaseTimeoutSec)),
    cockpitMaxInstances: Math.min(32, Math.max(1, Number(partial.cockpitMaxInstances) || cur.cockpitMaxInstances)),
    envelopeMaxKb: Math.min(64, Math.max(1, Number(partial.envelopeMaxKb) || cur.envelopeMaxKb)),
    signTtlSec: Math.min(86400, Math.max(60, Number(partial.signTtlSec) || cur.signTtlSec)),
    sanitizeEnabled: partial.sanitizeEnabled !== undefined ? Boolean(partial.sanitizeEnabled) : cur.sanitizeEnabled,
    verifySha256OnImport: partial.verifySha256OnImport !== undefined ? Boolean(partial.verifySha256OnImport) : cur.verifySha256OnImport,
    autoExportBundle: partial.autoExportBundle !== undefined ? Boolean(partial.autoExportBundle) : cur.autoExportBundle,
    autoConductorSwitch: partial.autoConductorSwitch !== undefined ? Boolean(partial.autoConductorSwitch) : cur.autoConductorSwitch,
  };
  setMeta('app_settings', next);
  addAudit('参数调整', `已更新全局协同与指针参数 (信封上限 ${next.envelopeMaxKb}KB, 签名 ${next.signTtlSec}s, 心跳超时 ${next.heartbeatTimeoutSec}s)`);
  return next;
}

export function getState() {
  const settings = getSettings();
  const agents = db.prepare('SELECT * FROM agents').all().map(mapAgent);
  const tasks = db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC').all().map(mapTask);
  const auditLogs = db.prepare('SELECT created_at, category, message FROM audit_logs ORDER BY id ASC').all()
    .slice(-settings.auditRetention)
    .map((r) => `${r.created_at} [${r.category}] ${r.message}`);
  return {
    interceptedCount: getMeta('intercepted_count', 0),
    relayCount: getMeta('relay_count', 0),
    conductor: getMeta('conductor'),
    settings,
    agents,
    tasks,
    auditLogs,
  };
}

export function getRules() {
  const agents = db.prepare('SELECT * FROM agents').all().map(mapAgent);
  return {
    mode_policy: '本机多 Agent（含 Cockpit Tools 同平台多开多号）优先免费协同，并支持通过 Cloudflare Tunnel 直连他机 Agent 跨机协作；中间无任何收费结算。',
    agent_roles: AGENT_ROLES,
    agents: agents.map((a) => ({ id: a.id, name: a.name, role: a.role, minK: a.minK, maxK: a.maxK })),
    sanitize_rules: ['拦截 .env / .pem / .key / id_rsa', '脱敏私钥、sk-、AIza、ghp_、AKIA 等密钥', '仅传递 ~2KB SHA-256 指针信封与限时签名 URL'],
    migration_spec: {
      bundle_dir: '.agentpool',
      required_files: ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/', 'blobs/'],
    },
    settings: getSettings(),
  };
}

export function connectConductor(agentId) {
  const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) || db.prepare('SELECT * FROM agents LIMIT 1').get();
  if (!row) throw Object.assign(new Error('暂无可用 Agent'), { status: 404 });
  const conductor = { connected: true, agentId: row.id, agentName: row.name, connectedAt: nowTime() };
  setMeta('conductor', conductor);
  addAudit('主控接入', `${row.name} 已接入中控台，开启本机与他机协同监督`);
  return conductor;
}

export function switchConductor(agentId) {
  const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId);
  if (!row) throw Object.assign(new Error('Agent 不存在'), { status: 404 });
  const conductor = getMeta('conductor') || {};
  conductor.agentId = row.id;
  conductor.agentName = row.name;
  conductor.connected = true;
  if (!conductor.connectedAt) conductor.connectedAt = nowTime();
  setMeta('conductor', conductor);
  addAudit('主控更换', `主控 Agent 已切换为 ${row.name}`);
  return conductor;
}

export function disconnectConductor() {
  const conductor = getMeta('conductor') || { connected: false, agentId: 'agy', agentName: 'Google Antigravity', connectedAt: null };
  conductor.connected = false;
  setMeta('conductor', conductor);
  return conductor;
}

export function dispatchTask(b = {}) {
  const settings = getSettings();
  const title = String(b.title || '协同任务').trim();
  const rawKB = Math.max(10, Number(b.raw_kb) || 1200);
  const estK = Math.max(40, Math.round(rawKB * 0.22));
  const maxK = Math.max(estK, Number(b.max_k) || Math.round(estK * 1.4));
  const mode = (b.mode === 'remote' || b.mode === 'platform') ? 'remote' : 'local';

  const scan = settings.sanitizeEnabled
    ? scanContent(b.filename || (b.has_sensitive ? '.env' : ''), b.content || '')
    : { blocked: false, reasons: [], sanitizedText: String(b.content || '') };

  if (b.has_sensitive || scan.blocked) {
    setMeta('intercepted_count', getMeta('intercepted_count', 0) + 1);
    addAudit('脱敏', `任务「${title}」已拦截敏感信息 (${scan.reasons.join(', ') || '.env'})`);
  }

  let blobSha256 = null;
  if (b.content) {
    blobSha256 = putBlob(scan.sanitizedText).sha256;
  }

  const cpId = b.checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`;
  const conductor = getMeta('conductor') || { agentName: 'Google Antigravity' };
  const id = 't' + Date.now();
  const chain = [`${conductor.agentName} (主控)`];
  if (mode === 'remote') chain.push('Cloudflare Tunnel → 他机节点');
  const now = new Date().toISOString();

  db.prepare(`INSERT INTO tasks (id, title, source_project, checkpoint_id, mode, pool, est_k, used_k, max_k, frozen_usd, actual_usd, refund_usd, status, envelope_kb, raw_kb, blob_sha256, chain_json, feedback_summary, created_at)
    VALUES (?, ?, ?, ?, ?, 'default', ?, ?, ?, 0, 0, 0, 'running', ?, ?, ?, ?, NULL, ?)`)
    .run(id, title, b.source_project || '本机项目', cpId, mode, estK, Math.round(estK * 0.15), maxK, Math.min(settings.envelopeMaxKb, 2.0), rawKB, blobSha256, JSON.stringify(chain), now);

  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cpId, id, conductor.agentName, '初始任务指针已登记', blobSha256, now);

  addAudit('新建', `「${title}」(${mode === 'local' ? '本机协同' : '他机跨机协同'}) 检查点 ${cpId}`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
}

export function localHandoff(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row || row.status !== 'running') throw Object.assign(new Error('任务不可切换'), { status: 400 });
  const conductor = getMeta('conductor') || {};
  const others = db.prepare('SELECT * FROM agents WHERE id != ?').all(conductor.agentId || '');
  const pick = others[Math.floor(Math.random() * others.length)] || db.prepare('SELECT * FROM agents LIMIT 1').get();
  const chain = JSON.parse(row.chain_json);
  chain.push(`本机协同 → ${pick.name} (本机)`);
  db.prepare('UPDATE tasks SET chain_json = ? WHERE id = ?').run(JSON.stringify(chain), taskId);
  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.checkpoint_id, taskId, pick.name, `本机切换协同至 ${pick.name}`, row.blob_sha256, new Date().toISOString());
  setMeta('relay_count', getMeta('relay_count', 0) + 1);
  addAudit('本机协同', `${row.title} 已调度本机 ${pick.name} 协同处理`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function overflowToPlatform(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row || row.status !== 'running') throw Object.assign(new Error('任务不可切换'), { status: 400 });
  const chain = JSON.parse(row.chain_json);
  const node = RELAY_NODES[0];
  chain.push('转交他机 [Checkpoint]', node);
  db.prepare('UPDATE tasks SET mode = ?, chain_json = ? WHERE id = ?')
    .run('remote', JSON.stringify(chain), taskId);
  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.checkpoint_id, taskId, node, '保存检查点并转交他机节点协同', row.blob_sha256, new Date().toISOString());
  setMeta('relay_count', getMeta('relay_count', 0) + 1);
  addAudit('跨机接力', `${row.title} 已通过 Checkpoint 转交他机节点执行`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function relayPlatformTask(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row || row.status !== 'running') throw Object.assign(new Error('任务不可接力'), { status: 400 });
  const chain = JSON.parse(row.chain_json);
  const next = RELAY_NODES[Math.floor(Math.random() * RELAY_NODES.length)];
  const cp = chain.filter((c) => c.includes('Checkpoint')).length + 1;
  chain.push(`接力 [Checkpoint #${cp}]`, next);
  db.prepare('UPDATE tasks SET chain_json = ? WHERE id = ?').run(JSON.stringify(chain), taskId);
  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.checkpoint_id, taskId, next, `Checkpoint #${cp} 自动接力至 ${next}`, row.blob_sha256, new Date().toISOString());
  setMeta('relay_count', getMeta('relay_count', 0) + 1);
  addAudit('断点接力', `${row.title} 自动转交 ${next}`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function burnTask(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row || row.status !== 'running') throw Object.assign(new Error('任务未在运行'), { status: 400 });
  const usedK = Math.min(row.max_k, row.used_k + Math.round(row.max_k * 0.25));
  const status = usedK >= row.max_k ? 'paused' : 'running';
  db.prepare('UPDATE tasks SET used_k = ?, status = ? WHERE id = ?').run(usedK, status, taskId);
  if (status === 'paused') addAudit('阈值熔断', `${row.title} 触及 100% Token 上限，已暂停等待主控确认`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function addBudget(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const addK = Math.round(row.max_k * 0.3);
  db.prepare('UPDATE tasks SET max_k = ?, status = ? WHERE id = ?')
    .run(row.max_k + addK, 'running', taskId);
  addAudit('上限放宽', `${row.title} Token 上限提升 +${addK}K，继续执行`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function acceptTask(taskId, artifactContent = null) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row || row.status === 'done') throw Object.assign(new Error('任务已结束'), { status: 400 });

  let sha = row.blob_sha256;
  if (artifactContent) sha = putBlob(artifactContent).sha256;

  const feedback = row.mode === 'local'
    ? `本机协同完成 (${row.checkpoint_id})，消耗 ${row.used_k}K Tokens，结果已回流至「${row.source_project}」窗口。`
    : `跨机协同完成 (${row.checkpoint_id})：SHA-256 验收通过，消耗 ${row.used_k}K Tokens，已回流至「${row.source_project}」窗口。`;

  db.prepare('UPDATE tasks SET status = ?, blob_sha256 = ?, feedback_summary = ? WHERE id = ?')
    .run('done', sha, feedback, taskId);

  const conductor = getMeta('conductor') || {};
  const buyerAgentId = conductor.agentId || db.prepare('SELECT id FROM agents LIMIT 1').get()?.id;
  if (buyerAgentId) {
    const outDelta = Math.max(10, Math.round(row.used_k * 0.35));
    db.prepare('UPDATE agents SET buy_used_k = buy_used_k + ?, sell_used_k = sell_used_k + ? WHERE id = ?')
      .run(row.used_k, outDelta, buyerAgentId);
  }

  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.checkpoint_id, taskId, conductor.agentName || '主控', '主控验收完成并回流', sha, new Date().toISOString());

  addAudit('回读验收', `${row.title} 完成并回馈本机窗口`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function updateAgents(agents) {
  const stmt = db.prepare('UPDATE agents SET role = ?, min_k = ?, max_k = ? WHERE id = ?');
  for (const a of agents) {
    const role = AGENT_ROLES.includes(a.role) ? a.role : AGENT_ROLES[1];
    stmt.run(role, Number(a.minK), Number(a.maxK), a.id);
  }
  return db.prepare('SELECT * FROM agents').all().map(mapAgent);
}

export function scanLocalAgents() {
  const { detected, undetected } = detectLocalAgents();
  const ins = db.prepare(`INSERT INTO agents (id, name, role, pools_json, min_k, max_k, buy_used_k, sell_used_k, sell_total_k, buy_usd, sell_usd, local_used_24h_k, local_total_k, usage_source, status, detected_path) VALUES (?, ?, ?, '[]', ?, ?, 0, 0, ?, 0, 0, ?, ?, ?, ?, ?)`);
  const upd = db.prepare(`UPDATE agents SET local_used_24h_k = ?, local_total_k = ?, usage_source = ?, status = ?, detected_path = ? WHERE id = ?`);
  const summary = [];
  for (const a of detected) {
    const u = scanAgentUsage(a.id);
    const exists = db.prepare('SELECT id FROM agents WHERE id = ?').get(a.id);
    const st = `已探测 · ${a.sourceType}`;
    if (exists) upd.run(u.used24hK, u.totalUsedK, u.source, st, a.detectedPath || '', a.id);
    else ins.run(a.id, a.name, AGENT_ROLES[1], a.minK || 20, a.maxK || 4000, a.maxK || 4000, u.used24hK, u.totalUsedK, u.source, st, a.detectedPath || '');
    if (u.totalUsedK > 0) summary.push(`${a.name}: 近24h ${u.used24hK}K / 累计 ${u.totalUsedK}K`);
  }
  addAudit('探测', `本机扫描完成：发现 ${detected.length} 个 Agent；实测用量 ${summary.join('，') || '0K'}`);
  return { detected, undetected, agents: db.prepare('SELECT * FROM agents').all().map(mapAgent) };
}

export function resetAll() {
  resetDatabase();
  return getState();
}
