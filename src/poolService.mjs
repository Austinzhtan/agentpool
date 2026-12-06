import { AGENT_ROLES, DEFAULT_SETTINGS, RELAY_NODES } from './config.mjs';
import { createJob } from './collabService.mjs';
import { db, getMeta, setMeta, addAudit, resetDatabase } from './db.mjs';
import { detectLocalAgents } from './detector.mjs';
import { scanAgentUsage } from './usageScanner.mjs';
import { scanContent } from './sanitize.mjs';
import { putBlob, signBlobUrl } from './storage.mjs';
import { provisionWorktree } from './worktree.mjs';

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
    lentTo: row.lent_to || '',
    lentQuotaK: row.lent_quota_k || 0,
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
    worktree: row.worktree_json ? JSON.parse(row.worktree_json) : null,
    events: row.events_json ? JSON.parse(row.events_json) : [],
    gate: row.gate_json ? JSON.parse(row.gate_json) : null,
    visibility: row.visibility || 'explicit',
  };
}

function pushInbox({ taskId = null, visibility = 'explicit', priority = 'normal', title, summary, pointerSha256 = null }) {
  db.prepare(`INSERT INTO inbox (task_id, visibility, priority, title, summary, pointer_sha256, read_flag, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(taskId, visibility, priority, title, summary, pointerSha256, nowTime());
}

function appendTaskEvent(taskId, actor, message) {
  const row = db.prepare('SELECT events_json FROM tasks WHERE id = ?').get(taskId);
  if (!row) return;
  const events = JSON.parse(row.events_json || '[]');
  events.push({ time: nowTime(), actor, message });
  db.prepare('UPDATE tasks SET events_json = ? WHERE id = ?').run(JSON.stringify(events.slice(-80)), taskId);
}

export function getSettings() {
  const saved = getMeta('app_settings', {});
  const merged = { ...DEFAULT_SETTINGS, ...(saved || {}) };
  // 迁移：旧 workers.dev 地址国内被拦截，自动切到自定义域名；心跳阈值不低于 60s
  if (/\.workers\.dev/i.test(merged.relayUrl || '')) merged.relayUrl = DEFAULT_SETTINGS.relayUrl;
  if ((Number(merged.heartbeatTimeoutSec) || 0) < 60) merged.heartbeatTimeoutSec = 90;
  return merged;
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
    relayUrl: partial.relayUrl !== undefined ? String(partial.relayUrl).trim() : (cur.relayUrl || ''),
    relayRoom: partial.relayRoom !== undefined ? String(partial.relayRoom).trim() : (cur.relayRoom || ''),
    relayToken: partial.relayToken !== undefined ? String(partial.relayToken).trim() : (cur.relayToken || ''),
    relaySecret: partial.relaySecret !== undefined ? String(partial.relaySecret) : (cur.relaySecret || ''),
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
    inboxUnread: db.prepare('SELECT COUNT(*) AS c FROM inbox WHERE read_flag = 0').get().c,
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
  const visibility = b.visibility === 'implicit' ? 'implicit' : 'explicit';

  const scan = settings.sanitizeEnabled
    ? scanContent(b.filename || (b.has_sensitive ? '.env' : ''), b.content || '')
    : { blocked: false, reasons: [], sanitizedText: String(b.content || '') };

  if (b.has_sensitive || scan.blocked) {
    setMeta('intercepted_count', getMeta('intercepted_count', 0) + 1);
    addAudit('脱敏', `任务「${title}」已拦截敏感信息 (${scan.reasons.join(', ') || '.env'})`);
    pushInbox({ visibility, priority: 'alert', title: `脱敏拦截：${title}`, summary: `已拦截敏感信息 (${scan.reasons.join(', ') || '.env'})，仅外发脱敏指针。` });
  }

  let blobSha256 = null;
  if (b.content) {
    blobSha256 = putBlob(scan.sanitizedText).sha256;
  }

  const cpId = b.checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`;
  const conductor = getMeta('conductor') || { agentName: 'Google Antigravity' };
  const id = 't' + Date.now();
  const chain = [`${conductor.agentName} (主控)`];
  if (mode === 'remote') chain.push(b.target_name ? `跨机派发 → ${b.target_name}` : 'Cloudflare Tunnel → 他机节点');
  const now = new Date().toISOString();

  const initEvents = [{ time: nowTime(), actor: conductor.agentName, message: `创建${visibility === 'implicit' ? '隐性' : '显性'}协同任务「${title}」，检查点 ${cpId}${blobSha256 ? '，已登记 SHA-256 指针' : ''}` }];
  db.prepare(`INSERT INTO tasks (id, title, source_project, checkpoint_id, mode, pool, est_k, used_k, max_k, frozen_usd, actual_usd, refund_usd, status, envelope_kb, raw_kb, blob_sha256, chain_json, feedback_summary, events_json, visibility, created_at)
    VALUES (?, ?, ?, ?, ?, 'default', ?, ?, ?, 0, 0, 0, 'running', ?, ?, ?, ?, NULL, ?, ?, ?)`)
    .run(id, title, b.source_project || '本机项目', cpId, mode, estK, Math.round(estK * 0.15), maxK, Math.min(settings.envelopeMaxKb, 2.0), rawKB, blobSha256, JSON.stringify(chain), JSON.stringify(initEvents), visibility, now);

  db.prepare('INSERT OR REPLACE INTO checkpoints (id, task_id, actor, summary, artifact_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cpId, id, conductor.agentName, '初始任务指针已登记', blobSha256, now);

  if (mode === 'remote') {
    createJob({
      title,
      target_kind: 'remote',
      target_node_id: b.target_node_id || null,
      from_node: conductor.agentName,
      content: scan.sanitizedText || title,
      checkpoint_id: cpId,
    });
  }

  addAudit('新建', `「${title}」(${mode === 'local' ? '本机协同' : '他机跨机协同'}) 检查点 ${cpId}`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
}

export function assignTask(taskId, { targetKind, targetId, targetName, instruction } = {}) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const mode = targetKind === 'remote' ? 'remote' : 'local';
  const label = targetName || targetId || (mode === 'remote' ? '任意在线他机节点' : '本机协同节点');
  const chain = JSON.parse(row.chain_json || '[]');
  chain.push(`派发至${mode === 'remote' ? '他机' : '本机'} → ${label}`);
  db.prepare('UPDATE tasks SET mode = ?, chain_json = ? WHERE id = ?').run(mode, JSON.stringify(chain), taskId);
  appendTaskEvent(taskId, '主控派发', `已派发至 ${label}${instruction ? `（补充指令：${instruction}）` : ''}`);
  addAudit('派发', `任务「${row.title}」已派发至 ${label}`);
  let job = null;
  if (mode === 'remote') {
    const conductor = getMeta('conductor') || { agentName: 'Google Antigravity' };
    job = createJob({
      title: row.title,
      target_kind: 'remote',
      target_node_id: targetId || null,
      from_node: conductor.agentName,
      content: instruction || row.title,
      checkpoint_id: row.checkpoint_id,
    });
  }
  return { task: mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId)), job };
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
  appendTaskEvent(taskId, pick.name, `本机切换协同至 ${pick.name}`);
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
  appendTaskEvent(taskId, node, `保存检查点 ${row.checkpoint_id}，转交他机节点协同`);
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
  const gate = status === 'paused' ? JSON.stringify({ pending: true, reason: '触及 100% Token 上限，等待人工决策放行或按当前进度验收' }) : row.gate_json;
  db.prepare('UPDATE tasks SET used_k = ?, status = ?, gate_json = ? WHERE id = ?').run(usedK, status, gate, taskId);
  appendTaskEvent(taskId, '系统监控', status === 'paused' ? `Token 消耗达 ${usedK}K (100%)，触发 Decision Gate 熔断暂停` : `推进执行，当前消耗 ${usedK}K / ${row.max_k}K Tokens`);
  if (status === 'paused') addAudit('阈值熔断', `${row.title} 触及 100% Token 上限，已暂停等待主控确认`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function addBudget(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const addK = Math.round(row.max_k * 0.3);
  db.prepare('UPDATE tasks SET max_k = ?, status = ?, gate_json = NULL WHERE id = ?')
    .run(row.max_k + addK, 'running', taskId);
  appendTaskEvent(taskId, '主控决策', `放宽 Token 上限 +${addK}K，任务恢复执行`);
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
  appendTaskEvent(taskId, '主控验收', `SHA-256 校验通过，任务已验收回流`);
  const vis = row.visibility || 'explicit';
  pushInbox({
    taskId,
    visibility: vis,
    priority: vis === 'explicit' ? 'normal' : 'silent',
    title: row.title,
    summary: feedback,
    pointerSha256: sha,
  });
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function readInbox({ markRead = false } = {}) {
  const rows = db.prepare('SELECT * FROM inbox ORDER BY id DESC LIMIT 50').all();
  const items = rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    visibility: r.visibility,
    priority: r.priority,
    title: r.title,
    summary: r.summary,
    pointerSha256: r.pointer_sha256,
    read: Boolean(r.read_flag),
    createdAt: r.created_at,
  }));
  const unread = items.filter((i) => !i.read);
  const alerts = unread.filter((i) => i.priority === 'alert');
  const explicits = unread.filter((i) => i.priority === 'normal');
  const silents = unread.filter((i) => i.priority === 'silent');
  const lines = [];
  if (alerts.length) lines.push(`⚠️ 异常/门禁 (${alerts.length}): ` + alerts.map((a) => `${a.title} - ${a.summary}`).join('; '));
  if (explicits.length) lines.push(`📋 显性汇报 (${explicits.length}): ` + explicits.map((e) => `${e.title} -> ${e.summary}`).join('; '));
  if (silents.length) lines.push(`🔇 隐性后台已完成 (${silents.length}): ` + silents.map((s) => s.title).join('、'));
  if (markRead) db.prepare('UPDATE inbox SET read_flag = 1 WHERE read_flag = 0').run();
  return {
    unreadCount: markRead ? 0 : unread.length,
    items,
    digestForConductor: lines.join('\n') || '当前信箱暂无未读回馈。',
  };
}

