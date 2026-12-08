#!/usr/bin/env node
// agentpool 他机 Worker（零依赖，Node >= 18）。
// 用法：
//   node worker.mjs run    --relay https://relay.publicagentpool.top --room room-xxxx --user <用户名> [--token <房间令牌>] [--exec "claude -p" | --api-url <URL>] [--mode resident|ondemand]
//   node worker.mjs submit --relay ... --room ... --user ... [--token ...] --job <jobId> --file result.txt [--no-redact]
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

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
const EXEC_CMD = arg('--exec', '');
const API_URL = arg('--api-url', '');
const API_KEY = arg('--api-key', process.env.OPENAI_API_KEY || '');
const MODEL = arg('--model', 'gpt-4o-mini');
const TIMEOUT_MS = Math.max(10, Number(arg('--timeout', '180')) || 180) * 1000;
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
const releaseJob = (jobId) => post(`/jobs/${encodeURIComponent(jobId)}/release`, {}).catch(() => {});

function runExec(cmdStr, content, promptFile, job) {
  return new Promise((resolve, reject) => {
    const finalCmd = cmdStr.includes('{file}') ? cmdStr.replaceAll('{file}', promptFile) : cmdStr;
    const child = spawn(finalCmd, {
      shell: true,
      env: { ...process.env, AGENTPOOL_JOB_ID: job.id, AGENTPOOL_JOB_TITLE: job.title || '', AGENTPOOL_JOB_FILE: promptFile },
    });
    let out = ''; let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`执行超时 (${TIMEOUT_MS / 1000}s)`)); }, TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err += d.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`退出码 ${code}: ${err.slice(0, 300)}`));
      else resolve((out || err).trim());
    });
    child.stdin.end(content);
  });
}

async function runApi(apiUrl, apiKey, model, content, job) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl, {
      method: 'POST', headers, signal: ac.signal,
      body: JSON.stringify({ model, messages: [{ role: 'user', content: `任务：${job.title || ''}\n\n${content}` }] }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
    return String(data.choices?.[0]?.message?.content ?? data.output_text ?? JSON.stringify(data));
  } finally { clearTimeout(timer); }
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
console.log(`[node] ${NODE_ID}  自动执行=${EXEC_CMD ? 'exec' : API_URL ? 'api' : '关闭(仅落盘)'}  控制台: ${RELAY}/console?relay=${encodeURIComponent(RELAY)}&room=${encodeURIComponent(ROOM)}&token=${encodeURIComponent(TOKEN)}&node=${encodeURIComponent(NODE_ID)}`);
fs.mkdirSync('jobs', { recursive: true });
let busy = false;
const tick = async () => {
  if (busy) return;
  busy = true;
  try {
    const r = await post('/jobs/claim', { node_id: NODE_ID, kind: 'remote' });
    if (r.skippedOversized) console.log(`[skip] 任务 ${r.skippedOversized.id} 超出本机容量 (${r.skippedOversized.estK}K > ${r.skippedOversized.maxK}K)`);
    if (!r.job) return;
    const j = r.job;
    const hmacOk = verifyHmac(j);
    if (hmacOk === false) {
      console.log(`[reject] 任务 ${j.id} HMAC 验签失败，已释放回队列`);
      await releaseJob(j.id);
      return;
    }
    if (j.encrypted && !SECRET) {
      fs.writeFileSync(`jobs/${j.id}.json`, JSON.stringify({ ...j, needSecret: true, hmacOk }, null, 2));
      console.log(`[warn] 任务 ${j.id} 已加密但未提供 --secret`);
      if (EXEC_CMD || API_URL) await post(`/jobs/${encodeURIComponent(j.id)}/submit`, { node_id: NODE_ID, output_content: '[NEED_SECRET] 任务已加密但他机未配置 --secret' });
      return;
    }
    const content = decrypt(j.payload);
    const shaOk = !j.inputSha256 || sha256(content) === j.inputSha256;
    const promptFile = `jobs/${j.id}.prompt.txt`;
    fs.writeFileSync(promptFile, content, 'utf8');
    fs.writeFileSync(`jobs/${j.id}.json`, JSON.stringify({ ...j, content, shaOk, hmacOk }, null, 2));
    console.log(`[job] ${j.id} 「${j.title}」 hmac=${hmacOk === null ? '无' : '通过'} sha=${shaOk ? '通过' : '不一致'} → ${promptFile}`);
    if (EXEC_CMD || API_URL) {
      try {
        const rawOut = EXEC_CMD ? await runExec(EXEC_CMD, content, promptFile, j) : await runApi(API_URL, API_KEY, MODEL, content, j);
        const { text: out, hits } = NO_REDACT ? { text: rawOut, hits: 0 } : redactSensitive(rawOut);
        if (hits > 0) console.log(`[redact] 已自动脱敏 ${hits} 处敏感信息`);
        const sub = await post(`/jobs/${encodeURIComponent(j.id)}/submit`, { node_id: NODE_ID, output_content: out });
        console.log(`[done] ${j.id} status=${sub.job?.status} sha=${String(sub.job?.outputSha256 || '').slice(0, 12)}`);
      } catch (e) {
        console.log(`[fail] ${j.id} 执行失败: ${e.message}，已释放回队列`);
        await releaseJob(j.id);
      }
    }
  } catch (e) {
    console.log('[warn]', e.message);
  } finally {
    busy = false;
  }
};
setInterval(tick, 5000); setInterval(() => post(`/nodes/${encodeURIComponent(NODE_ID)}/heartbeat`).catch(() => {}), 8000); tick();
