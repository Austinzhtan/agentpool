import fs from 'node:fs';
import path from 'node:path';
import { PORT, PUBLIC_DIR, APP_VERSION } from './config.mjs';
import { getBlobPath, verifyBlobSig } from './storage.mjs';
import * as svc from './poolService.mjs';
import * as collab from './collabService.mjs';
import * as migration from './migrationService.mjs';
import { getRelayStatus, syncRelayOnce } from './relayClient.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > maxBytes) {
        aborted = true;
        const err = Object.assign(new Error('Body too large'), { status: 413 });
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

function getOrigin(req, localPort) {
  const host = req.headers.host || `127.0.0.1:${localPort}`;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${host}`;
}

export async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const reqPath = urlObj.pathname;
  const localPort = req.socket?.localPort || PORT;
  const origin = getOrigin(req, localPort);

  try {
    if (req.method === 'GET' && reqPath === '/api/health') {
      return sendJson(res, 200, { ok: true, version: APP_VERSION, db: 'sqlite-wal', uptime: process.uptime() });
    }
    if (req.method === 'GET' && reqPath === '/api/rules') {
      return sendJson(res, 200, { ok: true, ...svc.getRules() });
    }
    if (req.method === 'GET' && reqPath === '/api/state') {
      return sendJson(res, 200, { ok: true, state: svc.getState() });
    }
    if (req.method === 'GET' && reqPath === '/api/settings') {
      return sendJson(res, 200, { ok: true, settings: svc.getSettings() });
    }
    if (req.method === 'POST' && reqPath === '/api/settings') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, settings: svc.updateSettings(b) });
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/connect') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, conductor: svc.connectConductor(b.agentId) });
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/switch') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, conductor: svc.switchConductor(b.agentId) });
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/disconnect') {
      return sendJson(res, 200, { ok: true, conductor: svc.disconnectConductor() });
    }

    // --- 主控统一文件夹迁移规范 (.agentpool/) ---
    if (req.method === 'GET' && reqPath === '/api/conductor/bundle') {
      return sendJson(res, 200, { ok: true, ...migration.inspectBundle({ origin }) });
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/bundle/export') {
      const b = await readBody(req);
      return sendJson(res, 200, migration.exportBundle({
        projectName: b.projectName,
        nextConductor: b.nextConductor,
        handoffNotes: b.handoffNotes,
        memoryNotes: b.memoryNotes,
        origin,
      }));
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/bundle/import') {
      const b = await readBody(req);
      return sendJson(res, 200, migration.importBundle({
        bundle: b.bundle || null,
        newConductorId: b.newConductorId,
        newConductorName: b.newConductorName,
      }));
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/handoff') {
      const b = await readBody(req);
      return sendJson(res, 200, migration.handoffConductor({
        newConductorId: b.newConductorId,
        nextConductor: b.nextConductor,
        handoffNotes: b.handoffNotes,
        memoryNotes: b.memoryNotes,
        origin,
      }));
    }

    if (req.method === 'POST' && reqPath === '/api/tasks/dispatch') {
      const b = await readBody(req);
      const task = svc.dispatchTask(b);
      return sendJson(res, 200, { ok: true, task, checkpoint_id: task.checkpointId });
    }

    const mLocal = reqPath.match(/^\/api\/tasks\/([^/]+)\/local-handoff$/);
    if (req.method === 'POST' && mLocal) return sendJson(res, 200, { ok: true, task: svc.localHandoff(mLocal[1]) });

    const mAssign = reqPath.match(/^\/api\/tasks\/([^/]+)\/assign$/);
    if (req.method === 'POST' && mAssign) return sendJson(res, 200, { ok: true, ...svc.assignTask(mAssign[1], await readBody(req)) });

    const mOver = reqPath.match(/^\/api\/tasks\/([^/]+)\/overflow-platform$/);
    if (req.method === 'POST' && mOver) return sendJson(res, 200, { ok: true, task: svc.overflowToPlatform(mOver[1]) });

    const mRelay = reqPath.match(/^\/api\/tasks\/([^/]+)\/relay$/);
    if (req.method === 'POST' && mRelay) return sendJson(res, 200, { ok: true, task: svc.relayPlatformTask(mRelay[1]) });

    const mBurn = reqPath.match(/^\/api\/tasks\/([^/]+)\/burn$/);
    if (req.method === 'POST' && mBurn) return sendJson(res, 200, { ok: true, task: svc.burnTask(mBurn[1]) });

    const mAdd = reqPath.match(/^\/api\/tasks\/([^/]+)\/add-budget$/);
    if (req.method === 'POST' && mAdd) return sendJson(res, 200, { ok: true, task: svc.addBudget(mAdd[1]) });

    const mAccept = reqPath.match(/^\/api\/tasks\/([^/]+)\/accept$/);
    if (req.method === 'POST' && mAccept) {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, task: svc.acceptTask(mAccept[1], b.artifact_content) });
    }

    const mWt = reqPath.match(/^\/api\/tasks\/([^/]+)\/worktree$/);
    if (req.method === 'POST' && mWt) {
      return sendJson(res, 200, { ok: true, task: svc.createTaskWorktree(mWt[1]) });
    }
    const mFb = reqPath.match(/^\/api\/tasks\/([^/]+)\/feedback$/);
    if (req.method === 'POST' && mFb) {
      return sendJson(res, 200, { ok: true, task: svc.addTaskFeedback(mFb[1], await readBody(req)) });
    }
    const mGate = reqPath.match(/^\/api\/tasks\/([^/]+)\/gate$/);
    if (req.method === 'POST' && mGate) {
      return sendJson(res, 200, { ok: true, task: svc.resolveTaskGate(mGate[1], await readBody(req)) });
    }

    if (req.method === 'POST' && reqPath === '/api/agents') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, agents: svc.updateAgents(b.agents || []) });
    }
    if (req.method === 'POST' && reqPath === '/api/agents/scan') {
      return sendJson(res, 200, { ok: true, ...svc.scanLocalAgents() });
    }
    if (req.method === 'POST' && reqPath === '/api/agents/instance') {
      return sendJson(res, 200, { ok: true, agent: svc.addAgentInstance(await readBody(req)) });
    }
    if (req.method === 'POST' && reqPath === '/api/agents/instance/delete') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, ...svc.removeAgentInstance(b.id) });
    }
    if (req.method === 'POST' && reqPath === '/api/fee') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, feeRate: svc.updateFeeRate(b.feeRate) });
    }
    if (req.method === 'POST' && reqPath === '/api/reset') {
      return sendJson(res, 200, { ok: true, state: svc.resetAll() });
    }
    if (req.method === 'GET' && reqPath === '/api/conductor/inbox') {
      return sendJson(res, 200, { ok: true, ...svc.readInbox({ markRead: false }) });
    }
    if (req.method === 'POST' && reqPath === '/api/conductor/inbox/read') {
      return sendJson(res, 200, { ok: true, ...svc.readInbox({ markRead: true }) });
    }
    if (req.method === 'GET' && reqPath === '/api/chat/messages') {
      return sendJson(res, 200, { ok: true, messages: svc.getChatMessages() });
    }
    if (req.method === 'POST' && reqPath === '/api/chat/send') {
      return sendJson(res, 200, { ok: true, ...svc.sendChatMessage(await readBody(req)) });
    }

    if (req.method === 'GET' && reqPath === '/api/relay/status') {
      return sendJson(res, 200, { ok: true, ...getRelayStatus() });
    }
    if (req.method === 'POST' && reqPath === '/api/relay/sync') {
      await syncRelayOnce();
      return sendJson(res, 200, { ok: true, ...getRelayStatus() });
    }

    // --- 纯净跨机协作实测接口 (/api/collab/*) ---
    if (req.method === 'GET' && reqPath === '/api/collab/overview') {
      return sendJson(res, 200, { ok: true, ...collab.getOverview(localPort) });
    }
    if (req.method === 'POST' && reqPath === '/api/collab/nodes/register') {
      return sendJson(res, 200, { ok: true, node: collab.registerNode(await readBody(req)) });
    }
    if (req.method === 'POST' && reqPath === '/api/collab/nodes/config') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: true, remoteNodes: collab.updateRemoteNodes(b.nodes || []) });
    }
    const mHb = reqPath.match(/^\/api\/collab\/nodes\/([^/]+)\/heartbeat$/);
    if (req.method === 'POST' && mHb) {
      return sendJson(res, 200, { ok: true, ...collab.heartbeatNode(mHb[1]) });
    }
    if (req.method === 'POST' && reqPath === '/api/collab/jobs') {
      return sendJson(res, 200, { ok: true, job: collab.createJob(await readBody(req)) });
    }
    if (req.method === 'POST' && reqPath === '/api/collab/jobs/claim') {
      return sendJson(res, 200, { ok: true, job: collab.claimJob(await readBody(req)) });
    }
    const mHandoff = reqPath.match(/^\/api\/collab\/jobs\/([^/]+)\/handoff$/);
    if (req.method === 'POST' && mHandoff) {
      return sendJson(res, 200, { ok: true, job: collab.handoffJob(mHandoff[1], await readBody(req)) });
    }
    const mSub = reqPath.match(/^\/api\/collab\/jobs\/([^/]+)\/submit$/);
    if (req.method === 'POST' && mSub) {
      return sendJson(res, 200, { ok: true, job: collab.submitJob(mSub[1], await readBody(req)) });
    }
    const mVer = reqPath.match(/^\/api\/collab\/jobs\/([^/]+)\/verify$/);
    if (req.method === 'POST' && mVer) {
      return sendJson(res, 200, { ok: true, job: collab.verifyJob(mVer[1]) });
    }
    if (req.method === 'POST' && reqPath === '/api/collab/spawn-demo-remote') {
      return sendJson(res, 200, { ok: true, ...collab.spawnDemoRemoteWorker(localPort) });
    }

    const mBlob = reqPath.match(/^\/api\/blobs\/([a-f0-9]{64})$/);
    if (req.method === 'GET' && mBlob) {
      const exp = urlObj.searchParams.get('exp');
      const sig = urlObj.searchParams.get('sig');
      if (!verifyBlobSig(mBlob[1], exp, sig)) return sendJson(res, 403, { ok: false, error: 'Invalid or expired signature' });
      const p = getBlobPath(mBlob[1]);
      if (!p) return sendJson(res, 404, { ok: false, error: 'Blob not found' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return fs.createReadStream(p).pipe(res);
    }
  } catch (err) {
    return sendJson(res, err.status || 500, { ok: false, error: err.message || String(err) });
  }

  const rawRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  if (rawRel === 'topology.html') {
    res.writeHead(302, { Location: '/' });
    return res.end();
  }
  const rel = rawRel;
  const pubRoot = path.resolve(PUBLIC_DIR);
  const filePath = path.resolve(pubRoot, rel);
  if (!filePath.startsWith(pubRoot + path.sep) && filePath !== pubRoot) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}
