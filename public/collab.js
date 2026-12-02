import { handleDemoApi } from './demoFallback.js';

let overview = null;
let isDemoMode = window.location.protocol === 'file:' || window.location.search.includes('demo=1');

async function api(url, method = 'GET', body = null) {
  const relUrl = url.startsWith('/') ? `.${url}` : url;
  if (isDemoMode) return handleDemoApi(relUrl, method, body);
  try {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(relUrl, opts);
    const ct = r.headers.get('content-type') || '';
    if (!r.ok && !ct.includes('application/json')) throw new Error('Static host fallback');
    return await r.json();
  } catch {
    if (!isDemoMode) {
      isDemoMode = true;
      document.getElementById('demo-banner')?.classList.remove('hidden');
    }
    return handleDemoApi(relUrl, method, body);
  }
}

async function refresh() {
  const data = await api('/api/collab/overview');
  if (!data.ok) return;
  overview = data;
  render();
}

function escapeHtml(str) {
  return String(str || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function renderTargets() {
  const kind = document.getElementById('c-kind').value;
  const sel = document.getElementById('c-target');
  const prev = sel.value;
  const list = kind === 'remote' ? overview.remoteNodes : overview.localNodes;
  sel.innerHTML = `<option value="">自动匹配在线${kind === 'remote' ? '他机' : '本机'}节点</option>` +
    list.map((n) => `<option value="${n.id}">${escapeHtml(n.name)}${n.username ? ` (@${escapeHtml(n.username)})` : ''}${n.machine ? ` (${escapeHtml(n.machine)})` : ''}</option>`).join('');
  if (prev) sel.value = prev;
}

function updateRemotePrompt() {
  const isPublic = window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost';
  const baseUrl = isPublic ? window.location.origin : (overview?.lanUrls?.[0] || window.location.origin);
  document.getElementById('lan-url').textContent = baseUrl;

  const alias = (document.getElementById('remote-alias')?.value || '朋友的Agent').trim();
  const nodeId = `agent-${alias.replace(/\s+/g, '')}`;
  const prompt = `请接入跨机协作平台 (${baseUrl}) 作为外部协作节点：
1. 调用 POST ${baseUrl}/api/collab/nodes/register，JSON: {"id":"${nodeId}","name":"${alias}","machine":"Remote-Agent"} 注册上线；
2. 调用 POST ${baseUrl}/api/collab/jobs/claim，JSON: {"node_id":"${nodeId}","kind":"remote"} 领取待办任务；
3. 若领到任务，GET ${baseUrl}<inputUrl> 读取资料并校验 inputSha256，完成后调用 POST ${baseUrl}/api/collab/jobs/<jobId>/submit，JSON: {"node_id":"${nodeId}","output_content":"你的处理结果"} 回传。`;
  const box = document.getElementById('remote-prompt-box');
  if (box && document.activeElement !== box) box.value = prompt;
}

function render() {
  updateRemotePrompt();

  document.getElementById('local-nodes').innerHTML = overview.localNodes.map((n) => `
    <div class="node-item">
      <div><strong>${escapeHtml(n.name)}</strong></div>
      <span class="badge badge-done">${escapeHtml(n.status)}</span>
    </div>`).join('');

  document.getElementById('remote-nodes').innerHTML = overview.remoteNodes.length
    ? overview.remoteNodes.map((n) => `
      <div class="node-item">
        <div><strong>${escapeHtml(n.name)}</strong> <span class="muted">(${escapeHtml(n.machine)})</span></div>
        <span class="badge ${n.status === 'online' ? 'badge-done' : 'badge-paused'}">${n.status === 'online' ? '在线' : '离线'}</span>
      </div>`).join('')
    : '<div class="muted">暂无他机接入，可点击上方按钮启动真实外部 Worker 进程</div>';

  renderTargets();

  document.getElementById('collab-jobs').innerHTML = overview.jobs.length
    ? overview.jobs.map((j) => {
      const badge = j.status === 'verified' ? '<span class="badge badge-done">✓ 已验收回流</span>'
        : j.status === 'completed' ? '<span class="badge badge-run">待本机主控验收</span>'
        : j.status === 'claimed' ? '<span class="badge badge-mid">执行中</span>'
        : '<span class="badge badge-low">待领取</span>';
      return `
      <div class="task-card">
        <div class="task-top">
          <div class="task-title"><span>${escapeHtml(j.title)}</span>${badge}</div>
          <div class="muted">检查点 <strong>${escapeHtml(j.checkpointId)}</strong> · 输入 SHA-256: <code>${escapeHtml(j.inputSha256.slice(0, 12))}...</code></div>
        </div>
        <div class="timeline">${j.events.map(escapeHtml).join('<br/>')}</div>
        ${j.outputPreview ? `<div class="preview-box"><strong>回传产物预览：</strong>\n${escapeHtml(j.outputPreview)}</div>` : ''}
        <div class="task-actions">
          ${j.status === 'open' && j.targetKind === 'local' ? `<button class="btn btn-sm" onclick="window.simLocalExec('${j.id}', '${j.targetNodeId || 'workbuddy'}')">模拟本机 Agent 领单并回传</button>` : ''}
          ${j.status === 'open' && j.targetKind === 'local' ? `<button class="btn btn-warn btn-sm" onclick="window.handoffRemote('${j.id}')">转交他机节点接力</button>` : ''}
          ${j.status === 'completed' ? `<button class="btn btn-ok btn-sm" onclick="window.verifyJob('${j.id}')">本机主控回读并校验验收</button>` : ''}
        </div>
      </div>`;
    }).join('')
    : '<div class="card muted">暂无协作任务，请在上方发起一条测试任务。</div>';
}

document.getElementById('c-kind').addEventListener('change', renderTargets);

document.getElementById('remote-alias').addEventListener('input', updateRemotePrompt);
document.getElementById('btn-copy-remote-prompt').addEventListener('click', () => {
  const box = document.getElementById('remote-prompt-box');
  box.select();
  navigator.clipboard?.writeText(box.value).catch(() => {});
  document.getElementById('remote-copy-tip').classList.remove('hidden');
  setTimeout(() => document.getElementById('remote-copy-tip').classList.add('hidden'), 1500);
});

document.getElementById('btn-spawn-remote').addEventListener('click', async () => {
  await api('/api/collab/spawn-demo-remote', 'POST');
  setTimeout(refresh, 800);
});

document.getElementById('collab-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/collab/jobs', 'POST', {
    title: document.getElementById('c-title').value.trim(),
    target_kind: document.getElementById('c-kind').value,
    target_node_id: document.getElementById('c-target').value || null,
    content: document.getElementById('c-content').value,
  });
  await refresh();
});

window.simLocalExec = async (jobId, nodeId) => {
  await api('/api/collab/jobs/claim', 'POST', { node_id: nodeId, kind: 'local' });
  await api(`/api/collab/jobs/${jobId}/submit`, 'POST', {
    node_id: nodeId,
    output_content: `[本机 ${nodeId}] 已完成本地协同处理并回传结果。`,
  });
  await refresh();
};

window.handoffRemote = async (jobId) => {
  await api(`/api/collab/jobs/${jobId}/handoff`, 'POST', { next_kind: 'remote', summary: '本机转交他机' });
  await refresh();
};

window.verifyJob = async (jobId) => {
  await api(`/api/collab/jobs/${jobId}/verify`, 'POST');
  await refresh();
};

refresh();
setInterval(() => {
  if (isDemoMode) return;
  const t = document.activeElement?.tagName;
  if (t !== 'INPUT' && t !== 'SELECT' && t !== 'TEXTAREA') refresh();
}, 1500);
