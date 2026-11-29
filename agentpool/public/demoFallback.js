// Interactive static preview adapter for GitHub Pages / serverless viewing.
// Activated automatically when backend API endpoints are unavailable.

const AGENT_ROLES = [
  '仅本机协同',
  '本机与他机双向（用于本机+用于他机）',
  '用于他机',
];

const DEFAULT_SETTINGS = {
  defaultCollabMode: 'local',
  pollIntervalMs: 2000,
  maxConcurrentTasks: 6,
  auditRetention: 200,
  heartbeatTimeoutSec: 15,
  leaseTimeoutSec: 120,
  cockpitMaxInstances: 4,
  envelopeMaxKb: 4,
  signTtlSec: 7200,
  sanitizeEnabled: true,
  verifySha256OnImport: true,
  autoExportBundle: false,
  autoConductorSwitch: true,
};

function makeInitialState() {
  return {
    interceptedCount: 2,
    relayCount: 3,
    conductor: { connected: true, agentId: 'agy', agentName: 'Google Antigravity', connectedAt: '12:00:00' },
    settings: { ...DEFAULT_SETTINGS },
    agents: [
      { id: 'agy', name: 'Google Antigravity', role: AGENT_ROLES[1], minK: 100, maxK: 8000, inUsedK: 420, outUsedK: 185, localUsed24hK: 420, localTotalK: 2850, usageSource: '静态演示日志', status: '已探测 · 演示模式', detectedPath: '~/.gemini/antigravity' },
      { id: 'claude', name: 'Claude Code', role: AGENT_ROLES[0], minK: 50, maxK: 2000, inUsedK: 180, outUsedK: 95, localUsed24hK: 180, localTotalK: 940, usageSource: '静态演示日志', status: '已探测 · 演示模式', detectedPath: '~/.claude.json' },
      { id: 'codex', name: 'OpenAI Codex', role: AGENT_ROLES[2], minK: 20, maxK: 1500, inUsedK: 95, outUsedK: 60, localUsed24hK: 95, localTotalK: 620, usageSource: '静态演示日志', status: '已探测 · 演示模式', detectedPath: '~/.codex' },
    ],
    tasks: [
      { id: 't1', title: '官网落地页批量结构化巡检', sourceProject: 'demo-web-project', checkpointId: 'CP-8841', mode: 'local', estK: 850, usedK: 520, maxK: 1200, status: 'running', envelopeKB: 2.1, rawKB: 4200, blobSha256: 'a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890', chain: ['Google Antigravity (主控)', '本机协同 → Claude Code (本机)'], feedbackSummary: null },
      { id: 't2', title: '日报数据清洗与异常归因分析', sourceProject: 'analytics-pipeline', checkpointId: 'CP-8842', mode: 'remote', estK: 3600, usedK: 1800, maxK: 4000, status: 'running', envelopeKB: 2.4, rawKB: 12800, blobSha256: 'f0e1d2c3b4a59687f0e1d2c3b4a59687f0e1d2c3b4a59687f0e1d2c3b4a59687', chain: ['Google Antigravity (主控)', 'Cloudflare Tunnel [Checkpoint #1]', '他机节点 (Remote-PC-B)'], feedbackSummary: null },
      { id: 't3', title: 'API 错误码文档自动补全单测', sourceProject: 'agentpool-core', checkpointId: 'CP-8839', mode: 'local', estK: 120, usedK: 96, maxK: 180, status: 'done', envelopeKB: 1.8, rawKB: 640, blobSha256: null, chain: ['Google Antigravity (主控)', '本机协同 → OpenAI Codex (本机)'], feedbackSummary: '本机协同完成，消耗 96K Tokens，已回流至 agentpool-core 窗口：14 条单测通过。' },
    ],
    auditLogs: [
      '12:00:02 [脱敏] 任务 t2 外发他机前自动剔除 .env.local 密钥引用',
      '12:00:03 [协同] t2 已通过 Checkpoint #1 派发至他机节点执行',
    ],
  };
}

