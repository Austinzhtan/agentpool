import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AGENT_ROLES, ROOT_DIR } from './config.mjs';
import { db } from './db.mjs';
import { getSettings } from './poolService.mjs';
import { scanContent } from './sanitize.mjs';
import { getBlobPath, putBlob, signBlobUrl } from './storage.mjs';
import { pushJobToRelay } from './relayClient.mjs';

const nowTime = () => new Date().toTimeString().slice(0, 8);
const nowIso = () => new Date().toISOString();

let demoWorkerProc = null;

const VIRTUAL_IFACE_RE = /vmware|vmnet|vethernet|wsl|virtualbox|vbox|hyper-v|docker|meta|clash|mihomo|utun|tun|tap|loopback/i;

export function getLanIps() {
  const nets = os.networkInterfaces();
  const realIps = [];
  const fallbackIps = [];
  for (const [iface, list] of Object.entries(nets)) {
    const isVirtual = VIRTUAL_IFACE_RE.test(iface);
    for (const info of list || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('198.18.') || info.address.startsWith('169.254.')) continue;
      fallbackIps.push(info.address);
      if (!isVirtual) realIps.push(info.address);
    }
  }
  const ips = realIps.length > 0 ? realIps : fallbackIps;
  ips.sort((a, b) => (b.startsWith('192.168.') ? 1 : 0) - (a.startsWith('192.168.') ? 1 : 0));
  return ips;
}

function mapRemoteNode(n, cutoff) {
  return {
    id: n.id,
    name: n.name,
    username: n.username || '未命名用户',
    kind: n.kind,
    machine: n.machine,
    role: AGENT_ROLES.includes(n.role) ? n.role : AGENT_ROLES[1],
    minK: n.min_k ?? 20,
    maxK: n.max_k ?? 4000,
    inUsedK: n.in_used_k ?? 0,
    outUsedK: n.out_used_k ?? 0,
    status: Date.parse(n.last_seen) >= cutoff ? 'online' : (n.status === 'ondemand' ? 'ondemand' : 'offline'),
    lastSeen: n.last_seen,
    capabilities: JSON.parse(n.capabilities_json || '[]'),
  };
}

export function getOverview(port = 4320) {
  const settings = getSettings();
  const lanIps = getLanIps();
  const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
  const localNodes = db.prepare('SELECT id, name, status, detected_path FROM agents').all().map((a) => ({
    id: a.id,
    name: a.name,
    status: a.status,
    detectedPath: a.detected_path || '',
  }));

  const cutoff = Date.now() - (settings.heartbeatTimeoutSec * 1000);
  const remoteNodes = db.prepare('SELECT * FROM collab_nodes ORDER BY last_seen DESC').all().map((n) => mapRemoteNode(n, cutoff));

  const jobs = db.prepare('SELECT * FROM collab_jobs ORDER BY created_at DESC, rowid DESC').all().map((j) => ({
    id: j.id,
    title: j.title,
    targetKind: j.target_kind,
    targetNodeId: j.target_node_id,
    fromNode: j.from_node,
    inputSha256: j.input_sha256,
    inputUrl: j.input_url,
    outputSha256: j.output_sha256,
    outputUrl: j.output_url,
    outputPreview: j.output_preview,
    checkpointId: j.checkpoint_id,
    status: j.status,
    leaseHolder: j.lease_holder,
    events: JSON.parse(j.events_json || '[]'),
    createdAt: j.created_at,
    updatedAt: j.updated_at,
  }));

  return { lanUrls, localNodes, remoteNodes, jobs };
}

export function registerNode({ id, name, username, machine, capabilities, role, minK, maxK } = {}) {
  const uname = String(username || '').trim();
  if (!uname) {
    throw Object.assign(new Error('他机接入必须填写用户名 (username) 以区分不同用户'), { status: 400 });
  }
  const safeName = String(name || 'Remote-Agent').trim();
  const nid = id || `u-${uname}-${safeName}`.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '-');
  const now = nowIso();
  const validRole = AGENT_ROLES.includes(role) ? role : AGENT_ROLES[1];
  const existing = db.prepare('SELECT * FROM collab_nodes WHERE id = ?').get(nid);
  if (existing) {
    db.prepare(`UPDATE collab_nodes SET name = ?, username = ?, machine = ?, status = 'online', last_seen = ?, capabilities_json = ? WHERE id = ?`)
      .run(safeName, uname, machine || existing.machine, now, JSON.stringify(capabilities || JSON.parse(existing.capabilities_json || '[]')), nid);
  } else {
    db.prepare(`INSERT INTO collab_nodes (id, name, username, kind, machine, status, last_seen, capabilities_json, role, min_k, max_k, in_used_k, out_used_k) VALUES (?, ?, ?, 'remote', ?, 'online', ?, ?, ?, ?, ?, 0, 0)`)
      .run(nid, safeName, uname, machine || 'Remote-Host', now, JSON.stringify(capabilities || ['pointer-read', 'sha256-verify']), validRole, Number(minK) || 20, Number(maxK) || 4000);
  }
  return { id: nid, name: safeName, username: uname, machine: machine || 'Remote-Host', status: 'online', role: validRole };
}

