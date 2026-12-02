import crypto from 'node:crypto';

const args = process.argv.slice(2);
const getArg = (k, def) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const HUB = getArg('--hub', 'http://127.0.0.1:4320').replace(/\/+$/, '');
const NAME = getArg('--name', '他机节点-WorkerB');
const USER = getArg('--user', 'RemoteUser');
const MACHINE = getArg('--machine', 'Remote-PC-B');
const NODE_ID = getArg('--id', `worker-${USER}-${NAME}`.replace(/[^a-zA-Z0-9_-]/g, '') || 'worker-remote');

async function postJson(p, body) {
  const r = await fetch(`${HUB}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return r.json();
}

async function register() {
  await postJson('/api/collab/nodes/register', {
    id: NODE_ID,
    name: NAME,
    username: USER,
    machine: MACHINE,
    capabilities: ['pointer-read', 'sha256-verify', 'remote-exec'],
  });
  console.log(`[Worker] Registered ${NAME} (${NODE_ID}) -> ${HUB}`);
}

async function tick() {
  try {
    const res = await postJson('/api/collab/jobs/claim', { node_id: NODE_ID, kind: 'remote' });
    const job = res.job;
    if (!job) return;

    const blobRes = await fetch(`${HUB}${job.inputUrl}`);
    const text = await blobRes.text();
    const sha = crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
    const verified = sha === job.inputSha256;

    const output = `[${NAME} @ ${MACHINE}] 已通过 HTTP 下载指针资料并校验 SHA-256 (${verified ? '一致' : '不一致'})。\n处理摘要：已完成「${job.title}」的外部节点执行，原文长度 ${text.length} 字符。`;
    await postJson(`/api/collab/jobs/${job.id}/submit`, { node_id: NODE_ID, output_content: output });
    console.log(`[Worker] Completed job ${job.id}`);
  } catch (e) {
    console.error('[Worker] Error:', e.message);
  }
}

await register();
setInterval(() => { postJson(`/api/collab/nodes/${NODE_ID}/heartbeat`, {}).catch(() => {}); }, 4000);
setInterval(tick, 1200);