let demoState = makeInitialState();
let demoBundle = null;
let demoCollab = {
  lanUrls: ['https://demo-tunnel.trycloudflare.com'],
  localNodes: demoState.agents.map((a) => ({ id: a.id, name: a.name, status: a.status })),
  remoteNodes: [
    { id: 'worker-RemotePC', name: '他机节点-WorkerB', kind: 'remote', machine: 'Remote-PC-B', role: AGENT_ROLES[1], minK: 20, maxK: 4000, inUsedK: 240, outUsedK: 150, status: 'online', lastSeen: new Date().toISOString() },
  ],
  jobs: [
    {
      id: 'job-demo-1',
      title: '跨机协作演示：官网转化漏斗日志摘要',
      targetKind: 'remote',
      targetNodeId: 'worker-RemotePC',
      fromNode: 'Google Antigravity',
      inputSha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      inputUrl: '#demo-blob',
      outputSha256: '4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a',
      outputPreview: '[他机节点-WorkerB @ Remote-PC-B] 已通过 Cloudflare Tunnel 拉取 SHA-256 指针并完成摘要生成。',
      checkpointId: 'CP-7701',
      status: 'completed',
      leaseHolder: 'worker-RemotePC',
      events: [
        '12:01:00 [本机主控] 登记指针 SHA-256: 9f86d081884c... (1.8KB)，目标: 他机节点',
        '12:01:02 [worker-RemotePC] 领取任务租约，通过签名 URL 拉取脱敏资料',
        '12:01:06 [worker-RemotePC] 回传产物 SHA-256: 4b227777d4dd... (412B)',
      ],
    },
  ],
};

function buildDemoBundle(opts = {}) {
  const exportedAt = new Date().toISOString();
  const handoffNotes = opts.handoffNotes || '保持本机免费协同优先，未完成检查点请按指针 SHA-256 继续执行。';
  const takeaway = `你现在是本项目的接管主控 Agent，请按以下步骤完成无缝迁移：\n1. 读取项目目录下的 .agentpool/HANDOFF.md、.agentpool/MEMORY.md、.agentpool/RULES.json 和 .agentpool/STATE.json；\n2. 调用 MCP 工具 pool_import_bundle（或 POST /api/conductor/bundle/import）校验 Blobs 并载入状态；\n3. 检查 checkpoints/ 中的断点继续执行。`;
  demoBundle = {
    exists: true,
    bundleDir: '.agentpool (浏览器演示预览)',
    valid: true,
    errors: [],
    warnings: [],
    files: ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/', 'blobs/'],
    summary: {
      schemaVersion: '1.0',
      project: 'agentpool',
      exportedAt,
      conductor: demoState.conductor,
      counts: { agents: demoState.agents.length, tasks: demoState.tasks.length, checkpoints: demoState.tasks.length, collabJobs: demoCollab.jobs.length, blobs: 2, verifiedBlobs: 2 },
    },
    handoffMarkdown: `# agentpool · 主控台交接入口 (HANDOFF)\n\n- **导出时间**: ${exportedAt}\n- **原主控**: ${demoState.conductor.agentName}\n- **目标接管**: ${opts.nextConductor || '任意新主控 Agent'}\n- **交接备注**: ${handoffNotes}`,
    memoryMarkdown: `# agentpool · 结构化长期记忆 (MEMORY)\n\n- **最近导出**: ${exportedAt}\n- **主控**: ${demoState.conductor.agentName}\n- **人工记忆区**:\n${opts.memoryNotes || '- 演示模式：所有数据保存于浏览器内存，本地运行 node src/server.mjs 将写入真实磁盘 .agentpool/ 目录。'}`,
    takeoverPrompt: takeaway,
    counts: { agents: demoState.agents.length, tasks: demoState.tasks.length, checkpoints: demoState.tasks.length, collabJobs: demoCollab.jobs.length, blobs: 2 },
  };
  return demoBundle;
}

