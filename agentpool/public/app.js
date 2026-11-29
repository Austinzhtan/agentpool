import { handleDemoApi } from './demoFallback.js';

const AGENT_ROLES = [
  '仅本机协同',
  '本机与他机双向（用于本机+用于他机）',
  '用于他机',
];

let state = null;
let collabOverview = { remoteNodes: [], lanUrls: [] };
let bundleInfo = null;
let previewTab = null;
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
    const res = await fetch(relUrl, opts);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok && !ct.includes('application/json')) throw new Error('Static host fallback');
    const data = await res.json();
    if (!data.ok && data.error) alert(data.error);
    return data;
  } catch {
    if (!isDemoMode) {
      isDemoMode = true;
      document.getElementById('demo-banner')?.classList.remove('hidden');
      const sb = document.getElementById('sync-badge');
      if (sb) sb.textContent = '● 静态演示模式';
    }
    return handleDemoApi(relUrl, method, body);
  }
}

async function syncState() {
  const [data, bData, cData] = await Promise.all([
    api('/api/state'),
    api('/api/conductor/bundle'),
    api('/api/collab/overview'),
  ]);
  if (data.ok) state = data.state;
  if (bData.ok) bundleInfo = bData;
  if (cData.ok) collabOverview = cData;
  renderAll();
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function renderAll() {
  if (!state) return;
  renderConductorPanel();
  renderMigrationPanel();
  renderProjects();
  renderExecPage();
  renderFeaturesPage();
}

function renderConductorPanel() {
  const c = state.conductor;
  const el = document.getElementById('conductor-panel');
  const local24hK = state.agents.reduce((s, a) => s + (a.localUsed24hK || 0), 0);
  const localTotK = state.agents.reduce((s, a) => s + (a.localTotalK || 0), 0);
  const remoteTotK = (collabOverview.remoteNodes || []).reduce((s, n) => s + (n.outUsedK || 0), 0);

  if (!c.connected) {
    const origin = window.location.origin;
    const promptText = `请连接本机 agentpool 中控台 (${origin})：\n1. 调用 GET ${origin}/api/rules 读取协同与脱敏规则，并调用 POST ${origin}/api/conductor/connect 注册主控身份；\n2. 优先在本机多 Agent（含 Cockpit Tools 多开实例）免费协同；需要跨机时通过 Cloudflare Tunnel 指针派发给他机节点；\n3. 更换主控或交接项目时，调用 POST ${origin}/api/conductor/bundle/export 导出 .agentpool/ 结构化记忆包。`;
    el.innerHTML = `
      <div class="setup-grid">
        <div class="setup-block">
          <h4>一、说明需求（将下列提示词输入至本机主控 Agent 中）</h4>
          <textarea id="prompt-copy-box" class="prompt-box" readonly>${escapeHtml(promptText)}</textarea>
          <div style="margin-top:8px;display:flex;gap:8px;align-items:center;">
            <button class="btn btn-primary btn-sm" onclick="window.copyPrompt()">复制提示词</button>
            <span id="copy-tip" class="muted hidden">已复制到剪贴板</span>
          </div>
        </div>
        <div class="setup-block">
          <h4>二、进程监督（扫描本机 Agent 并同步至具体任务执行页）</h4>
          <div class="pulse-row"><span class="pulse-dot"></span><span>正在监测本机主控 Agent 接入...</span></div>
          <div class="muted">已探测本机 Agent：${state.agents.map((a) => escapeHtml(a.name)).join('、')}</div>
          <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <select id="connect-agent-sel" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;">
              ${state.agents.map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('')}
            </select>
            <button class="btn btn-ok btn-sm" onclick="window.connectConductor()">接入为主控 Agent</button>
            <button class="btn btn-sm" onclick="window.scanAgents()">扫描本机 Agent</button>
          </div>
        </div>
      </div>`;
    return;
  }

  el.innerHTML = `
    <div class="connected-bar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="badge badge-done">✓ 接入完成</span>
        <strong>当前主控 Agent：${escapeHtml(c.agentName)}</strong>
        <span class="muted">接入时间 ${escapeHtml(c.connectedAt || '刚刚')}</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="muted">更换主控 Agent：</span>
        <select id="switch-conductor-sel" onchange="window.switchConductor(this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;">
          ${state.agents.map((a) => `<option value="${a.id}" ${a.id === c.agentId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
        </select>
        <button class="btn btn-sm" onclick="window.scanAgents()">重新扫描本机 Agent</button>
        <button class="btn btn-ghost btn-sm" onclick="window.disconnectConductor()">查看接入提示词</button>
      </div>
    </div>
    <div class="connected-stats">
      <div>
        <div class="kpi-label">本机实测消耗 Token（日志扫描）</div>
        <div style="font-size:20px;font-weight:700;margin-top:2px;">${localTotK}K <span class="muted" style="font-weight:400;">(近24h ${local24hK}K · 他机输出 ${remoteTotK}K)</span></div>
      </div>
      <div>
        <div class="kpi-label">本机在线 Agent（已同步至具体任务执行页）</div>
        <div class="agent-chips">
          ${state.agents.map((a) => `<span class="agent-chip"><span class="online-dot"></span>${escapeHtml(a.name)}${a.id === c.agentId ? ' (主控)' : ''}</span>`).join('')}
        </div>
      </div>
    </div>`;
}

function renderMigrationPanel() {
  const el = document.getElementById('migration-panel');
  if (!el) return;
  const b = bundleInfo || { exists: false, files: [] };
  const expectedFiles = ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/', 'blobs/'];
  const presentSet = new Set(b.files || []);
  const summary = b.summary;

  let previewContent = '';
  if (previewTab === 'handoff') previewContent = b.handoffMarkdown || '尚未导出 HANDOFF.md，请先点击「一键导出至 .agentpool/」。';
  else if (previewTab === 'memory') previewContent = b.memoryMarkdown || '尚未导出 MEMORY.md，请先点击「一键导出至 .agentpool/」。';
  else if (previewTab === 'prompt') previewContent = b.takeoverPrompt || '';

  el.innerHTML = `
    <div class="card-head" style="margin-bottom:8px;">
      <div>
        <h3>📦 主控台统一文件夹迁移规范（<code>.agentpool/</code>）</h3>
        <div class="muted">更换主控 Agent 时，新主控只需读取项目下的 <code>.agentpool/</code> 即可无缝迁移全部记忆、检查点、规则与 SHA-256 指针资料。</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-primary btn-sm" onclick="window.exportConductorBundle()">一键导出至 .agentpool/</button>
        <button class="btn btn-ok btn-sm" onclick="window.importConductorBundle()" ${b.exists ? '' : 'disabled'}>从 .agentpool/ 导入接管</button>
      </div>
    </div>

    <div class="bundle-files">
      ${expectedFiles.map((f) => `<span class="bundle-pill ${b.exists && (presentSet.has(f) || presentSet.has('lobs/')) ? '' : 'missing'}">${b.exists && (presentSet.has(f) || presentSet.has('lobs/')) ? '✓' : '○'} .agentpool/${f}</span>`).join('')}
      ${summary ? `<span class="muted" style="align-self:center;margin-left:6px;">最近导出: ${escapeHtml(summary.exportedAt?.slice(0, 19).replace('T', ' '))} · ${summary.counts.tasks} 任务 · ${summary.counts.blobs} Blobs 校验通过</span>` : '<span class="muted" style="align-self:center;margin-left:6px;">尚未生成 .agentpool/ 快照</span>'}
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;">
      <input id="handoff-note-input" type="text" placeholder="可选：给下一任主控 Agent 留下交接备注..." style="flex:1;min-width:220px;padding:6px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;" />
      <button class="btn btn-sm" onclick="window.togglePreview('prompt')">${previewTab === 'prompt' ? '收起接管提示词' : '新主控零命令行接管提示词'}</button>
      <button class="btn btn-sm" onclick="window.togglePreview('handoff')">${previewTab === 'handoff' ? '收起 HANDOFF.md' : '预览 HANDOFF.md'}</button>
      <button class="btn btn-sm" onclick="window.togglePreview('memory')">${previewTab === 'memory' ? '收起 MEMORY.md' : '预览 MEMORY.md'}</button>
    </div>

    ${previewTab ? `
      <div style="margin-top:10px;">
        ${previewTab === 'prompt' ? `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span class="muted">将以下提示词复制给任意新主控 Agent，即可直接接管：</span>
            <button class="btn btn-primary btn-sm" onclick="window.copyTakeoverPrompt()">复制接管提示词</button>
          </div>
          <textarea id="takeover-prompt-box" class="prompt-box" readonly>${escapeHtml(previewContent)}</textarea>
        ` : `<pre class="bundle-preview">${escapeHtml(previewContent)}</pre>`}
      </div>` : ''}
  `;
}

function renderProjects() {
  const running = state.tasks.filter((t) => t.status !== 'done').length;
  const localCnt = state.tasks.filter((t) => t.mode === 'local').length;
  const onlineRemote = (collabOverview.remoteNodes || []).filter((n) => n.status === 'online').length;
  document.getElementById('project-kpis').innerHTML = `
    <div class="kpi-card"><div class="kpi-label">运行中协同任务</div><div class="kpi-value">${running}</div><div class="kpi-sub">本机协同 ${localCnt} 个 · 在线他机 ${onlineRemote} 个</div></div>
    <div class="kpi-card"><div class="kpi-label">协同 / 断点接力次数</div><div class="kpi-value">${state.relayCount}</div><div class="kpi-sub">本机优先 · 跨机直连</div></div>
    <div class="kpi-card"><div class="kpi-label">出站拦截敏感凭证</div><div class="kpi-value">${state.interceptedCount}</div><div class="kpi-sub">外发前自动脱敏 [REDACTED]</div></div>
    <div class="kpi-card"><div class="kpi-label">指针节省上下文</div><div class="kpi-value">99.9%</div><div class="kpi-sub">仅传 ~2 KB SHA-256 信封</div></div>
  `;

  document.getElementById('audit-drawer').innerHTML = state.auditLogs.slice().reverse().map((l) => `<div class="audit-item">${escapeHtml(l)}</div>`).join('');

  document.getElementById('task-list').innerHTML = state.tasks.map((t) => {
    const pct = Math.min(100, Math.round((t.usedK / Math.max(1, t.maxK)) * 100));
    const fillCls = pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : '';
    const modeBadge = t.mode === 'local' ? '<span class="badge badge-local">🏠 本机协同</span>' : '<span class="badge badge-platform">🌐 他机跨机协同</span>';
    const statusBadge = t.status === 'done' ? '<span class="badge badge-done">已验收完成</span>' : t.status === 'paused' ? '<span class="badge badge-paused">100% 阈值暂停</span>' : '<span class="badge badge-run">执行中</span>';

    return `
      <div class="task-card">
        <div class="task-top">
          <div class="task-title"><span>${escapeHtml(t.title)}</span>${modeBadge}${statusBadge}</div>
          <div class="muted">检查点 <strong>${escapeHtml(t.checkpointId || 'CP-0000')}</strong> · 指针 <strong>${t.envelopeKB} KB</strong></div>
        </div>
        <div class="relay-chain"><strong>协同链路：</strong>${t.chain.map(escapeHtml).join(' → ')}</div>
        <div class="progress-wrap">
          <div class="progress-meta"><span>已用 ${t.usedK}K / 预估 ${t.estK}K / 上限 ${t.maxK}K Tokens</span><span>${pct}%</span></div>
          <div class="progress-bar"><div class="progress-fill ${fillCls}" style="width:${pct}%"></div></div>
        </div>
        <div class="task-actions">
          ${t.status === 'running' && t.mode === 'local' ? `
            <button class="btn btn-sm" onclick="window.actLocalHandoff('${t.id}')">本机切换 Agent 协同</button>
            <button class="btn btn-warn btn-sm" onclick="window.actOverflow('${t.id}')">保存检查点 → 转交他机协同</button>
            <button class="btn btn-ok btn-sm" onclick="window.actComplete('${t.id}')">主控回读并验收</button>` :
            t.status === 'running' ? `
            <button class="btn btn-warn btn-sm" onclick="window.actRelay('${t.id}')">断点自动接力</button>
            <button class="btn btn-sm" onclick="window.actBurn('${t.id}')">推进消耗 (+25%)</button>
            <button class="btn btn-ok btn-sm" onclick="window.actComplete('${t.id}')">主控回读并验收</button>` :
            t.status === 'paused' ? `
            <button class="btn btn-primary btn-sm" onclick="window.actAddBudget('${t.id}')">放宽 30% Token 上限继续</button>
            <button class="btn btn-ok btn-sm" onclick="window.actComplete('${t.id}')">按当前进度回读验收</button>` :
            `<span class="muted">SHA-256 验收通过 · 实耗 ${t.usedK}K Tokens</span>`}
        </div>
        ${t.feedbackSummary ? `<div class="feedback-box">↩️ <strong>已回馈至本机项目窗口：</strong>${escapeHtml(t.feedbackSummary)}</div>` : ''}
      </div>`;
  }).join('');
}

function updatePoolRemotePrompt() {
  const isPublic = window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost';
  const baseUrl = isPublic ? window.location.origin : (collabOverview?.lanUrls?.[0] || window.location.origin);
  const alias = (document.getElementById('pool-remote-alias')?.value || '朋友的Agent').trim();
  const nodeId = `agent-${alias.replace(/\s+/g, '')}`;
  const box = document.getElementById('pool-remote-prompt');
  if (box && document.activeElement !== box) {
    box.value = `请接入 agentpool 协同中枢 (${baseUrl}) 作为他机协作节点：\n1. POST ${baseUrl}/api/collab/nodes/register {"id":"${nodeId}","name":"${alias}","machine":"Remote-Agent"} 注册上线（本机 HTML 将自动识别并刷新）；\n2. POST ${baseUrl}/api/collab/jobs/claim {"node_id":"${nodeId}","kind":"remote"} 领取待办任务、校验 SHA-256 指针并回传结果。`;
  }
}

function renderExecPage() {
  updatePoolRemotePrompt();

  // 本机 Agent 表格
  document.getElementById('agent-matrix-body').innerHTML = state.agents.map((a, idx) => {
    const inUsed = a.inUsedK || 0;
    const outUsed = a.outUsedK || 0;
    const inPct = Math.min(100, Math.round((inUsed / Math.max(1, a.maxK)) * 100));
    const outPct = Math.min(100, Math.round((outUsed / Math.max(1, a.maxK)) * 100));
    return `
    <tr>
      <td><strong>${escapeHtml(a.name)}</strong> ${a.id === state.conductor.agentId ? '<span class="badge badge-done">主控</span>' : ''}</td>
      <td><select onchange="window.updateAgentRole(${idx}, this.value)">${AGENT_ROLES.map((r) => `<option value="${r}" ${a.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
      <td><input type="number" min="1" value="${a.minK}" onchange="window.updateAgentMinMax(${idx}, 'minK', this.value)" /></td>
      <td><input type="number" min="10" value="${a.maxK}" onchange="window.updateAgentMinMax(${idx}, 'maxK', this.value)" /></td>
      <td>
        <div class="mini-prog-group">
          <div class="mini-prog-meta mini-prog-head">
            <span>实测：${a.localTotalK > 0 ? `近24h <strong>${a.localUsed24hK}K</strong> / 累计 <strong>${a.localTotalK}K</strong>` : `0K (${escapeHtml(a.usageSource)})`}</span>
          </div>
          <div>
            <div class="mini-prog-meta"><span>输入精度：${inUsed}K / Min ${a.minK}K</span><span>${inPct}%</span></div>
            <div class="mini-bar"><div class="mini-fill-buy" style="width:${inPct}%"></div></div>
          </div>
          <div>
            <div class="mini-prog-meta"><span>输出精度：${outUsed}K / Max ${a.maxK}K</span><span>${outPct}%</span></div>
            <div class="mini-bar"><div class="mini-fill-sell" style="width:${outPct}%"></div></div>
          </div>
        </div>
      </td>
      <td class="muted" title="${escapeHtml(a.detectedPath || '')}">${escapeHtml(a.status)}</td>
    </tr>`;
  }).join('');

  // 他机 Agent 表格（输出 Min/Max 对应本机输入 Min/Max）
  const remoteNodes = collabOverview.remoteNodes || [];
  document.getElementById('remote-matrix-body').innerHTML = remoteNodes.length
    ? remoteNodes.map((n, idx) => {
      const inUsed = n.inUsedK || 0;
      const outUsed = n.outUsedK || 0;
      const outPct = Math.min(100, Math.round((outUsed / Math.max(1, n.maxK)) * 100));
      const inPct = Math.min(100, Math.round((inUsed / Math.max(1, n.maxK)) * 100));
      return `
      <tr>
        <td><strong>${escapeHtml(n.name)}</strong> <div class="muted" style="font-size:11px;">${escapeHtml(n.machine)}</div></td>
        <td><select onchange="window.updateRemoteRole(${idx}, this.value)">${AGENT_ROLES.map((r) => `<option value="${r}" ${n.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
        <td><input type="number" min="1" value="${n.minK}" onchange="window.updateRemoteMinMax(${idx}, 'minK', this.value)" /></td>
        <td><input type="number" min="10" value="${n.maxK}" onchange="window.updateRemoteMinMax(${idx}, 'maxK', this.value)" /></td>
        <td>
          <div class="mini-prog-group">
            <div>
              <div class="mini-prog-meta"><span>他机输出（⇄ 本机输入）：${outUsed}K / Min ${n.minK}K</span><span>${outPct}%</span></div>
              <div class="mini-bar"><div class="mini-fill-sell" style="width:${outPct}%"></div></div>
            </div>
            <div>
              <div class="mini-prog-meta"><span>他机输入：${inUsed}K / Max ${n.maxK}K</span><span>${inPct}%</span></div>
              <div class="mini-bar"><div class="mini-fill-buy" style="width:${inPct}%"></div></div>
            </div>
          </div>
        </td>
        <td><span class="badge ${n.status === 'online' ? 'badge-done' : 'badge-paused'}">${n.status === 'online' ? '在线' : '离线'}</span></td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="6" class="muted">暂无他机通过内网穿透连接，可点击右上角「启动测试他机 Worker」或复制上方提示词给远端 Agent 接入。</td></tr>';
}

function renderFeaturesPage() {
  const remoteNodes = collabOverview.remoteNodes || [];
  const localIn = state.agents.reduce((s, a) => s + (a.inUsedK || 0), 0);
  const localOut = state.agents.reduce((s, a) => s + (a.outUsedK || 0), 0);
  const remoteIn = remoteNodes.reduce((s, n) => s + (n.inUsedK || 0), 0);
  const remoteOut = remoteNodes.reduce((s, n) => s + (n.outUsedK || 0), 0);

  document.getElementById('features-kpis').innerHTML = `
    <div class="kpi-card"><div class="kpi-label">本机总输入 Token</div><div class="kpi-value">${localIn}K</div><div class="kpi-sub">含 Cockpit 多开实例</div></div>
    <div class="kpi-card"><div class="kpi-label">本机总输出 Token</div><div class="kpi-value">${localOut}K</div><div class="kpi-sub">零费用本地协作</div></div>
    <div class="kpi-card"><div class="kpi-label">他机协同输入 Token</div><div class="kpi-value">${remoteIn}K</div><div class="kpi-sub">已连接 ${remoteNodes.length} 个他机节点</div></div>
    <div class="kpi-card"><div class="kpi-label">他机协同输出 Token</div><div class="kpi-value">${remoteOut}K</div><div class="kpi-sub">⇄ 对应本机输入接收</div></div>
  `;

  const maxLocal = Math.max(100, ...state.agents.map((a) => (a.inUsedK || 0) + (a.outUsedK || 0)));
  document.getElementById('local-token-chart').innerHTML = state.agents.map((a) => {
    const inW = Math.round(((a.inUsedK || 0) / maxLocal) * 100);
    const outW = Math.round(((a.outUsedK || 0) / maxLocal) * 100);
    return `<div class="chart-row"><div><strong>${escapeHtml(a.name)}</strong></div><div class="bar-track"><div class="bar-buy" style="width:${inW}%"></div><div class="bar-sell" style="width:${outW}%"></div></div><div class="muted">输入 ${a.inUsedK || 0}K / 输出 ${a.outUsedK || 0}K</div></div>`;
  }).join('');

  const maxRemote = Math.max(100, ...remoteNodes.map((n) => (n.inUsedK || 0) + (n.outUsedK || 0)));
  document.getElementById('remote-token-chart').innerHTML = remoteNodes.length
    ? remoteNodes.map((n) => {
      const inW = Math.round(((n.inUsedK || 0) / maxRemote) * 100);
      const outW = Math.round(((n.outUsedK || 0) / maxRemote) * 100);
      return `<div class="chart-row"><div><strong>${escapeHtml(n.name)}</strong></div><div class="bar-track"><div class="bar-buy" style="width:${inW}%"></div><div class="bar-sell" style="width:${outW}%"></div></div><div class="muted">输入 ${n.inUsedK || 0}K / 输出 ${n.outUsedK || 0}K</div></div>`;
    }).join('')
    : '<div class="muted">暂无他机节点数据，接入他机后自动统计对比。</div>';

  const s = state.settings || {};
  const panel = document.getElementById('settings-panel');
  if (panel && !panel.contains(document.activeElement)) {
    panel.innerHTML = `
      <div class="setting-group">
        <h4>1. 项目与应用全局参数</h4>
        <div class="setting-row"><span>默认协同模式</span><select id="set-defaultCollabMode"><option value="local" ${s.defaultCollabMode === 'local' ? 'selected' : ''}>本机优先</option><option value="remote" ${s.defaultCollabMode === 'remote' ? 'selected' : ''}>他机跨机</option><option value="hybrid" ${s.defaultCollabMode === 'hybrid' ? 'selected' : ''}>联合协同</option></select></div>
        <div class="setting-row"><span>状态轮询间隔 (ms)</span><input type="number" id="set-pollIntervalMs" min="500" max="30000" value="${s.pollIntervalMs || 2000}" /></div>
        <div class="setting-row"><span>最大并发任务数</span><input type="number" id="set-maxConcurrentTasks" min="1" max="50" value="${s.maxConcurrentTasks || 6}" /></div>
        <div class="setting-row"><span>审计日志保留条数</span><input type="number" id="set-auditRetention" min="20" max="1000" value="${s.auditRetention || 200}" /></div>
      </div>
      <div class="setting-group">
        <h4>2. 主控与 Agent 协同参数</h4>
        <div class="setting-row"><span>他机心跳超时 (秒)</span><input type="number" id="set-heartbeatTimeoutSec" min="5" max="120" value="${s.heartbeatTimeoutSec || 15}" /></div>
        <div class="setting-row"><span>任务租约回收 (秒)</span><input type="number" id="set-leaseTimeoutSec" min="15" max="3600" value="${s.leaseTimeoutSec || 120}" /></div>
        <div class="setting-row"><span>Cockpit 多开上限</span><input type="number" id="set-cockpitMaxInstances" min="1" max="32" value="${s.cockpitMaxInstances || 4}" /></div>
        <div class="setting-row"><span>允许主控自动切换</span><input type="checkbox" id="set-autoConductorSwitch" ${s.autoConductorSwitch ? 'checked' : ''} /></div>
      </div>
      <div class="setting-group">
        <h4>3. 指针与安全边界参数</h4>
        <div class="setting-row"><span>指针信封上限 (KB)</span><input type="number" id="set-envelopeMaxKb" min="1" max="64" value="${s.envelopeMaxKb || 4}" /></div>
        <div class="setting-row"><span>签名 URL 有效期 (秒)</span><input type="number" id="set-signTtlSec" min="60" max="86400" value="${s.signTtlSec || 7200}" /></div>
        <div class="setting-row"><span>出站强制脱敏守卫</span><input type="checkbox" id="set-sanitizeEnabled" ${s.sanitizeEnabled !== false ? 'checked' : ''} /></div>
        <div class="setting-row"><span>导入强制 SHA-256 校验</span><input type="checkbox" id="set-verifySha256OnImport" ${s.verifySha256OnImport !== false ? 'checked' : ''} /></div>
      </div>
    `;
  }
}

function updateGeneratedTaskPrompt() {
  const title = (document.getElementById('f-title')?.value || '协同任务').trim();
  const kind = document.getElementById('f-target-kind')?.value || 'local';
  const conductorName = state?.conductor?.agentName || '当前本机主控 Agent';
  const ptrType = document.getElementById('f-pointer-type')?.value || 'SHA-256 脱敏指针 + HMAC 限时签名 URL';
  const maxK = document.getElementById('f-max')?.value || '1200';
  const req = (document.getElementById('f-req')?.value || '按项目仓库结构拆解子任务并保持零冗余上下文传递').trim();
  const origin = window.location.origin;

  const targetDesc = kind === 'local'
    ? '本机其他在线 Agent（含 Cockpit Tools 同平台多开实例）'
    : kind === 'remote'
      ? '通过内网穿透接入的他机 Agent 节点'
      : '本机其他 Agent 与他机 Agent 联合协同';

  const box = document.getElementById('f-generated-prompt');
  if (box) {
    box.value = `你是本项目的本机主控 Agent（${conductorName}），请在对话中通过 agentpool 中控台 (${origin}) 新建并推进协同任务「${title}」：
1. 【指针类型】：使用「${ptrType}」，出站前自动脱敏，仅通过 ~2 KB 指针信封传递上下文（Token 上限 ${maxK}K）；
2. 【项目需求与结构】：${req}；
3. 【其他 Agent 执行任务】：将核心执行切片派发给${targetDesc}，要求其拉取指针并校验 SHA-256 后回传产物指针；
4. 【本机子集验收】：保留本机子集任务用于检查与核验整体任务流程，确认产物 SHA-256 一致后调用验收回流接口完成闭环。`;
  }
}

window.copyPrompt = () => {
  const box = document.getElementById('prompt-copy-box');
  box.select();
  navigator.clipboard?.writeText(box.value).catch(() => {});
  document.getElementById('copy-tip').classList.remove('hidden');
};
window.copyTakeoverPrompt = () => {
  const box = document.getElementById('takeover-prompt-box');
  if (!box) return;
  box.select();
  navigator.clipboard?.writeText(box.value).catch(() => {});
};
window.togglePreview = (tab) => {
  previewTab = previewTab === tab ? null : tab;
  renderMigrationPanel();
};
window.exportConductorBundle = async () => {
  const handoffNotes = document.getElementById('handoff-note-input')?.value?.trim() || '';
  const res = await api('/api/conductor/bundle/export', 'POST', { handoffNotes });
  if (res.ok) {
    previewTab = previewTab || 'handoff';
    await syncState();
  }
};
window.importConductorBundle = async () => {
  const sel = document.getElementById('switch-conductor-sel')?.value || state?.conductor?.agentId;
  const res = await api('/api/conductor/bundle/import', 'POST', { newConductorId: sel });
  if (res.ok) await syncState();
};
window.connectConductor = async () => {
  const agentId = document.getElementById('connect-agent-sel')?.value || 'agy';
  await api('/api/conductor/connect', 'POST', { agentId });
  await syncState();
};
window.switchConductor = async (agentId) => { await api('/api/conductor/switch', 'POST', { agentId }); await syncState(); };
window.disconnectConductor = async () => { await api('/api/conductor/disconnect', 'POST'); await syncState(); };
window.actLocalHandoff = async (id) => { await api(`/api/tasks/${id}/local-handoff`, 'POST'); await syncState(); };
window.actOverflow = async (id) => { await api(`/api/tasks/${id}/overflow-platform`, 'POST'); await syncState(); };
window.actRelay = async (id) => { await api(`/api/tasks/${id}/relay`, 'POST'); await syncState(); };
window.actBurn = async (id) => { await api(`/api/tasks/${id}/burn`, 'POST'); await syncState(); };
window.actAddBudget = async (id) => { await api(`/api/tasks/${id}/add-budget`, 'POST'); await syncState(); };
window.actComplete = async (id) => { await api(`/api/tasks/${id}/accept`, 'POST'); await syncState(); };
window.scanAgents = async () => { await api('/api/agents/scan', 'POST'); await syncState(); flashToast('save-toast'); };
window.spawnDemoRemote = async () => { await api('/api/collab/spawn-demo-remote', 'POST'); setTimeout(syncState, 900); };

function flashToast(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 1400);
}

window.updateAgentRole = async (idx, role) => {
  state.agents[idx].role = role;
  await api('/api/agents', 'POST', { agents: state.agents });
  flashToast('save-toast');
};
window.updateAgentMinMax = async (idx, key, val) => {
  const n = Math.max(1, Number(val) || 1);
  const a = state.agents[idx];
  if (key === 'minK' && n >= a.maxK) return alert('输入最小值 Min 必须小于输出最大值 Max');
  if (key === 'maxK' && n <= a.minK) return alert('输出最大值 Max 必须大于输入最小值 Min');
  a[key] = n;
  await api('/api/agents', 'POST', { agents: state.agents });
  renderExecPage();
  flashToast('save-toast');
};

window.updateRemoteRole = async (idx, role) => {
  collabOverview.remoteNodes[idx].role = role;
  await api('/api/collab/nodes/config', 'POST', { nodes: collabOverview.remoteNodes });
  flashToast('remote-save-toast');
};
window.updateRemoteMinMax = async (idx, key, val) => {
  const n = Math.max(1, Number(val) || 1);
  const node = collabOverview.remoteNodes[idx];
  if (key === 'minK' && n >= node.maxK) return alert('输出最小值 Min 必须小于输出最大值 Max');
  if (key === 'maxK' && n <= node.minK) return alert('输出最大值 Max 必须大于输出最小值 Min');
  node[key] = n;
  await api('/api/collab/nodes/config', 'POST', { nodes: collabOverview.remoteNodes });
  renderExecPage();
  flashToast('remote-save-toast');
};

document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(`view-${btn.dataset.tab}`).classList.add('active');
}));

document.getElementById('btn-toggle-audit').addEventListener('click', () => document.getElementById('audit-drawer').classList.toggle('hidden'));
document.getElementById('pool-remote-alias')?.addEventListener('input', updatePoolRemotePrompt);
document.getElementById('btn-copy-pool-prompt')?.addEventListener('click', () => {
  const box = document.getElementById('pool-remote-prompt');
  box.select();
  navigator.clipboard?.writeText(box.value).catch(() => {});
  document.getElementById('pool-copy-tip').classList.remove('hidden');
  setTimeout(() => document.getElementById('pool-copy-tip').classList.add('hidden'), 1500);
});
document.getElementById('btn-reset').addEventListener('click', async () => { await api('/api/reset', 'POST'); await syncState(); });

document.getElementById('btn-save-settings')?.addEventListener('click', async () => {
  const payload = {
    defaultCollabMode: document.getElementById('set-defaultCollabMode')?.value,
    pollIntervalMs: Number(document.getElementById('set-pollIntervalMs')?.value),
    maxConcurrentTasks: Number(document.getElementById('set-maxConcurrentTasks')?.value),
    auditRetention: Number(document.getElementById('set-auditRetention')?.value),
    heartbeatTimeoutSec: Number(document.getElementById('set-heartbeatTimeoutSec')?.value),
    leaseTimeoutSec: Number(document.getElementById('set-leaseTimeoutSec')?.value),
    cockpitMaxInstances: Number(document.getElementById('set-cockpitMaxInstances')?.value),
    autoConductorSwitch: Boolean(document.getElementById('set-autoConductorSwitch')?.checked),
    envelopeMaxKb: Number(document.getElementById('set-envelopeMaxKb')?.value),
    signTtlSec: Number(document.getElementById('set-signTtlSec')?.value),
    sanitizeEnabled: Boolean(document.getElementById('set-sanitizeEnabled')?.checked),
    verifySha256OnImport: Boolean(document.getElementById('set-verifySha256OnImport')?.checked),
  };
  await api('/api/settings', 'POST', payload);
  await syncState();
  flashToast('settings-toast');
});

const modal = document.getElementById('modal-backdrop');
document.getElementById('btn-open-new').addEventListener('click', () => {
  document.getElementById('f-agent').value = state?.conductor?.agentName || 'Google Antigravity';
  updateGeneratedTaskPrompt();
  modal.classList.remove('hidden');
});
['btn-close-modal', 'btn-cancel-modal'].forEach((id) => document.getElementById(id).addEventListener('click', () => modal.classList.add('hidden')));
['f-title', 'f-target-kind', 'f-pointer-type', 'f-max', 'f-req'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', updateGeneratedTaskPrompt);
  document.getElementById(id)?.addEventListener('change', updateGeneratedTaskPrompt);
});
document.getElementById('btn-copy-task-prompt')?.addEventListener('click', () => {
  const box = document.getElementById('f-generated-prompt');
  box.select();
  navigator.clipboard?.writeText(box.value).catch(() => {});
  const btn = document.getElementById('btn-copy-task-prompt');
  const old = btn.textContent;
  btn.textContent = '✓ 已复制提示词';
  setTimeout(() => { btn.textContent = old; }, 1400);
});
document.getElementById('new-task-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = document.getElementById('f-target-kind').value;
  const res = await api('/api/tasks/dispatch', 'POST', {
    title: document.getElementById('f-title').value.trim(),
    max_k: Number(document.getElementById('f-max').value) || 1200,
    mode: kind === 'remote' ? 'remote' : 'local',
    content: document.getElementById('f-generated-prompt').value,
  });
  if (res.ok) { modal.classList.add('hidden'); e.target.reset(); await syncState(); }
});

syncState();
setInterval(() => {
  if (isDemoMode) return;
  const t = document.activeElement?.tagName;
  if (t !== 'INPUT' && t !== 'SELECT' && t !== 'TEXTAREA') syncState();
}, 2000);