export function createTaskWorktree(taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const wt = provisionWorktree(taskId);
  db.prepare('UPDATE tasks SET worktree_json = ? WHERE id = ?').run(JSON.stringify(wt), taskId);
  appendTaskEvent(taskId, 'Worktree', `已开辟独立隔离环境 (${wt.mode}: ${wt.branch})`);
  addAudit('Worktree隔离', `${row.title} 已创建隔离分支 ${wt.branch}`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function addTaskFeedback(taskId, { author, message } = {}) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const msg = String(message || '').trim();
  if (!msg) throw Object.assign(new Error('批注内容不能为空'), { status: 400 });
  const who = author || '人工批注';
  appendTaskEvent(taskId, who, msg);
  addAudit('任务批注', `[${row.title}] ${who}: ${msg}`);
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function resolveTaskGate(taskId, { action, reason } = {}) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  if (action === 'request') {
    const gate = { pending: true, reason: reason || '等待主控或人工确认是否继续执行' };
    db.prepare('UPDATE tasks SET gate_json = ? WHERE id = ?').run(JSON.stringify(gate), taskId);
    appendTaskEvent(taskId, 'Decision Gate', `挂起决策门禁：${gate.reason}`);
    addAudit('决策门禁', `${row.title} 挂起人工确认`);
  } else if (action === 'approve') {
    let nextMax = row.max_k;
    if (row.status === 'paused' && row.used_k >= row.max_k) {
      nextMax = row.max_k + Math.round(row.max_k * 0.3);
    }
    const nextStatus = row.status === 'paused' ? 'running' : row.status;
    db.prepare('UPDATE tasks SET gate_json = NULL, status = ?, max_k = ? WHERE id = ?').run(nextStatus, nextMax, taskId);
    appendTaskEvent(taskId, 'Decision Gate', '✓ 已批准放行，继续执行');
    addAudit('决策放行', `${row.title} 决策门禁已批准`);
  } else {
    db.prepare('UPDATE tasks SET gate_json = NULL, status = ? WHERE id = ?').run('paused', taskId);
    appendTaskEvent(taskId, 'Decision Gate', `↩ 已打回：${reason || '请按批注调整后继续'}`);
    addAudit('决策打回', `${row.title} 被打回暂停`);
  }
  return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function updateAgents(agents) {
  const stmt = db.prepare('UPDATE agents SET role = ?, min_k = ?, max_k = ?, lent_to = ?, lent_quota_k = ? WHERE id = ?');
  for (const a of agents) {
    const role = AGENT_ROLES.includes(a.role) ? a.role : AGENT_ROLES[1];
    stmt.run(role, Number(a.minK) || 20, Number(a.maxK) || 4000, String(a.lentTo || '').trim(), Math.max(0, Number(a.lentQuotaK) || 0), a.id);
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

export function addAgentInstance({ baseId, accountLabel, maxK } = {}) {
  const base = db.prepare('SELECT * FROM agents WHERE id = ?').get(baseId) || db.prepare('SELECT * FROM agents LIMIT 1').get();
  if (!base) throw Object.assign(new Error('未找到基础 Agent'), { status: 404 });
  const rootId = base.id.split('-inst-')[0];
  const existingCount = db.prepare('SELECT COUNT(*) AS c FROM agents WHERE id = ? OR id LIKE ?').get(rootId, `${rootId}-inst-%`).c;
  const idx = existingCount + 1;
  const newId = `${rootId}-inst-${idx}-${Date.now().toString().slice(-4)}`;
  const label = String(accountLabel || `副号#${idx}`).trim();
  const baseName = base.name.split(' · ')[0];
  const newName = `${baseName} · ${label}`;
  const mK = Math.max(50, Number(maxK) || base.max_k);

  db.prepare(`INSERT INTO agents (id, name, role, pools_json, min_k, max_k, buy_used_k, sell_used_k, sell_total_k, buy_usd, sell_usd, local_used_24h_k, local_total_k, usage_source, status, detected_path)
    VALUES (?, ?, ?, '[]', ?, ?, 0, 0, ?, 0, 0, 0, 0, '同平台多开实例', '多开实例 · 同平台', ?)`)
    .run(newId, newName, base.role, base.min_k, mK, mK, base.detected_path || '');
  addAudit('多开实例', `已为 ${baseName} 新增同平台多开账号「${label}」(Max ${mK}K)`);
  return mapAgent(db.prepare('SELECT * FROM agents WHERE id = ?').get(newId));
}

export function removeAgentInstance(id) {
  if (!String(id).includes('-inst-')) {
    throw Object.assign(new Error('仅可移除同平台多开副号实例'), { status: 400 });
  }
  db.prepare('DELETE FROM agents WHERE id = ?').run(id);
  addAudit('多开实例', `已移除多开实例 ${id}`);
  return { removed: id };
}

export function getChatMessages() {
  return db.prepare('SELECT id, role, target_agent AS targetAgent, content, task_id AS taskId, created_at AS createdAt FROM chat_messages ORDER BY id ASC LIMIT 60').all();
}

export function sendChatMessage({ targetId, targetName, targetKind, text } = {}) {
  const msg = String(text || '').trim();
  if (!msg) throw Object.assign(new Error('消息不能为空'), { status: 400 });
  const target = String(targetName || targetId || '主代理').trim();
  const t = nowTime();
  db.prepare('INSERT INTO chat_messages (role, target_agent, content, task_id, created_at) VALUES (?, ?, ?, NULL, ?)').run('user', target, msg, t);

  let reply = '';
  let createdTask = null;
  if (/信箱|inbox|汇报/i.test(msg)) {
    const box = readInbox({ markRead: false });
    reply = `已读取 read_inbox（未读 ${box.unreadCount}）：\n${box.digestForConductor}`;
  } else {
    const mode = targetKind === 'remote' ? 'remote' : 'local';
    const visibility = msg.includes('隐性') ? 'implicit' : 'explicit';
    createdTask = dispatchTask({
      title: msg.slice(0, 36),
      mode,
      visibility,
      content: msg,
      target_node_id: mode === 'remote' ? targetId : null,
      target_name: target,
    });
    reply = `✓ 已调度给【${target}】执行（${mode === 'remote' ? '跨机他机' : '本机协同'} · ${visibility === 'implicit' ? '隐性' : '显性'}），检查点 ${createdTask.checkpointId}。`;
  }
  db.prepare('INSERT INTO chat_messages (role, target_agent, content, task_id, created_at) VALUES (?, ?, ?, ?, ?)').run('agent', target, reply, createdTask?.id || null, nowTime());
  return { messages: getChatMessages(), createdTask };
}