export async function handleDemoApi(url, method = 'GET', body = null) {
  const path = url.replace(/^\.\//, '/').split('?')[0];
  if (path === '/api/state') return { ok: true, state: demoState };
  if (path === '/api/settings') {
    if (method === 'POST') demoState.settings = { ...demoState.settings, ...(body || {}) };
    return { ok: true, settings: demoState.settings };
  }
  if (path === '/api/reset') { demoState = makeInitialState(); demoBundle = null; return { ok: true, state: demoState }; }
  if (path === '/api/conductor/connect') {
    const a = demoState.agents.find((x) => x.id === body?.agentId) || demoState.agents[0];
    demoState.conductor = { connected: true, agentId: a.id, agentName: a.name, connectedAt: new Date().toTimeString().slice(0, 8) };
    return { ok: true, conductor: demoState.conductor };
  }
  if (path === '/api/conductor/switch') {
    const a = demoState.agents.find((x) => x.id === body?.agentId) || demoState.agents[0];
    demoState.conductor = { ...demoState.conductor, connected: true, agentId: a.id, agentName: a.name };
    demoState.auditLogs.push(`${new Date().toTimeString().slice(0, 8)} [主控更换] 主控 Agent 已切换为 ${a.name}`);
    return { ok: true, conductor: demoState.conductor };
  }
  if (path === '/api/conductor/disconnect') { demoState.conductor.connected = false; return { ok: true, conductor: demoState.conductor }; }
  if (path === '/api/conductor/bundle') return { ok: true, ...(demoBundle || { exists: false, bundleDir: '.agentpool (点击导出体验)', valid: false, takeoverPrompt: buildDemoBundle().takeoverPrompt }) };
  if (path === '/api/conductor/bundle/export') return { ok: true, ...buildDemoBundle(body || {}) };
  if (path === '/api/conductor/bundle/import') return { ok: true, conductor: demoState.conductor, verifiedBlobs: 2 };
  if (path === '/api/tasks/dispatch') {
    const maxK = Math.max(100, Number(body?.max_k) || 1200);
    const estK = Math.round(maxK * 0.6);
    const task = {
      id: 't' + Date.now(),
      title: body?.title || '演示协同任务',
      sourceProject: 'demo-project',
      checkpointId: `CP-${Math.floor(1000 + Math.random() * 9000)}`,
      mode: body?.mode === 'remote' ? 'remote' : 'local',
      estK,
      usedK: Math.round(estK * 0.15),
      maxK,
      status: 'running',
      envelopeKB: 2.0,
      rawKB: 1200,
      chain: [`${demoState.conductor.agentName} (主控)`],
      feedbackSummary: null,
    };
    demoState.tasks.unshift(task);
    return { ok: true, task };
  }
  const mTask = path.match(/^\/api\/tasks\/([^/]+)\/(.+)$/);
  if (mTask) {
    const t = demoState.tasks.find((x) => x.id === mTask[1]);
    if (t) {
      const act = mTask[2];
      if (act === 'local-handoff') { t.chain.push('本机协同 → Claude Code (本机)'); demoState.relayCount += 1; }
      else if (act === 'overflow-platform') { t.mode = 'remote'; t.chain.push('转交他机 [Checkpoint]', '他机节点 (Cloudflare Tunnel)'); demoState.relayCount += 1; }
      else if (act === 'relay') { t.chain.push('接力 [Checkpoint]', '他机节点 (Cloudflare Tunnel)'); demoState.relayCount += 1; }
      else if (act === 'burn') { t.usedK = Math.min(t.maxK, t.usedK + Math.round(t.maxK * 0.25)); if (t.usedK >= t.maxK) t.status = 'paused'; }
      else if (act === 'add-budget') { t.maxK += Math.round(t.maxK * 0.3); t.status = 'running'; }
      else if (act === 'accept') { t.status = 'done'; t.feedbackSummary = `协同验收完成 (${t.checkpointId})，消耗 ${t.usedK}K Tokens。`; }
      return { ok: true, task: t };
    }
  }
  if (path === '/api/agents') { demoState.agents = body?.agents || demoState.agents; return { ok: true, agents: demoState.agents }; }
  if (path === '/api/agents/scan') return { ok: true, agents: demoState.agents };
  if (path === '/api/collab/overview') return { ok: true, ...demoCollab };
  if (path === '/api/collab/nodes/config') { demoCollab.remoteNodes = body?.nodes || demoCollab.remoteNodes; return { ok: true, remoteNodes: demoCollab.remoteNodes }; }
  if (path === '/api/collab/spawn-demo-remote') {
    if (!demoCollab.remoteNodes.some((n) => n.id === 'worker-RemotePC-2')) {
      demoCollab.remoteNodes.push({ id: 'worker-RemotePC-2', name: '演示他机节点-WorkerC', kind: 'remote', machine: 'Cloudflare-Tunnel-Node', role: AGENT_ROLES[1], minK: 20, maxK: 4000, inUsedK: 0, outUsedK: 0, status: 'online' });
    }
    return { ok: true, spawned: true };
  }
  return { ok: true };
}
