import crypto from 'node:crypto';
import { db } from './db.mjs';
import { getSettings } from './poolService.mjs';

let relayState = {
  connected: false,
  lastSyncAt: null,
  lastError: null,
};
let syncTimer = null;

function deriveKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

export function computeHmac(key, id, checkpointId, payload) {
  return crypto.createHmac('sha256', String(key)).update(`${id}|${checkpointId}|${payload}`).digest('hex');
}

function relayHeaders(s, jsonContent = false) {
  const h = {};
  if (jsonContent) h['Content-Type'] = 'application/json';
  const tok = String(s.relayToken || '').trim();
  if (tok) h['X-Room-Token'] = tok;
  return h;
}

export function encryptText(plain, secret) {
  if (!secret) return String(plain ?? '');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const ct = Buffer.concat([cipher.update(String(plain ?? ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.from(JSON.stringify({
    v: 1,
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  })).toString('base64');
}

export function decryptText(payload, secret) {
  if (!secret || !payload) return String(payload ?? '');
  try {
    const obj = JSON.parse(Buffer.from(String(payload), 'base64').toString('utf8'));
    if (obj?.alg !== 'AES-256-GCM') return String(payload);
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(obj.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(obj.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(obj.ct, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return String(payload ?? '');
  }
}

export function getRelayStatus() {
  const s = getSettings();
  const relayUrl = String(s.relayUrl || '').trim().replace(/\/+$/, '');
  const relayRoom = String(s.relayRoom || '').trim();
  return {
    enabled: Boolean(relayUrl && relayRoom),
    relayUrl,
    relayRoom,
    hasToken: Boolean(s.relayToken),
    e2ee: Boolean(s.relaySecret),
    ...relayState,
  };
}

export async function pushJobToRelay(job) {
  const s = getSettings();
  const base = String(s.relayUrl || '').trim().replace(/\/+$/, '');
  const room = String(s.relayRoom || '').trim();
  if (!base || !room) return null;
  try {
    const encrypted = Boolean(s.relaySecret);
    const payload = encrypted ? encryptText(job.content || '', s.relaySecret) : (job.content || '');
    const hmacKey = String(s.relayToken || s.relaySecret || '').trim();
    const inputHmac = hmacKey ? computeHmac(hmacKey, job.id, job.checkpoint_id, payload) : '';
    const res = await fetch(`${base}/rooms/${encodeURIComponent(room)}/jobs`, {
      method: 'POST',
      headers: relayHeaders(s, true),
      body: JSON.stringify({
        id: job.id,
        title: job.title,
        target_kind: job.target_kind || 'remote',
        target_node_id: job.target_node_id || null,
        from_node: job.from_node || '本机主控',
        checkpoint_id: job.checkpoint_id,
        input_sha256: job.input_sha256 || '',
        input_hmac: inputHmac,
        payload,
        encrypted,
      }),
    });
    const data = await res.json();
    relayState = { connected: res.ok, lastSyncAt: new Date().toISOString(), lastError: res.ok ? null : (data.error || `HTTP ${res.status}`) };
    return data.job || null;
  } catch (err) {
    relayState = { connected: false, lastSyncAt: relayState.lastSyncAt, lastError: err.message || String(err) };
    return null;
  }
}

export async function syncRelayOnce() {
  const s = getSettings();
  const base = String(s.relayUrl || '').trim().replace(/\/+$/, '');
  const room = String(s.relayRoom || '').trim();
  if (!base || !room) {
    relayState = { connected: false, lastSyncAt: null, lastError: null };
    return null;
  }
  try {
    const res = await fetch(`${base}/rooms/${encodeURIComponent(room)}/overview`, { headers: relayHeaders(s, false) });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const upsertNode = db.prepare(`INSERT INTO collab_nodes (id, name, username, kind, machine, status, last_seen, capabilities_json, role, min_k, max_k, in_used_k, out_used_k)
      VALUES (?, ?, ?, 'remote', ?, ?, ?, '["relay","pointer-read"]', ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, machine=excluded.machine, status=excluded.status, last_seen=excluded.last_seen, in_used_k=excluded.in_used_k, out_used_k=excluded.out_used_k`);
    for (const n of data.remoteNodes || []) {
      upsertNode.run(n.id, n.name, n.username || 'Relay用户', n.machine || 'Remote-PC', n.status || 'online', n.lastSeen || new Date().toISOString(), n.role || '本机与他机双向（用于本机+用于他机）', Number(n.minK) || 20, Number(n.maxK) || 4000, Number(n.inUsedK) || 0, Number(n.outUsedK) || 0);
    }

    for (const j of data.jobs || []) {
      if ((j.status === 'completed' || j.status === 'verified') && j.checkpointId) {
        const task = db.prepare('SELECT id, status, blob_sha256, events_json, feedback_summary FROM tasks WHERE checkpoint_id = ?').get(j.checkpointId);
        if (task && task.status !== 'done') {
          const rawOut = String(j.outputContent || '');
          const shaOk = rawOut.trim().length > 0 && Boolean(j.outputSha256) && crypto.createHash('sha256').update(rawOut).digest('hex') === j.outputSha256;
          if (!shaOk) continue;
          const outText = j.encrypted && s.relaySecret ? decryptText(j.outputContent, s.relaySecret) : (j.outputContent || j.outputPreview || '');
          if (!String(outText).trim()) continue;
          const fb = `✓ Relay 自动验收通过 (${j.checkpointId})：${String(outText).slice(0, 120)}`;
          const events = JSON.parse(task.events_json || '[]');
          events.push({ time: new Date().toTimeString().slice(0, 8), actor: j.leaseHolder || 'Relay他机', message: `已通过 Relay 回传产物 (SHA-256: ${String(j.outputSha256 || '').slice(0, 12)})` });
          events.push({ time: new Date().toTimeString().slice(0, 8), actor: '自动验收', message: 'Relay 回传 SHA-256 校验通过，任务已自动完成' });
          db.prepare('UPDATE tasks SET status = ?, blob_sha256 = ?, events_json = ?, feedback_summary = ? WHERE id = ?')
            .run('done', j.outputSha256 || task.blob_sha256, JSON.stringify(events), fb, task.id);
          db.prepare('INSERT INTO chat_messages (role, target_agent, content, task_id, created_at) VALUES (?, ?, ?, ?, ?)')
            .run('agent', j.leaseHolder || 'Relay他机', `✓ [${j.checkpointId}] 他机已完成并返回结果：\n${String(outText).slice(0, 1500)}`, task.id, new Date().toTimeString().slice(0, 8));
        }
      }
    }

    relayState = { connected: true, lastSyncAt: new Date().toISOString(), lastError: null };
    return data;
  } catch (err) {
    relayState = { connected: false, lastSyncAt: relayState.lastSyncAt, lastError: err.message || String(err) };
    return null;
  }
}

export function startRelaySync(intervalMs = 2500) {
  if (syncTimer) return;
  syncTimer = setInterval(() => { syncRelayOnce().catch(() => {}); }, intervalMs);
  syncTimer.unref?.();
}
