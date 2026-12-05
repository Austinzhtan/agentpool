#!/usr/bin/env node
// agentpool 他机 Worker（零依赖，Node >= 18）。
// 用法：
//   node worker.mjs run    --relay https://relay.publicagentpool.top --room room-xxxx --user <用户名> [--name WorkBuddy] [--secret <E2EE密钥>]
//   node worker.mjs submit --relay ... --room ... --user ... --job <jobId> --file result.txt
// run：注册上线 → 每 8s 心跳 → 每 5s 领单；领到的任务写入 ./jobs/<jobId>.json 并打印，由你(Agent)处理后用 submit 回传。
import crypto from 'node:crypto';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const cmd = ['run', 'submit'].includes(argv[0]) ? argv[0] : 'run';
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const RELAY = arg('--relay', 'https://relay.publicagentpool.top').replace(/\/+$/, '');
const ROOM = arg('--room');
const USER = arg('--user') || (process.env.COMPUTERNAME || process.env.HOSTNAME || 'workbuddy').toLowerCase();
const NAME = arg('--name', 'WorkBuddy');
const SECRET = arg('--secret', '');
if (!ROOM) { console.error('缺少 --room'); process.exit(2); }
const NODE_ID = `u-${USER.replace(/[^a-zA-Z0-9_-]/g, '')}-${NAME.replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 48);
const base = `${RELAY}/rooms/${encodeURIComponent(ROOM)}`;

const post = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
};
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function decrypt(payload) {
  if (!SECRET || !payload) return String(payload ?? '');
  try {
    const o = JSON.parse(Buffer.from(String(payload), 'base64').toString('utf8'));
    const key = crypto.createHash('sha256').update(SECRET).digest();
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(o.iv, 'base64'));
    d.setAuthTag(Buffer.from(o.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(o.ct, 'base64')), d.final()]).toString('utf8');
  } catch { return String(payload); }
}
const register = () => post('/nodes/register', { id: NODE_ID, username: USER, name: NAME, machine: process.env.COMPUTERNAME || 'Remote-PC', maxK: 4000 });

if (cmd === 'submit') {
  const out = fs.readFileSync(arg('--file'), 'utf8');
  const res = await post(`/jobs/${encodeURIComponent(arg('--job'))}/submit`, { node_id: NODE_ID, output_content: out });
  console.log(JSON.stringify({ ok: res.ok, status: res.job?.status, outputSha256: res.job?.outputSha256 }));
  process.exit(res.ok ? 0 : 1);
}

const h = await fetch(`${RELAY}/health`).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
console.log('[health]', JSON.stringify(h));
if (!h.ok) process.exit(1);
console.log('[register]', JSON.stringify((await register()).node || {}));
console.log(`[node] ${NODE_ID}  控制台参数: relay=${RELAY}&room=${ROOM}&node=${NODE_ID}`);
fs.mkdirSync('jobs', { recursive: true });
const tick = async () => {
  try {
    const r = await post('/jobs/claim', { node_id: NODE_ID, kind: 'remote' }); // 领单同时刷新在线状态
    if (r.job) {
      const j = r.job; const content = decrypt(j.payload);
      const shaOk = !j.inputSha256 || sha256(content) === j.inputSha256;
      fs.writeFileSync(`jobs/${j.id}.json`, JSON.stringify({ ...j, content, shaOk }, null, 2));
      console.log(`[job] ${j.id} 「${j.title}」 sha校验=${shaOk ? '通过' : '不一致，请先向用户确认'}  → jobs/${j.id}.json`);
    }
  } catch (e) { console.log('[warn]', e.message); }
};
setInterval(tick, 5000); setInterval(() => post(`/nodes/${encodeURIComponent(NODE_ID)}/heartbeat`).catch(() => {}), 8000); tick();