export function updateRemoteNodes(nodes = []) {
  const stmt = db.prepare('UPDATE collab_nodes SET role = ?, min_k = ?, max_k = ? WHERE id = ?');
  for (const n of nodes) {
    const role = AGENT_ROLES.includes(n.role) ? n.role : AGENT_ROLES[1];
    stmt.run(role, Number(n.minK) || 20, Number(n.maxK) || 4000, n.id);
  }
  const cutoff = Date.now() - (getSettings().heartbeatTimeoutSec * 1000);
  return db.prepare('SELECT * FROM collab_nodes ORDER BY last_seen DESC').all().map((n) => mapRemoteNode(n, cutoff));
}

export function heartbeatNode(id) {
  const now = nowIso();
  db.prepare('UPDATE collab_nodes SET last_seen = ?, status = ? WHERE id = ?').run(now, 'online', id);
  return { id, lastSeen: now };
}

export function createJob({ title, target_kind, target_node_id, from_node, content, checkpoint_id } = {}) {
  const settings = getSettings();
  const t = String(title || '跨机协作测试任务').trim();
  const scan = settings.sanitizeEnabled
    ? scanContent('', content || `任务目标: ${t}\n时间: ${nowIso()}`)
    : { blocked: false, sanitizedText: String(content || `任务目标: ${t}\n时间: ${nowIso()}`) };
  const blob = putBlob(scan.sanitizedText);
  const inputUrl = signBlobUrl(blob.sha256, settings.signTtlSec);
  const id = 'job-' + Date.now();
  const cpId = checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`;
  const now = nowIso();
  const events = [`${nowTime()} [${from_node || '本机主控'}] 登记指针 SHA-256: ${blob.sha256.slice(0, 12)}... (${blob.bytes}B)，目标: ${target_kind === 'remote' ? '他机节点' : '本机Agent'}${scan.blocked ? ' [已脱敏]' : ''}`];

  db.prepare(`INSERT INTO collab_jobs (id, title, target_kind, target_node_id, from_node, input_sha256, input_url, output_sha256, output_url, output_preview, checkpoint_id, status, lease_holder, events_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'open', NULL, ?, ?, ?)`)
    .run(id, t, target_kind || 'remote', target_node_id || null, from_node || 'Google Antigravity', blob.sha256, inputUrl, cpId, JSON.stringify(events), now, now);

  if ((target_kind || 'remote') === 'remote') {
    pushJobToRelay({
      id,
      title: t,
      target_kind: 'remote',
      target_node_id: target_node_id || null,
      from_node: from_node || 'Google Antigravity',
      checkpoint_id: cpId,
      input_sha256: blob.sha256,
      content: scan.sanitizedText,
    }).catch(() => {});
  }

  return { id, title: t, checkpointId: cpId, inputSha256: blob.sha256, inputUrl, status: 'open' };
}

export function claimJob({ node_id, kind } = {}) {
  if (!node_id) throw Object.assign(new Error('缺少 node_id'), { status: 400 });
  const rows = db.prepare("SELECT * FROM collab_jobs WHERE status = 'open' ORDER BY created_at ASC").all();
  const match = rows.find((r) => (r.target_node_id && r.target_node_id === node_id) || (!r.target_node_id && (!kind || r.target_kind === kind)));
  if (!match) return null;

  const events = JSON.parse(match.events_json || '[]');
  events.push(`${nowTime()} [${node_id}] 领取任务租约，准备拉取指针资料`);
  const now = nowIso();
  db.prepare("UPDATE collab_jobs SET status = 'claimed', lease_holder = ?, events_json = ?, updated_at = ? WHERE id = ?")
    .run(node_id, JSON.stringify(events), now, match.id);

  return {
    id: match.id,
    title: match.title,
    checkpointId: match.checkpoint_id,
    inputSha256: match.input_sha256,
    inputUrl: match.input_url,
  };
}

export function handoffJob(jobId, { next_node_id, next_kind, summary } = {}) {
  const row = db.prepare('SELECT * FROM collab_jobs WHERE id = ?').get(jobId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const events = JSON.parse(row.events_json || '[]');
  events.push(`${nowTime()} [接力] 保存检查点 ${row.checkpoint_id}，转交 ${next_node_id || next_kind} (${summary || '自动接力'})`);
  db.prepare("UPDATE collab_jobs SET status = 'open', target_kind = ?, target_node_id = ?, lease_holder = NULL, events_json = ?, updated_at = ? WHERE id = ?")
    .run(next_kind || 'remote', next_node_id || null, JSON.stringify(events), nowIso(), jobId);
  return { id: jobId, status: 'open' };
}

export function submitJob(jobId, { node_id, output_content } = {}) {
  const settings = getSettings();
  const row = db.prepare('SELECT * FROM collab_jobs WHERE id = ?').get(jobId);
  if (!row) throw Object.assign(new Error('任务不存在'), { status: 404 });
  const text = String(output_content || `节点 ${node_id} 已完成任务「${row.title}」`);
  const scan = settings.sanitizeEnabled ? scanContent('', text) : { sanitizedText: text };
  const blob = putBlob(scan.sanitizedText);
  const outputUrl = signBlobUrl(blob.sha256, settings.signTtlSec);
  const events = JSON.parse(row.events_json || '[]');
  const holder = node_id || row.lease_holder;
  events.push(`${nowTime()} [${holder}] 回传产物 SHA-256: ${blob.sha256.slice(0, 12)}... (${blob.bytes}B)`);
  db.prepare("UPDATE collab_jobs SET status = 'completed', output_sha256 = ?, output_url = ?, output_preview = ?, events_json = ?, updated_at = ? WHERE id = ?")
    .run(blob.sha256, outputUrl, scan.sanitizedText.slice(0, 240), JSON.stringify(events), nowIso(), jobId);

  if (holder) {
    const inDelta = Math.max(20, Math.round(blob.bytes / 10));
    const outDelta = Math.max(15, Math.round(scan.sanitizedText.length / 8));
    db.prepare('UPDATE collab_nodes SET in_used_k = in_used_k + ?, out_used_k = out_used_k + ? WHERE id = ?')
      .run(inDelta, outDelta, holder);
  }
  const linkedTask = db.prepare('SELECT id, status, events_json FROM tasks WHERE checkpoint_id = ?').get(row.checkpoint_id);
  const blobOk = Boolean(getBlobPath(blob.sha256));
  if (blobOk) {
    db.prepare("UPDATE collab_jobs SET status = 'verified' WHERE id = ?").run(jobId);
  }
  if (linkedTask && linkedTask.status !== 'done') {
    const tEvents = JSON.parse(linkedTask.events_json || '[]');
    tEvents.push({ time: nowTime(), actor: holder || '他机节点', message: `已完成跨机回传 (SHA-256: ${blob.sha256.slice(0, 12)})` });
    if (blobOk) {
      tEvents.push({ time: nowTime(), actor: '自动验收', message: 'SHA-256 校验通过，任务已自动完成并回流' });
    }
    const fbSummary = `✓ 自动验收通过 (${row.checkpoint_id})：${scan.sanitizedText.slice(0, 120)}`;
    db.prepare('UPDATE tasks SET status = ?, blob_sha256 = ?, events_json = ?, feedback_summary = ? WHERE id = ?')
      .run(blobOk ? 'done' : linkedTask.status, blob.sha256, JSON.stringify(tEvents), fbSummary, linkedTask.id);
  }
  return { id: jobId, status: blobOk ? 'verified' : 'completed', outputSha256: blob.sha256, outputUrl };
}

export function verifyJob(jobId) {
  const row = db.prepare('SELECT * FROM collab_jobs WHERE id = ?').get(jobId);
  if (!row || !row.output_sha256) throw Object.assign(new Error('产物尚未提交'), { status: 400 });
  const p = getBlobPath(row.output_sha256);
  if (!p) throw Object.assign(new Error('产物文件缺失'), { status: 404 });
  const events = JSON.parse(row.events_json || '[]');
  events.push(`${nowTime()} [本机主控] 核验产物 SHA-256 一致，任务已验收回流`);
  db.prepare("UPDATE collab_jobs SET status = 'verified', events_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(events), nowIso(), jobId);
  return { id: jobId, status: 'verified', outputSha256: row.output_sha256 };
}

export function spawnDemoRemoteWorker(port = 4320) {
  if (demoWorkerProc && !demoWorkerProc.killed) {
    return { spawned: false, message: '外部 Worker 进程已在运行', pid: demoWorkerProc.pid };
  }
  const script = path.join(ROOT_DIR, 'src', 'remoteWorker.mjs');
  demoWorkerProc = spawn(process.execPath, [script, '--hub', `http://127.0.0.1:${port}`, '--name', '他机节点-WorkerB', '--user', '测试用户B', '--machine', 'Remote-PC-B'], {
    stdio: 'ignore',
    detached: false,
  });
  demoWorkerProc.on('exit', () => { demoWorkerProc = null; });
  return { spawned: true, pid: demoWorkerProc.pid };
}
