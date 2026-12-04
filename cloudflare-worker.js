export class RoomDO {
  constructor(state) {
    this.state = state;
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/rooms\/[^/]+/, '');
    const data = (await this.state.storage.get('room')) || { nodes: {}, jobs: [] };
    const now = new Date().toISOString();
    const cutoff = Date.now() - 90000;

    if (request.method === 'GET' && sub === '/overview') {
      const remoteNodes = Object.values(data.nodes).map((n) => ({
        ...n,
        status: Date.parse(n.lastSeen) >= cutoff ? 'online' : 'offline',
      }));
      return json({ ok: true, remoteNodes, jobs: data.jobs });
    }
    if (request.method === 'POST' && sub === '/nodes/register') {
      const b = await request.json();
      const username = String(b.username || '').trim();
      if (!username) return json({ ok: false, error: '缺少 username' }, 400);
      const name = String(b.name || 'WorkBuddy').trim();
      const id = b.id || `u-${username.replace(/[^a-zA-Z0-9_-]/g, '')}-${name.replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 48);
      const prev = data.nodes[id];
      const node = {
        id, name, username, kind: 'remote',
        machine: b.machine || prev?.machine || 'Remote-PC',
        role: b.role || prev?.role || '本机与他机双向（用于本机+用于他机）',
        minK: Number(b.minK) || prev?.minK || 20,
        maxK: Number(b.maxK) || prev?.maxK || 4000,
        inUsedK: prev?.inUsedK || 0, outUsedK: prev?.outUsedK || 0,
        status: 'online', lastSeen: now,
      };
      data.nodes[id] = node;
      await this.state.storage.put('room', data);
      return json({ ok: true, node });
    }
    const mHb = sub.match(/^\/nodes\/([^/]+)\/heartbeat$/);
    if (request.method === 'POST' && mHb) {
      const node = data.nodes[decodeURIComponent(mHb[1])];
      if (node) { node.lastSeen = now; node.status = 'online'; await this.state.storage.put('room', data); }
      return json({ ok: true, lastSeen: now });
    }
    if (request.method === 'POST' && sub === '/nodes/config') {
      const b = await request.json();
      for (const item of b.nodes || []) {
        const node = data.nodes[item.id];
        if (node) {
          if (item.role) node.role = item.role;
          if (item.minK != null) node.minK = Number(item.minK) || 20;
          if (item.maxK != null) node.maxK = Number(item.maxK) || 4000;
        }
      }
      await this.state.storage.put('room', data);
      return json({ ok: true, remoteNodes: Object.values(data.nodes) });
    }
    if (request.method === 'POST' && sub === '/jobs') {
      const b = await request.json();
      const job = {
        id: b.id || 'job-' + Date.now(), title: String(b.title || '跨机协作任务'),
        targetKind: b.target_kind || 'remote', targetNodeId: b.target_node_id || null,
        fromNode: b.from_node || '本机主控', checkpointId: b.checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`,
        inputSha256: b.input_sha256 || '', payload: b.payload || b.content || '', encrypted: Boolean(b.encrypted),
        status: 'open', leaseHolder: null, outputSha256: null, outputContent: null, outputPreview: null, createdAt: now, updatedAt: now,
      };
      data.jobs.unshift(job);
      if (data.jobs.length > 200) data.jobs.length = 200;
      await this.state.storage.put('room', data);
      return json({ ok: true, job });
    }
    if (request.method === 'POST' && sub === '/jobs/claim') {
      const b = await request.json();
      if (b.node_id && data.nodes[b.node_id]) { data.nodes[b.node_id].lastSeen = now; data.nodes[b.node_id].status = 'online'; }
      const match = data.jobs.find((j) => j.status === 'open' && ((j.targetNodeId && j.targetNodeId === b.node_id) || (!j.targetNodeId && (!b.kind || j.targetKind === b.kind))));
      if (!match) { await this.state.storage.put('room', data); return json({ ok: true, job: null }); }
      match.status = 'claimed'; match.leaseHolder = b.node_id; match.updatedAt = now;
      await this.state.storage.put('room', data);
      return json({ ok: true, job: match });
    }
    const mSub = sub.match(/^\/jobs\/([^/]+)\/submit$/);
    if (request.method === 'POST' && mSub) {
      const job = data.jobs.find((j) => j.id === decodeURIComponent(mSub[1]));
      if (!job) return json({ ok: false, error: '任务不存在' }, 404);
      const b = await request.json();
      const out = String(b.output_content || '');
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(out));
      const sha = Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, '0')).join('');
      job.status = 'completed'; job.outputSha256 = sha; job.outputContent = out; job.outputPreview = out.slice(0, 240); job.updatedAt = now;
      const holder = b.node_id || job.leaseHolder;
      if (holder && data.nodes[holder]) {
        data.nodes[holder].inUsedK += Math.max(20, Math.round(out.length / 8));
        data.nodes[holder].outUsedK += Math.max(15, Math.round(out.length / 8));
      }
      await this.state.storage.put('room', data);
      return json({ ok: true, job });
    }
    return json({ ok: false, error: 'Not found' }, 404);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({}, 204);
    const url = new URL(request.url);
    if (url.pathname === '/health') return json({ ok: true, service: 'agentpool-relay-cf' });
    const m = url.pathname.match(/^\/rooms\/([^/]+)/);
    if (!m) return json({ ok: false, error: 'Not found' }, 404);
    const id = env.ROOMS.idFromName(decodeURIComponent(m[1]));
    return env.ROOMS.get(id).fetch(request);
  },
};
