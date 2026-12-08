const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Room-Token',
};

const CONSOLE_HTML = "\u003c!doctype html\u003e\u003chtml lang=\"zh-CN\"\u003e\u003chead\u003e\u003cmeta charset=\"utf-8\"\u003e\u003cmeta name=\"viewport\" content=\"width=device-width,initial-scale=1\"\u003e\n\u003ctitle\u003eagentpool · 他机本地控制台\u003c/title\u003e\n\u003cstyle\u003e\n:root{color-scheme:dark}body{margin:0;font:14px/1.5 system-ui,\"Microsoft YaHei\",sans-serif;background:#0b1020;color:#dbe4ff}\nheader{padding:12px 18px;background:#111a33;border-bottom:1px solid #22305c;display:flex;gap:12px;align-items:center;flex-wrap:wrap}\nh1{font-size:16px;margin:0}.pill{padding:2px 10px;border-radius:99px;background:#1c2a55;font-size:12px}.ok{color:#3ddc97}.warn{color:#f5b841}.bad{color:#ff6b6b}\nmain{padding:16px;display:grid;gap:14px;max-width:960px;margin:auto}.card{background:#111a33;border:1px solid #22305c;border-radius:10px;padding:14px}\nh3{margin:0 0 8px;font-size:14px;color:#7fd4ff}input,textarea{background:#0b1020;color:#dbe4ff;border:1px solid #2c3d73;border-radius:6px;padding:6px 8px;width:100%;box-sizing:border-box}\n.row{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}@media(max-width:720px){.row{grid-template-columns:repeat(2,1fr)}}\nlabel{font-size:12px;color:#8fa0d0}button{background:#2a6df4;color:#fff;border:0;border-radius:6px;padding:6px 12px;cursor:pointer}\ntable{width:100%;border-collapse:collapse}td,th{padding:5px 6px;border-bottom:1px solid #1d2a52;text-align:left;font-size:13px}.muted{color:#8fa0d0;font-size:12px}\n\u003c/style\u003e\u003c/head\u003e\u003cbody\u003e\n\u003cheader\u003e\u003ch1\u003eagentpool · 他机本地控制台\u003c/h1\u003e\u003cspan id=\"hub\" class=\"pill\"\u003e中枢：检测中…\u003c/span\u003e\u003cspan id=\"me\" class=\"pill\"\u003e本节点：未绑定\u003c/span\u003e\u003cspan id=\"tick\" class=\"muted\"\u003e\u003c/span\u003e\u003c/header\u003e\n\u003cmain\u003e\n\u003cdiv class=\"card\"\u003e\u003ch3\u003e连接参数（自动记忆；也可用 ?relay=\u0026amp;room=\u0026amp;token=\u0026amp;node= 打开）\u003c/h3\u003e\n\u003cdiv class=\"row\"\u003e\n  \u003clabel\u003e中枢地址\u003cinput id=\"relay\" value=\"https://relay.publicagentpool.top\"\u003e\u003c/label\u003e\n  \u003clabel\u003e房间码\u003cinput id=\"room\"\u003e\u003c/label\u003e\n  \u003clabel\u003e房间令牌 (X-Room-Token)\u003cinput id=\"token\" placeholder=\"可选，防未授权读写\"\u003e\u003c/label\u003e\n  \u003clabel\u003e我的节点 ID\u003cinput id=\"node\" placeholder=\"u-用户名-WorkBuddy\"\u003e\u003c/label\u003e\n\u003c/div\u003e\n\u003cp class=\"muted\"\u003e页面每 3 秒轮询一次 /overview；填了节点 ID 后每 8 秒自动发送心跳（保持在线）。\u003c/p\u003e\u003c/div\u003e\n\u003cdiv class=\"card\"\u003e\u003ch3\u003e房间内节点\u003c/h3\u003e\u003ctable id=\"nodes\"\u003e\u003ctr\u003e\u003ctd class=\"muted\"\u003e暂无数据\u003c/td\u003e\u003c/tr\u003e\u003c/table\u003e\u003c/div\u003e\n\u003cdiv class=\"card\"\u003e\u003ch3\u003e任务队列\u003c/h3\u003e\u003ctable id=\"jobs\"\u003e\u003ctr\u003e\u003ctd class=\"muted\"\u003e暂无数据\u003c/td\u003e\u003c/tr\u003e\u003c/table\u003e\u003c/div\u003e\n\u003cdiv class=\"card\"\u003e\u003ch3\u003e手动领单 / 回传\u003c/h3\u003e\n\u003cbutton id=\"claim\"\u003e手动接管领取\u003c/button\u003e \u003cbutton id=\"release\" style=\"background:#3a4a7a\"\u003e释放回队列\u003c/button\u003e \u003cspan id=\"claimres\" class=\"muted\"\u003e（若已启动 worker.mjs 自动执行，无需手动点领取）\u003c/span\u003e\n\u003cp\u003e\u003clabel\u003e任务 ID\u003cinput id=\"jid\"\u003e\u003c/label\u003e\u003c/p\u003e\u003cp\u003e\u003clabel\u003e处理结果\u003ctextarea id=\"out\" rows=\"4\"\u003e\u003c/textarea\u003e\u003c/label\u003e\u003c/p\u003e\u003cbutton id=\"submit\"\u003e提交结果\u003c/button\u003e \u003cspan id=\"subres\" class=\"muted\"\u003e\u003c/span\u003e\u003c/div\u003e\n\u003c/main\u003e\n\u003cscript\u003e\nconst $=id=\u003edocument.getElementById(id),q=new URLSearchParams(location.search);\nfor(const k of [\u0027relay\u0027,\u0027room\u0027,\u0027token\u0027,\u0027node\u0027]){const v=q.get(k)||localStorage.getItem(\u0027ap_\u0027+k);if(v)$(k).value=v;$(k).oninput=()=\u003elocalStorage.setItem(\u0027ap_\u0027+k,$(k).value)}\nconst base=()=\u003e$(\u0027relay\u0027).value.replace(/\\/+$/,\u0027\u0027)+\u0027/rooms/\u0027+encodeURIComponent($(\u0027room\u0027).value.trim());\nconst authHdr=()=\u003e{const t=$(\u0027token\u0027).value.trim();return t?{\u0027X-Room-Token\u0027:t}:{}};\nconst post=(p,b)=\u003efetch(base()+p,{method:\u0027POST\u0027,headers:{\u0027Content-Type\u0027:\u0027application/json\u0027,...authHdr()},body:JSON.stringify(b||{})}).then(r=\u003er.json());\nconst esc=s=\u003eString(s??\u0027\u0027).replace(/[\u0026\u003c\u003e\"]/g,c=\u003e({\u0027\u0026\u0027:\u0027\u0026amp;\u0027,\u0027\u003c\u0027:\u0027\u0026lt;\u0027,\u0027\u003e\u0027:\u0027\u0026gt;\u0027,\u0027\"\u0027:\u0027\u0026quot;\u0027}[c]));\nconst statusBadge=(st)=\u003est===\u0027online\u0027?[\u0027ok\u0027,\u0027在线\u0027]:st===\u0027ondemand\u0027?[\u0027warn\u0027,\u0027按需待命\u0027]:[\u0027bad\u0027,\u0027离线\u0027];\nasync function poll(){\n try{const h=await fetch($(\u0027relay\u0027).value.replace(/\\/+$/,\u0027\u0027)+\u0027/health\u0027).then(r=\u003er.json());$(\u0027hub\u0027).innerHTML=\u0027中枢：\u003cb class=\"\u0027+(h.ok?\u0027ok\u0027:\u0027bad\u0027)+\u0027\"\u003e\u0027+(h.ok?\u0027正常\u0027:\u0027异常\u0027)+\u0027\u003c/b\u003e\u0027}catch(e){$(\u0027hub\u0027).innerHTML=\u0027中枢：\u003cb class=\"bad\"\u003e不可达\u003c/b\u003e\u0027}\n if(!$(\u0027room\u0027).value.trim())return;\n try{\n  const res=await fetch(base()+\u0027/overview\u0027,{headers:authHdr()});\n  if(res.status===401){$(\u0027tick\u0027).textContent=\u0027鉴权失败 (401)：请填写正确的房间令牌 X-Room-Token\u0027;return}\n  const d=await res.json();\n  $(\u0027nodes\u0027).innerHTML=\u0027\u003ctr\u003e\u003cth\u003e节点\u003c/th\u003e\u003cth\u003e用户\u003c/th\u003e\u003cth\u003e状态\u003c/th\u003e\u003cth\u003e最后在线\u003c/th\u003e\u003c/tr\u003e\u0027+(d.remoteNodes||[]).map(n=\u003e{const [cls,txt]=statusBadge(n.status);return \u0027\u003ctr\u003e\u003ctd\u003e\u0027+esc(n.id)+\u0027\u003c/td\u003e\u003ctd\u003e@\u0027+esc(n.username)+\u0027\u003c/td\u003e\u003ctd class=\"\u0027+cls+\u0027\"\u003e\u0027+txt+\u0027\u003c/td\u003e\u003ctd\u003e\u0027+Math.round((Date.now()-Date.parse(n.lastSeen))/1000)+\u0027 秒前\u003c/td\u003e\u003c/tr\u003e\u0027}).join(\u0027\u0027);\n  $(\u0027jobs\u0027).innerHTML=(d.jobs||[]).length?\u0027\u003ctr\u003e\u003cth\u003eID\u003c/th\u003e\u003cth\u003e标题\u003c/th\u003e\u003cth\u003e目标\u003c/th\u003e\u003cth\u003e状态\u003c/th\u003e\u003cth\u003e操作\u003c/th\u003e\u003c/tr\u003e\u0027+d.jobs.map(j=\u003e\u0027\u003ctr\u003e\u003ctd\u003e\u0027+esc(j.id)+\u0027\u003c/td\u003e\u003ctd\u003e\u0027+esc(j.title)+\u0027\u003c/td\u003e\u003ctd\u003e\u0027+esc(j.targetNodeId||j.targetKind)+\u0027\u003c/td\u003e\u003ctd\u003e\u0027+esc(j.status)+\u0027\u003c/td\u003e\u003ctd\u003e\u0027+(j.status===\u0027claimed\u0027?\u0027\u003cbutton onclick=\"relJob(\\\u0027\u0027+esc(j.id)+\u0027\\\u0027)\"\u003e释放\u003c/button\u003e\u0027:\u0027\u0027)+\u0027\u003c/td\u003e\u003c/tr\u003e\u0027).join(\u0027\u0027):\u0027\u003ctr\u003e\u003ctd class=\"muted\"\u003e房间内暂无任务（若主控端说已派单，请核对房间码是否一致）\u003c/td\u003e\u003c/tr\u003e\u0027;\n  const me=(d.remoteNodes||[]).find(n=\u003en.id===$(\u0027node\u0027).value.trim());\n  if(me){const [cls,txt]=statusBadge(me.status);$(\u0027me\u0027).innerHTML=\u0027本节点：\u003cb class=\"\u0027+cls+\u0027\"\u003e\u0027+txt+\u0027\u003c/b\u003e\u0027}else{$(\u0027me\u0027).innerHTML=\u0027本节点：未登记\u0027}\n  $(\u0027tick\u0027).textContent=\u0027更新于 \u0027+new Date().toLocaleTimeString();\n }catch(e){$(\u0027tick\u0027).textContent=\u0027读取失败：\u0027+e.message}\n}\nsetInterval(poll,3000);poll();\nsetInterval(()=\u003e{if($(\u0027node\u0027).value.trim()\u0026\u0026$(\u0027room\u0027).value.trim())post(\u0027/nodes/\u0027+encodeURIComponent($(\u0027node\u0027).value.trim())+\u0027/heartbeat\u0027).catch(()=\u003e{})},8000);\nwindow.relJob=async(id)=\u003e{const r=await post(\u0027/jobs/\u0027+encodeURIComponent(id)+\u0027/release\u0027,{});$(\u0027claimres\u0027).textContent=r.ok?(\u0027已释放 \u0027+id+\u0027 回队列\u0027):\u0027释放失败\u0027;poll()};\n$(\u0027release\u0027).onclick=()=\u003e{if($(\u0027jid\u0027).value.trim())window.relJob($(\u0027jid\u0027).value.trim())};\n$(\u0027claim\u0027).onclick=async()=\u003e{const r=await post(\u0027/jobs/claim\u0027,{node_id:$(\u0027node\u0027).value.trim(),kind:\u0027remote\u0027});$(\u0027claimres\u0027).textContent=r.job?(\u0027已领取 \u0027+r.job.id):r.skippedOversized?(\u0027有任务(\u0027+r.skippedOversized.id+\u0027)超容量 \u0027+r.skippedOversized.estK+\u0027K\u003e\u0027+r.skippedOversized.maxK+\u0027K\u0027):\u0027暂无可领任务\u0027;if(r.job){$(\u0027jid\u0027).value=r.job.id;$(\u0027out\u0027).placeholder=\u0027任务内容：\u0027+String(r.job.payload).slice(0,200)}};\n$(\u0027submit\u0027).onclick=async()=\u003e{const r=await post(\u0027/jobs/\u0027+encodeURIComponent($(\u0027jid\u0027).value.trim())+\u0027/submit\u0027,{node_id:$(\u0027node\u0027).value.trim(),output_content:$(\u0027out\u0027).value});$(\u0027subres\u0027).textContent=r.ok?\u0027已提交 \u0027+r.job.status:\u0027失败：\u0027+(r.error||\u0027\u0027)};\n\u003c/script\u003e\u003c/body\u003e\u003c/html\u003e\n";

