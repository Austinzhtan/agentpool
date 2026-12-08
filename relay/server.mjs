import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';

const PORT = Number(process.env.PORT || 4330);
const HOST = process.env.HOST || '0.0.0.0';
const LEASE_TIMEOUT_MS = Number(process.env.LEASE_TIMEOUT_MS || 300000);
const rooms = new Map();

function reclaimExpiredLeases(jobs, nowMs, nowIso) {
  let changed = false;
  for (const j of jobs) {
    if (j.status === 'claimed' && nowMs - Date.parse(j.claimedAt || j.updatedAt) >= LEASE_TIMEOUT_MS) {
      j.status = 'open';
      j.leaseHolder = null;
      j.claimedAt = null;
      j.updatedAt = nowIso;
      changed = true;
    }
  }
  return changed;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Room-Token',
};

function getRoom(roomId) {
  const key = String(roomId || 'default').trim() || 'default';
  if (!rooms.has(key)) rooms.set(key, { token: '', nodes: new Map(), jobs: [] });
  return rooms.get(key);
}

function extractToken(req, url) {
  const h = req.headers['x-room-token'];
  if (h) return String(h).trim();
  const auth = String(req.headers['authorization'] || '');
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return String(url.searchParams.get('token') || '').trim();
}

function verifyHmacSha256(key, msg, hex) {
  if (!key || !hex) return false;
  const expected = crypto.createHmac('sha256', String(key)).update(msg).digest('hex');
  return expected === String(hex).trim().toLowerCase();
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS,
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    return res.end();
  }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  try {
    if (req.method === 'GET' && (p === '/console' || p === '/')) {
      const html = fs.readFileSync(new URL('../remote/console.html', import.meta.url), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      return res.end(html);
    }
    if (req.method === 'GET' && p === '/health') {
      return sendJson(res, 200, { ok: true, service: 'agentpool-relay', rooms: rooms.size });
    }

    const m = p.match(/^\/rooms\/([^/]+)(\/.*)$/);
    if (!m) return sendJson(res, 404, { ok: false, error: 'Not found' });
    const roomId = decodeURIComponent(m[1]);
    const sub = m[2];
    const room = getRoom(roomId);
    const reqToken = extractToken(req, url);
    if (!room.token && reqToken) room.token = reqToken;
    if (room.token && reqToken !== room.token) {
      return sendJson(res, 401, { ok: false, error: '无效或缺失房间令牌 (X-Room-Token)' });
    }
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const cutoff = nowMs - 90000;

    if (req.method === 'GET' && sub === '/overview') {
      reclaimExpiredLeases(room.jobs, nowMs, now);
      const remoteNodes = Array.from(room.nodes.values()).map((n) => ({
        ...n,
        status: Date.parse(n.lastSeen) >= cutoff ? 'online' : (n.mode === 'ondemand' ? 'ondemand' : 'offline'),
      }));
      return sendJson(res, 200, { ok: true, room: roomId, remoteNodes, jobs: room.jobs });
    }

    if (req.method === 'POST' && sub === '/nodes/register') {
      const b = await readBody(req);
      const username = String(b.username || '').trim();
      if (!username) return sendJson(res, 400, { ok: false, error: '缺少 username' });
      const name = String(b.name || 'WorkBuddy').trim();
      const id = b.id || `u-${username.replace(/[^a-zA-Z0-9_-]/g, '')}-${name.replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 48);
      const prev = room.nodes.get(id);
      const node = {
        id,
        name,
        username,
        kind: 'remote',
        machine: b.machine || prev?.machine || 'Remote-PC',
        role: b.role || prev?.role || '本机与他机双向（用于本机+用于他机）',
        mode: b.mode === 'ondemand' ? 'ondemand' : (prev?.mode || 'resident'),
        minK: Number(b.minK) || prev?.minK || 20,
        maxK: Number(b.maxK) || prev?.maxK || 4000,
        inUsedK: prev?.inUsedK || 0,
        outUsedK: prev?.outUsedK || 0,
        status: 'online',
        lastSeen: now,
      };
      room.nodes.set(id, node);
      return sendJson(res, 200, { ok: true, node });
    }

    const mHb = sub.match(/^\/nodes\/([^/]+)\/heartbeat$/);
    if (req.method === 'POST' && mHb) {
      const node = room.nodes.get(decodeURIComponent(mHb[1]));
      if (node) {
        node.lastSeen = now;
        node.status = 'online';
      }
      return sendJson(res, 200, { ok: true, lastSeen: now });
    }

    if (req.method === 'POST' && sub === '/nodes/config') {
      const b = await readBody(req);
      for (const item of b.nodes || []) {
        const node = room.nodes.get(item.id);
        if (node) {
          if (item.role) node.role = item.role;
          if (item.minK != null) node.minK = Number(item.minK) || 20;
          if (item.maxK != null) node.maxK = Number(item.maxK) || 4000;
        }
      }
      return sendJson(res, 200, { ok: true, remoteNodes: Array.from(room.nodes.values()) });
    }

    if (req.method === 'POST' && sub === '/jobs') {
      const b = await readBody(req);
      const id = b.id || 'job-' + Date.now();
      const checkpointId = b.checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`;
      const rawPayload = b.payload || b.content || '';
      const hmac = String(b.input_hmac || '').trim();
      if (room.token && hmac && !verifyHmacSha256(room.token, `${id}|${checkpointId}|${rawPayload}`, hmac)) {
        return sendJson(res, 403, { ok: false, error: 'input_hmac 签名校验失败' });
      }
      const job = {
        id,
        title: String(b.title || '跨机协作任务'),
        targetKind: b.target_kind || 'remote',
        targetNodeId: b.target_node_id || null,
        fromNode: b.from_node || '本机主控',
        checkpointId,
        inputSha256: b.input_sha256 || '',
        inputHmac: hmac,
        hmacVerified: Boolean(room.token && hmac),
        payload: rawPayload,
        estK: Math.max(1, Math.ceil(String(rawPayload).length / 4000)),
        encrypted: Boolean(b.encrypted),
        status: 'open',
        leaseHolder: null,
        outputSha256: null,
        outputContent: null,
        outputPreview: null,
        createdAt: now,
        updatedAt: now,
      };
      room.jobs.unshift(job);
      if (room.jobs.length > 200) room.jobs.length = 200;
      return sendJson(res, 200, { ok: true, job });
    }

    if (req.method === 'POST' && sub === '/jobs/claim') {
      reclaimExpiredLeases(room.jobs, nowMs, now);
      const b = await readBody(req);
      const nodeId = b.node_id;
      if (!nodeId) return sendJson(res, 400, { ok: false, error: '缺少 node_id' });
      { const nn = room.nodes.get(nodeId); if (nn) { nn.lastSeen = now; nn.status = 'online'; } }
      const nodeMaxK = Number(room.nodes.get(nodeId)?.maxK) || 4000;
      let oversized = null;
      const match = room.jobs.find((j) => {
        if (j.status !== 'open') return false;
        const targetOk = (j.targetNodeId && j.targetNodeId === nodeId) || (!j.targetNodeId && (!b.kind || j.targetKind === b.kind));
        if (!targetOk) return false;
        const estK = j.estK || Math.max(1, Math.ceil(String(j.payload || '').length / 4000));
        if (estK > nodeMaxK) { if (!oversized) oversized = { id: j.id, estK, maxK: nodeMaxK }; return false; }
        return true;
      });
      if (!match) return sendJson(res, 200, oversized ? { ok: true, job: null, skippedOversized: oversized } : { ok: true, job: null });
      match.status = 'claimed';
      match.leaseHolder = nodeId;
      match.claimedAt = now;
      match.updatedAt = now;
      return sendJson(res, 200, { ok: true, job: match });
    }

    const mRel = sub.match(/^\/jobs\/([^/]+)\/release$/);
    if (req.method === 'POST' && mRel) {
      const job = room.jobs.find((j) => j.id === decodeURIComponent(mRel[1]));
      if (!job) return sendJson(res, 404, { ok: false, error: '任务不存在' });
      job.status = 'open';
      job.leaseHolder = null;
      job.claimedAt = null;
      job.updatedAt = now;
      return sendJson(res, 200, { ok: true, job });
    }

    const mSub = sub.match(/^\/jobs\/([^/]+)\/submit$/);
    if (req.method === 'POST' && mSub) {
      const job = room.jobs.find((j) => j.id === decodeURIComponent(mSub[1]));
      if (!job) return sendJson(res, 404, { ok: false, error: '任务不存在' });
      if (job.status === 'completed' || job.status === 'verified') {
        return sendJson(res, 409, { ok: false, error: '任务已完成，禁止重复提交' });
      }
      const b = await readBody(req);
      if (job.leaseHolder && b.node_id && job.leaseHolder !== b.node_id) {
        return sendJson(res, 403, { ok: false, error: '该任务已被其他节点领用' });
      }
      const out = String(b.output_content ?? '');
      if (!out.trim()) {
        return sendJson(res, 400, { ok: false, error: 'output_content 不能为空' });
      }
      const sha = crypto.createHash('sha256').update(out).digest('hex');
      job.status = 'completed';
      job.outputSha256 = sha;
      job.outputContent = out;
      job.outputPreview = out.slice(0, 240);
      job.updatedAt = now;
      const holder = b.node_id || job.leaseHolder;
      if (holder && room.nodes.has(holder)) {
        const node = room.nodes.get(holder);
        node.inUsedK += Math.max(20, Math.round(Buffer.byteLength(out) / 10));
        node.outUsedK += Math.max(15, Math.round(out.length / 8));
      }
      return sendJson(res, 200, { ok: true, job });
    }

    const mVer = sub.match(/^\/jobs\/([^/]+)\/verify$/);
    if (req.method === 'POST' && mVer) {
      const job = room.jobs.find((j) => j.id === decodeURIComponent(mVer[1]));
      if (!job) return sendJson(res, 404, { ok: false, error: '任务不存在' });
      job.status = 'verified';
      job.updatedAt = now;
      return sendJson(res, 200, { ok: true, job });
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message || String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ ok: true, service: 'agentpool-relay', url: `http://${HOST}:${PORT}` }));
});
