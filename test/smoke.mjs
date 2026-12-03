import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentpool-test-'));
const tmpData = path.join(tmpRoot, 'data');
const tmpBundle = path.join(tmpRoot, '.agentpool');
const env = {
  ...process.env,
  DATA_DIR: tmpData,
  BUNDLE_DIR: tmpBundle,
  PORT: '0',
  HOST: '127.0.0.1',
  SIGN_SECRET: 'smoke-test-secret-A',
};

const srv = spawn(process.execPath, ['src/server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const url = await new Promise((resolve, reject) => {
  srv.stdout.on('data', (d) => {
    const line = d.toString().trim().split('\n')[0];
    try {
      const obj = JSON.parse(line);
      if (obj.ok) resolve(obj.url);
    } catch {}
  });
  srv.stderr.on('data', (d) => reject(new Error(d.toString())));
  setTimeout(() => reject(new Error('Server start timeout')), 5000);
});

async function jfetch(p, method = 'GET', body = null) {
  const r = await fetch(`${url}${p}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
}

try {
  // 1. Health, rules, state, scan
  const h = await jfetch('/api/health');
  assert.equal(h.data.ok, true);
  assert.equal(h.data.db, 'sqlite-wal');

  for (const staticPath of ['/', '/app.js', '/demoFallback.js', '/styles.css', '/join.html']) {
    const sr = await fetch(`${url}${staticPath}`);
    assert.equal(sr.status, 200, `Expected 200 for ${staticPath}`);
  }

  const rules = await jfetch('/api/rules');
  assert.equal(rules.data.agent_roles.length, 3);
  assert.equal(rules.data.migration_spec.bundle_dir, '.agentpool');

  const setGet = await jfetch('/api/settings');
  assert.equal(setGet.data.ok, true);
  const setPost = await jfetch('/api/settings', 'POST', { envelopeMaxKb: 6, heartbeatTimeoutSec: 20 });
  assert.equal(setPost.data.settings.envelopeMaxKb, 6);
  assert.equal(setPost.data.settings.heartbeatTimeoutSec, 20);

  const st = await jfetch('/api/state');
  assert.ok(st.data.state.agents.length >= 1);
  assert.equal(st.data.state.tasks.length, 0);
  assert.equal(st.data.state.relayCount, 0);
  assert.equal(st.data.state.interceptedCount, 0);

  const scan = await jfetch('/api/agents/scan', 'POST');
  assert.equal(scan.data.ok, true);

  // Multi-instance account add & delete
  const inst = await jfetch('/api/agents/instance', 'POST', { baseId: st.data.state.agents[0].id, accountLabel: '副号-Pro2', maxK: 5000 });
  assert.equal(inst.data.ok, true);
  assert.ok(inst.data.agent.name.includes('副号-Pro2'));
  const delInst = await jfetch('/api/agents/instance/delete', 'POST', { id: inst.data.agent.id });
  assert.equal(delInst.data.ok, true);

  // Built-in chat dispatch & lent quota check
  const chatRes = await jfetch('/api/chat/send', 'POST', { targetKind: 'local', targetId: st.data.state.agents[0].id, targetName: st.data.state.agents[0].name, text: 'Chat dispatch test' });
  assert.equal(chatRes.data.ok, true);
  assert.ok(chatRes.data.createdTask?.id);
  const chatGet = await jfetch('/api/chat/messages');
  assert.ok(chatGet.data.messages.length >= 2);

  // 2. Conductor connect & switch
  const conn = await jfetch('/api/conductor/connect', 'POST', { agentId: st.data.state.agents[0].id });
  assert.equal(conn.data.conductor.connected, true);

  const secondId = (st.data.state.agents[1] || st.data.state.agents[0]).id;
  const sw = await jfetch('/api/conductor/switch', 'POST', { agentId: secondId });
  assert.equal(sw.data.conductor.agentId, secondId);

  // 3. Task dispatch + Sanitize + Signed Blob + Signature check + Overflow + Accept
  const disp = await jfetch('/api/tasks/dispatch', 'POST', {
    title: 'Smoke Test Task',
    filename: '.env',
    content: 'API_KEY=sk-1234567890abcdef1234\nGH=ghp_1234567890abcdefghijklmnop',
    raw_kb: 1000,
    mode: 'local',
  });
  assert.equal(disp.data.ok, true);
  assert.ok(disp.data.task.blobSha256);

  const blobRes = await fetch(`${url}${disp.data.task.blobUrl}`);
  assert.equal(blobRes.status, 200);
  const blobText = await blobRes.text();
  assert.ok(blobText.includes('[REDACTED]'));
  assert.ok(!blobText.includes('sk-1234567890'));
  assert.ok(!blobText.includes('ghp_1234567890'));

  const badSigRes = await fetch(`${url}/api/blobs/${disp.data.task.blobSha256}?exp=9999999999&sig=invalid`);
  assert.equal(badSigRes.status, 403);

  const over = await jfetch(`/api/tasks/${disp.data.task.id}/overflow-platform`, 'POST');
  assert.equal(over.data.task.mode, 'remote');

  const wt = await jfetch(`/api/tasks/${disp.data.task.id}/worktree`, 'POST');
  assert.ok(wt.data.task.worktree?.branch);
  const fb = await jfetch(`/api/tasks/${disp.data.task.id}/feedback`, 'POST', { author: 'Tester', message: 'Check line 42' });
  assert.ok(fb.data.task.events.some((e) => e.message === 'Check line 42'));
  const gReq = await jfetch(`/api/tasks/${disp.data.task.id}/gate`, 'POST', { action: 'request', reason: 'Manual review' });
  assert.equal(gReq.data.task.gate.pending, true);
  const gApp = await jfetch(`/api/tasks/${disp.data.task.id}/gate`, 'POST', { action: 'approve' });
  assert.equal(gApp.data.task.gate, null);

  const acc = await jfetch(`/api/tasks/${disp.data.task.id}/accept`, 'POST', { artifact_content: 'done' });
  assert.equal(acc.data.task.status, 'done');

  // Test implicit task + read_inbox layering
  const impDisp = await jfetch('/api/tasks/dispatch', 'POST', { title: 'Implicit Job', mode: 'local', visibility: 'implicit' });
  assert.equal(impDisp.data.task.visibility, 'implicit');
  await jfetch(`/api/tasks/${impDisp.data.task.id}/accept`, 'POST', {});
  const inboxRes = await jfetch('/api/conductor/inbox/read', 'POST', {});
  assert.ok(inboxRes.data.items.some((i) => i.priority === 'silent' && i.title === 'Implicit Job'));
  assert.ok(inboxRes.data.digestForConductor.includes('隐性后台已完成'));

  // 4. Collab flow: username required -> register -> create -> handoff -> claim -> submit -> verify
  const badReg = await jfetch('/api/collab/nodes/register', 'POST', { id: 'w-bad', name: 'NoUser' });
  assert.equal(badReg.status, 400);
  const reg = await jfetch('/api/collab/nodes/register', 'POST', { id: 'w-test', name: 'WorkerTest', username: 'zhangsan', machine: 'PC-B' });
  assert.equal(reg.data.ok, true);
  assert.equal(reg.data.node.username, 'zhangsan');
  const rcfg = await jfetch('/api/collab/nodes/config', 'POST', { nodes: [{ id: 'w-test', role: '用于他机', minK: 30, maxK: 3000 }] });
  assert.equal(rcfg.data.ok, true);
  assert.equal(rcfg.data.remoteNodes[0].minK, 30);
  const cj = await jfetch('/api/collab/jobs', 'POST', { title: 'Collab Test', target_kind: 'local', content: 'hello pointer' });
  assert.equal(cj.data.ok, true);
  const ho = await jfetch(`/api/collab/jobs/${cj.data.job.id}/handoff`, 'POST', { next_kind: 'remote', summary: 'handoff to remote' });
  assert.equal(ho.data.job.status, 'open');
  const cl = await jfetch('/api/collab/jobs/claim', 'POST', { node_id: 'w-test', kind: 'remote' });
  assert.equal(cl.data.job.id, cj.data.job.id);
  const sub = await jfetch(`/api/collab/jobs/${cj.data.job.id}/submit`, 'POST', { node_id: 'w-test', output_content: 'remote result' });
  assert.equal(sub.data.job.status, 'verified');
  const ver = await jfetch(`/api/collab/jobs/${cj.data.job.id}/verify`, 'POST');
  assert.equal(ver.data.job.status, 'verified');

  // 5. .agentpool/ Unified Conductor Migration Bundle tests
  const preInspect = await jfetch('/api/conductor/bundle');
  assert.equal(preInspect.data.exists, false);

  const expRes = await jfetch('/api/conductor/bundle/export', 'POST', {
    nextConductor: 'OpenAI Codex',
    handoffNotes: 'Smoke test handoff note',
    memoryNotes: '- Keep zero-dependency Node sqlite WAL architecture',
  });
  assert.equal(expRes.status, 200);
  assert.equal(expRes.data.ok, true);
  assert.ok(fs.existsSync(path.join(tmpBundle, 'HANDOFF.md')));
  assert.ok(fs.existsSync(path.join(tmpBundle, 'MEMORY.md')));
  assert.ok(fs.existsSync(path.join(tmpBundle, 'STATE.json')));
  assert.ok(fs.existsSync(path.join(tmpBundle, 'RULES.json')));
  assert.ok(fs.existsSync(path.join(tmpBundle, 'checkpoints', 'index.json')));
  assert.ok(expRes.data.counts.blobs >= 2);

  // Re-export without memoryNotes should preserve USER_MEMORY block
  const expRes2 = await jfetch('/api/conductor/bundle/export', 'POST', {});
  assert.equal(expRes2.status, 200);
  const memMd = fs.readFileSync(path.join(tmpBundle, 'MEMORY.md'), 'utf8');
  assert.ok(memMd.includes('Keep zero-dependency Node sqlite WAL architecture'));

  // CLI verify command
  const cliOut = execFileSync(process.execPath, ['src/migrate.mjs', 'verify', '--dir', tmpBundle], { env, encoding: 'utf8' });
  assert.equal(JSON.parse(cliOut).ok, true);

  // Tamper protection check
  const blobFiles = fs.readdirSync(path.join(tmpBundle, 'blobs'));
  assert.ok(blobFiles.length > 0);
  const sampleBlobPath = path.join(tmpBundle, 'blobs', blobFiles[0]);
  const origBlobBuf = fs.readFileSync(sampleBlobPath);
  fs.writeFileSync(sampleBlobPath, Buffer.from('TAMPERED_CONTENT'));
  const badImport = await jfetch('/api/conductor/bundle/import', 'POST', { newConductorId: 'codex' });
  assert.equal(badImport.status, 400);
  assert.equal(badImport.data.ok, false);
  fs.writeFileSync(sampleBlobPath, origBlobBuf);

  // Reset DB then restore via importBundle with newConductorId takeover
  await jfetch('/api/reset', 'POST');
  const afterReset = await jfetch('/api/state');
  assert.ok(!afterReset.data.state.tasks.some((t) => t.id === disp.data.task.id));

  const impRes = await jfetch('/api/conductor/bundle/import', 'POST', { newConductorId: 'codex', newConductorName: 'OpenAI Codex' });
  assert.equal(impRes.status, 200);
  assert.equal(impRes.data.ok, true);
  assert.equal(impRes.data.conductor.agentId, 'codex');
  assert.equal(impRes.data.conductor.connected, true);

  const restoredState = await jfetch('/api/state');
  assert.ok(restoredState.data.state.tasks.some((t) => t.id === disp.data.task.id));
  const restoredCollab = await jfetch('/api/collab/overview');
  const restoredJob = restoredCollab.data.jobs.find((j) => j.id === cj.data.job.id);
  assert.ok(restoredJob);
  const reSignedFetch = await fetch(`${url}${restoredJob.inputUrl}`);
  assert.equal(reSignedFetch.status, 200);

  // 6. MCP stdio tools/list + tools/call
  const mcp = spawn(process.execPath, ['src/mcp.mjs'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const mcpResults = await new Promise((resolve, reject) => {
    const out = {};
    let buf = '';
    mcp.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines.filter(Boolean)) {
        const msg = JSON.parse(line);
        if (msg.id) out[msg.id] = msg.result;
        if (out[2] && out[3] && out[4]) resolve(out);
      }
    });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pool_get_rules', arguments: {} } }) + '\n');
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'pool_export_bundle', arguments: { bundleDir: tmpBundle } } }) + '\n');
    setTimeout(() => reject(new Error('MCP timeout')), 5000);
  });
  assert.equal(mcpResults[2].tools.length, 11);
  assert.ok(JSON.parse(mcpResults[3].content[0].text).migration_spec);
  assert.equal(JSON.parse(mcpResults[4].content[0].text).ok, true);
  mcp.kill();

  // 8. Assign hub task to remote node -> claim -> submit -> verify task feedback sync
  const regAssign = await jfetch('/api/collab/nodes/register', 'POST', { username: 'tester', name: 'WorkBuddy', machine: 'Remote-Test' });
  assert.equal(regAssign.data.ok, true);
  const assignTaskRes = await jfetch('/api/tasks/dispatch', 'POST', { title: '跨机派发闭环测试', mode: 'local', content: 'assign-test' });
  assert.equal(assignTaskRes.data.ok, true);
  const asg = await jfetch(`/api/tasks/${assignTaskRes.data.task.id}/assign`, 'POST', {
    targetKind: 'remote', targetId: regAssign.data.node.id, targetName: '@tester·WorkBuddy', instruction: '请执行闭环测试',
  });
  assert.equal(asg.data.ok, true);
  assert.equal(asg.data.job.checkpointId, assignTaskRes.data.task.checkpointId);
  const clmAsg = await jfetch('/api/collab/jobs/claim', 'POST', { node_id: regAssign.data.node.id, kind: 'remote' });
  assert.equal(clmAsg.data.job.id, asg.data.job.id);
  const subAsg = await jfetch(`/api/collab/jobs/${asg.data.job.id}/submit`, 'POST', { node_id: regAssign.data.node.id, output_content: '闭环回传OK' });
  assert.equal(subAsg.data.ok, true);
  const stAfterAsg = await jfetch('/api/state');
  const syncedTask = stAfterAsg.data.state.tasks.find((x) => x.id === assignTaskRes.data.task.id);
  assert.equal(syncedTask.status, 'done');
  assert.ok(syncedTask.feedbackSummary.includes('闭环回传OK'));

  // 9. Outbound Relay + Fixed Room + E2EE end-to-end sync
  const relayPort = 14330 + Math.floor(Math.random() * 1000);
  const relayUrl = `http://127.0.0.1:${relayPort}`;
  const relaySrv = spawn(process.execPath, ['relay/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(relayPort), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Relay start timeout')), 5000);
    relaySrv.stdout.on('data', (d) => {
      if (d.toString().includes('"ok":true')) { clearTimeout(t); resolve(); }
    });
  });
  try {
    await jfetch('/api/settings', 'POST', { relayUrl, relayRoom: 'smoke-room', relaySecret: 'smoke-e2ee-key' });
    const rReg = await fetch(`${relayUrl}/rooms/smoke-room/nodes/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'relay-user', name: 'WorkBuddy', machine: 'Relay-PC' }),
    }).then((r) => r.json());
    assert.equal(rReg.ok, true);

    const rTask = await jfetch('/api/tasks/dispatch', 'POST', {
      title: 'Relay 长期房间 E2EE 测试', mode: 'remote', target_node_id: rReg.node.id, content: 'secret-relay-payload',
    });
    assert.equal(rTask.data.ok, true);
    await new Promise((r) => setTimeout(r, 800));
    const rClaim = await fetch(`${relayUrl}/rooms/smoke-room/jobs/claim`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: rReg.node.id, kind: 'remote' }),
    }).then((r) => r.json());
    assert.equal(rClaim.ok, true);
    assert.ok(rClaim.job, 'Expected Relay job to be claimed');
    assert.equal(rClaim.job.encrypted, true);

    const rSub = await fetch(`${relayUrl}/rooms/smoke-room/jobs/${rClaim.job.id}/submit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: rReg.node.id, output_content: 'Relay回传完成OK' }),
    }).then((r) => r.json());
    assert.equal(rSub.ok, true);

    const rSync = await jfetch('/api/relay/sync', 'POST', {});
    assert.equal(rSync.data.ok, true);
    assert.equal(rSync.data.connected, true);
    const stRelay = await jfetch('/api/state');
    const syncedRelayTask = stRelay.data.state.tasks.find((x) => x.id === rTask.data.task.id);
    assert.equal(syncedRelayTask.status, 'done');
    assert.ok(syncedRelayTask.feedbackSummary.includes('Relay回传完成OK'));
  } finally {
    relaySrv.kill();
  }

  console.log('ALL SMOKE TESTS PASSED (HTTP + SQLite + Sanitize + Blob + Collab + .agentpool Migration + MCP)');
} finally {
  srv.kill();
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}
