#!/usr/bin/env node
// agentpool 他机 Worker（零依赖，Node >= 18）。
// 用法：
//   node worker.mjs run    --relay https://relay.publicagentpool.top --room room-xxxx --user <用户名> [--token <房间令牌>] [--mode resident|ondemand] [--name WorkBuddy] [--secret <E2EE密钥>]
//   node worker.mjs submit --relay ... --room ... --user ... [--token ...] --job <jobId> --file result.txt [--no-redact]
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
const TOKEN = arg('--token', '');
const MODE = arg('--mode', 'resident') === 'ondemand' ? 'ondemand' : 'resident';
const SECRET = arg('--secret', '');
const NO_REDACT = argv.includes('--no-redact');
if (!ROOM) { console.error('缺少 --room'); process.exit(2); }
const NODE_ID = `u-${USER.replace(/[^a-zA-Z0-9_-]/g, '')}-${NAME.replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 48);
const base = `${RELAY}/rooms/${encodeURIComponent(ROOM)}`;

const post = async (p, body) => {
  const headers = { 'Content-Type': 'application/json' };
  if (TOKEN) headers['X-Room-Token'] = TOKEN;
  const r = await fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body || {}) });
  return r.json();
};
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function verifyHmac(job) {
  const key = TOKEN || SECRET;
  if (!job.inputHmac || !key) return null;
  const expected = crypto.createHmac('sha256', String(key)).update(`${job.id}|${job.checkpointId}|${job.payload || ''}`).digest('hex');
  return expected === job.inputHmac;
}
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
function redactSensitive(text) {
  let hits = 0;
  const rules = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    /\bsk-[A-Za-z0-9_-]{16,}\b/g,
    /\bghp_[A-Za-z0-9]{20,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /(?<=\b(?:password|passwd|secret|token|api_key)\s*[:=]\s*["']?)[^\s"',;]{6,}/gi,
    /\b1[3-9]\d{9}\b/g,
    /\b\d{17}[\dXx]\b/g,
  ];
  let out = String(text ?? '');
  for (const re of rules) {
    out = out.replace(re, () => { hits += 1; return '[REDACTED]'; });
  }
  return { text: out, hits };
}
const register = () => post('/nodes/register', { id: NODE_ID, username: USER, name: NAME, machine: process.env.COMPUTERNAME || 'Remote-PC', mode: MODE, maxK: 4000 });

if (cmd === 'submit') {
  const rawOut = fs.readFileSync(arg('--file'), 'utf8');
  const { text: out, hits } = NO_REDACT ? { text: rawOut, hits: 0 } : redactSensitive(rawOut);
  if (hits > 0) console.log(`[redact] 已自动脱敏 ${hits} 处敏感信息`);
  const res = await post(`/jobs/${encodeURIComponent(arg('--job'))}/submit`, { node_id: NODE_ID, output_content: out });
  console.log(JSON.stringify({ ok: res.ok, status: res.job?.status, outputSha256: res.job?.outputSha256 }));
  process.exit(res.ok ? 0 : 1);
}

const h = await fetch(`${RELAY}/health`).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
console.log('[health]', JSON.stringify(h));
if (!h.ok) process.exit(1);
console.log('[register]', JSON.stringify((await register()).node || {}));
console.log(`[node] ${NODE_ID}  控制台: ${RELAY}/console?relay=${encodeURIComponent(RELAY)}&room=${encodeURIComponent(ROOM)}&token=${encodeURIComponent(TOKEN)}&node=${encodeURIComponent(NODE_ID)}`);
fs.mkdirSync('jobs', { recursive: true });
const tick = async () => {
  try {
    const r = await post('/jobs/claim', { node_id: NODE_ID, kind: 'remote' });
    if (r.skippedOversized) console.log(`[skip] 任务 ${r.skippedOversized.id} 超出本机容量 (${r.skippedOversized.estK}K > ${r.skippedOversized.maxK}K)`);
    if (r.job) {
      const j = r.job;
      const hmacOk = verifyHmac(j);
      if (j.encrypted && !SECRET) {
        fs.writeFileSync(`jobs/${j.id}.json`, JSON.stringify({ ...j, needSecret: true, hmacOk }, null, 2));
        console.log(`[warn] 任务 ${j.id} 已加密但未提供 --secret，跳过执行 → jobs/${j.id}.json`);
        return;
      }
      const content = decrypt(j.payload);
      const shaOk = !j.inputSha256 || sha256(content) === j.inputSha256;
      fs.writeFileSync(`jobs/${j.id}.json`, JSON.stringify({ ...j, content, shaOk, hmacOk }, null, 2));
      console.log(`[job] ${j.id} 「${j.title}」 hmac=${hmacOk === null ? '无' : hmacOk ? '通过' : '失败'} sha=${shaOk ? '通过' : '不一致'} → jobs/${j.id}.json`);
    }
  } catch (e) { console.log('[warn]', e.message); }
};
setInterval(tick, 5000); setInterval(() => post(`/nodes/${encodeURIComponent(NODE_ID)}/heartbeat`).catch(() => {}), 8000); tick();