function extractToken(request, url) {
  const h = request.headers.get('X-Room-Token');
  if (h) return h.trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return (url.searchParams.get('token') || '').trim();
}

async function verifyHmacSha256(key, msg, hex) {
  if (!key || !hex) return false;
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(String(key)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  const expected = Array.from(new Uint8Array(sig)).map((x) => x.toString(16).padStart(2, '0')).join('');
  return expected === String(hex).trim().toLowerCase();
}

const LEASE_TIMEOUT_MS = 300000;
function reclaimExpiredLeases(jobs, nowMs, nowIso) {
  let changed = false;
  for (const j of jobs) {
    if (j.status === 'claimed' && nowMs - Date.parse(j.claimedAt || j.updatedAt) >= LEASE_TIMEOUT_MS) {
      j.status = 'open'; j.leaseHolder = null; j.claimedAt = null; j.updatedAt = nowIso; changed = true;
    }
  }
  return changed;
}

export class RoomDO {
  constructor(state) {
    this.state = state;
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/rooms\/[^/]+/, '');
    const data = (await this.state.storage.get('room')) || { token: '', nodes: {}, jobs: [] };
    const reqToken = extractToken(request, url);
    if (!data.token && reqToken) {
      data.token = reqToken;
      await this.state.storage.put('room', data);
    }
    if (data.token && reqToken !== data.token) {
      return json({ ok: false, error: '无效或缺失房间令牌 (X-Room-Token)' }, 401);
    }
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const cutoff = nowMs - 90000;

    if (request.method === 'GET' && sub === '/overview') {
      if (reclaimExpiredLeases(data.jobs, nowMs, now)) await this.state.storage.put('room', data);
      const remoteNodes = Object.values(data.nodes).map((n) => ({
        ...n,
        status: Date.parse(n.lastSeen) >= cutoff ? 'online' : (n.mode === 'ondemand' ? 'ondemand' : 'offline'),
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
        mode: b.mode === 'ondemand' ? 'ondemand' : (prev?.mode || 'resident'),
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
      const id = b.id || 'job-' + Date.now();
      const checkpointId = b.checkpoint_id || `CP-${Math.floor(1000 + Math.random() * 9000)}`;
      const rawPayload = b.payload || b.content || '';
      const hmac = String(b.input_hmac || '').trim();
      if (data.token && hmac && !(await verifyHmacSha256(data.token, `${id}|${checkpointId}|${rawPayload}`, hmac))) {
        return json({ ok: false, error: 'input_hmac 签名校验失败' }, 403);
      }
      const job = {
        id, title: String(b.title || '跨机协作任务'),
        targetKind: b.target_kind || 'remote', targetNodeId: b.target_node_id || null,
        fromNode: b.from_node || '本机主控', checkpointId,
        inputSha256: b.input_sha256 || '', inputHmac: hmac, hmacVerified: Boolean(data.token && hmac),
        payload: rawPayload, estK: Math.max(1, Math.ceil(String(rawPayload).length / 4000)),
        encrypted: Boolean(b.encrypted),
        status: 'open', leaseHolder: null, outputSha256: null, outputContent: null, outputPreview: null, createdAt: now, updatedAt: now,
      };
      data.jobs.unshift(job);
      if (data.jobs.length > 200) data.jobs.length = 200;
      await this.state.storage.put('room', data);
      return json({ ok: true, job });
    }
    if (request.method === 'POST' && sub === '/jobs/claim') {
      reclaimExpiredLeases(data.jobs, nowMs, now);
      const b = await request.json();
      if (b.node_id && data.nodes[b.node_id]) { data.nodes[b.node_id].lastSeen = now; data.nodes[b.node_id].status = 'online'; }
      const nodeMaxK = Number(data.nodes[b.node_id]?.maxK) || 4000;
      let oversized = null;
      const match = data.jobs.find((j) => {
        if (j.status !== 'open') return false;
        const targetOk = (j.targetNodeId && j.targetNodeId === b.node_id) || (!j.targetNodeId && (!b.kind || j.targetKind === b.kind));
        if (!targetOk) return false;
        const estK = j.estK || Math.max(1, Math.ceil(String(j.payload || '').length / 4000));
        if (estK > nodeMaxK) { if (!oversized) oversized = { id: j.id, estK, maxK: nodeMaxK }; return false; }
        return true;
      });
      if (!match) {
        await this.state.storage.put('room', data);
        return json(oversized ? { ok: true, job: null, skippedOversized: oversized } : { ok: true, job: null });
      }
      match.status = 'claimed'; match.leaseHolder = b.node_id; match.claimedAt = now; match.updatedAt = now;
      await this.state.storage.put('room', data);
      return json({ ok: true, job: match });
    }
    const mRel = sub.match(/^\/jobs\/([^/]+)\/release$/);
    if (request.method === 'POST' && mRel) {
      const job = data.jobs.find((j) => j.id === decodeURIComponent(mRel[1]));
      if (!job) return json({ ok: false, error: '任务不存在' }, 404);
      job.status = 'open'; job.leaseHolder = null; job.claimedAt = null; job.updatedAt = now;
      await this.state.storage.put('room', data);
      return json({ ok: true, job });
    }
    const mSub = sub.match(/^\/jobs\/([^/]+)\/submit$/);
    if (request.method === 'POST' && mSub) {
      const job = data.jobs.find((j) => j.id === decodeURIComponent(mSub[1]));
      if (!job) return json({ ok: false, error: '任务不存在' }, 404);
      if (job.status === 'completed' || job.status === 'verified') return json({ ok: false, error: '任务已完成，禁止重复提交' }, 409);
      const b = await request.json();
      if (job.leaseHolder && b.node_id && job.leaseHolder !== b.node_id) return json({ ok: false, error: '该任务已被其他节点领用' }, 403);
      const out = String(b.output_content ?? '');
      if (!out.trim()) return json({ ok: false, error: 'output_content 不能为空' }, 400);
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
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/console' || url.pathname === '/')) {
      return new Response(CONSOLE_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
      });
    }
    if (url.pathname === '/health') return json({ ok: true, service: 'agentpool-relay-cf' });
    const m = url.pathname.match(/^\/rooms\/([^/]+)/);
    if (!m) return json({ ok: false, error: 'Not found' }, 404);
    const id = env.ROOMS.idFromName(decodeURIComponent(m[1]));
    return env.ROOMS.get(id).fetch(request);
  },
};
