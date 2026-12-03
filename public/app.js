import { handleDemoApi } from './demoFallback.js';

const AGENT_ROLES = ['仅本机协同', '本机与他机双向（用于本机+用于他机）', '用于他机'];
let state = null;
let collab = { localNodes: [], remoteNodes: [], jobs: [], lanUrls: [] };
let bundleInfo = null;
let chatMessages = [];
let relayStatus = { enabled: false, connected: false };
let activeTaskId = null;
let isDemoMode = window.location.protocol === 'file:' || window.location.search.includes('demo=1');

async function api(url, method = 'GET', body = null) {
  const rel = url.startsWith('/') ? `.${url}` : url;
  if (isDemoMode) return handleDemoApi(rel, method, body);
  try {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(rel, opts);
    const ct = r.headers.get('content-type') || '';
    if (!r.ok && !ct.includes('application/json')) throw new Error('Static fallback');
    const data = await r.json();
    if (!data.ok && data.error) alert(data.error);
    return data;
  } catch {
    isDemoMode = true;
    document.getElementById('demo-banner')?.classList.remove('hidden');
    return handleDemoApi(rel, method, body);
  }
}

const esc = (s) => String(s || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

async function refresh() {
  const [sRes, cRes, bRes, chRes, relRes] = await Promise.all([
    api('/api/state'),
    api('/api/collab/overview'),
    api('/api/conductor/bundle'),
    api('/api/chat/messages'),
    api('/api/relay/status'),
  ]);
  if (sRes.ok) state = sRes.state;
  if (cRes.ok) collab = cRes;
  if (bRes.ok) bundleInfo = bRes;
  if (chRes.ok) chatMessages = chRes.messages || [];
  if (relRes.ok) relayStatus = relRes;
  render();
  if (activeTaskId && !document.getElementById('task-drawer').classList.contains('hidden')) {
    renderTaskDrawer(activeTaskId);
  }
}

function tokenBarHtml(used, maxK) {
  const m = Math.max(1, Number(maxK) || 4000);
  const pct = Math.min(100, Math.round((used / m) * 100));
  const cls = pct >= 85 ? 'tok-danger' : pct >= 60 ? 'tok-warn' : 'tok-ok';
  const tip = pct >= 85 ? '⚠ 接近上限，建议补充/切他机' : pct >= 70 ? '✓ 已过检查点' : '';
  return `
    <div class="tok-wrap">
      <div class="tok-meta"><span>边界: ${used}K / ${m}K (${pct}%)</span><span style="color:${pct >= 85 ? 'var(--red)' : 'var(--amber)'}">${tip}</span></div>
      <div class="tok-bar"><div class="tok-fill ${cls}" style="width:${pct}%"></div><div class="cp-tick" title="70% 检查点"></div></div>
    </div>`;
}

function render() {
  if (!state) return;
  document.getElementById('inbox-badge').textContent = state.inboxUnread || 0;

  const localAgents = state.agents || [];
  const remoteNodes = collab.remoteNodes || [];
  const tasks = state.tasks || [];
  const remoteTasks = tasks.filter((t) => t.mode === 'remote');
  const localTasks = tasks.filter((t) => t.mode === 'local');

  document.getElementById('local-count').textContent = localAgents.length;
  document.getElementById('remote-count').textContent = remoteNodes.length;

  const groupCounts = {};
  for (const a of localAgents) {
    const root = a.id.split('-inst-')[0];
    groupCounts[root] = (groupCounts[root] || 0) + 1;
  }

  document.getElementById('left-local-agents').innerHTML = localAgents.map((a, idx) => {
    const mine = localTasks.filter((_, i) => i % Math.max(1, localAgents.length) === idx);
    const hasRun = mine.some((t) => t.status === 'running');
    const used = a.inUsedK || a.localUsed24hK || 0;
    const root = a.id.split('-inst-')[0];
    const multiCnt = groupCounts[root] || 1;
    return `
      <div class="node-card ${hasRun ? 'running-glow' : ''}" onclick="window.openAgentModal('local','${a.id}')">
        <div class="node-head">
          <span class="node-name"><span class="dot ${hasRun ? 'dot-amber' : 'dot-green'}"></span>${esc(a.name)}</span>
          <span style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
            ${a.lentQuotaK > 0 ? `<span class="pill pill-lent">🤝 ${a.lentTo ? `借给${esc(a.lentTo)}` : '借用'} · ${a.lentQuotaK}K</span>` : ''}
            ${multiCnt > 1 ? `<span class="pill pill-exp">多开 ×${multiCnt}</span>` : ''}
            <span class="pill pill-imp">${a.localTotalK > 0 ? `${a.localTotalK}K` : '改边界'}</span>
          </span>
        </div>
        <div class="muted" style="margin-top:3px;">${esc(a.role)}</div>
        ${tokenBarHtml(used, a.maxK)}
      </div>`;
  }).join('');

  document.getElementById('left-remote-agents').innerHTML = remoteNodes.length
    ? remoteNodes.map((n) => {
        const hasRun = remoteTasks.some((t) => t.status === 'running');
        return `
          <div class="node-card remote-highlight ${hasRun ? 'running-glow' : ''}" onclick="window.openAgentModal('remote','${n.id}')">
            <div class="node-head">
              <span class="node-name"><span class="dot dot-cyan"></span>${esc(n.name)}</span>
              <span class="pill pill-exp">👤 @${esc(n.username || '未命名')} · ${n.status === 'online' ? '在线' : '离线'}</span>
            </div>
            <div class="muted" style="margin-top:3px;">${esc(n.machine)} · ${esc(n.role)}</div>
            ${tokenBarHtml(n.outUsedK || 0, n.maxK)}
          </div>`;
      }).join('')
    : `<div class="node-card remote-highlight" onclick="window.openInviteModal()">
        <div style="color:var(--cyan);font-weight:600;">+ 邀请他机 / 朋友的 Agent 接入</div>
        <div class="muted" style="margin-top:4px;">点击生成 /join.html 填用户名链接或启动测试他机 Worker。</div>
      </div>`;

  const c = state.conductor || { agentName: 'Google Antigravity', connected: false };
  document.getElementById('hub-card').innerHTML = `
    <div class="hub-head" onclick="window.openConductorModal()">
      <div class="hub-avatar">${esc((c.agentName || 'A')[0])}</div>
      <div style="font-weight:700;font-size:15px;">${esc(c.agentName)} <span class="pill ${c.connected ? 'pill-done' : 'pill-run'}">${c.connected ? '✓ 主控已接入' : '点击接入/切换'}</span></div>
      <div class="muted" style="margin-top:3px;">主代理 · 点击管理主控 / 切换 / 重扫本机 Agent</div>
    </div>
    <div style="margin-top:10px;">
      ${tasks.length ? tasks.map((t) => {
        const needHuman = t.gate?.pending || t.status === 'paused';
        return `
        <div class="hub-task-row" onclick="window.openTaskDrawer('${t.id}')">
          <div style="display:flex;align-items:center;gap:4px;">
            ${needHuman ? '<span class="bang-badge" title="需要人工干预">!</span>' : ''}
            <span class="pill ${t.visibility === 'implicit' ? 'pill-imp' : 'pill-exp'}">${t.visibility === 'implicit' ? '隐性' : '显性'}</span>
            <strong>${esc(t.title)}</strong>
          </div>
          <div style="display:flex;align-items:center;gap:4px;">
            <button class="tbtn" style="padding:2px 6px;font-size:11px;" onclick="event.stopPropagation(); window.openAssignModal('${t.id}')">🚀 派发</button>
            <span class="pill ${t.status === 'done' ? 'pill-done' : 'pill-run'}">${t.status === 'done' ? '完成' : t.status === 'paused' ? '暂停' : '执行中'}</span>
          </div>
        </div>`;
      }).join('') : '<div class="muted" style="text-align:center;padding:18px 0;">当前暂无协同任务，点击顶部「+ 派发任务」开始</div>'}
    </div>`;

  const arts = tasks.filter((t) => t.blobSha256 || t.status === 'done');
  const reps = tasks.filter((t) => t.status === 'done' && t.visibility !== 'implicit');
  document.getElementById('art-count').textContent = arts.length;
  document.getElementById('rep-count').textContent = reps.length;

  document.getElementById('right-artifacts').innerHTML = arts.length
    ? arts.map((t) => `<div class="hub-task-row" onclick="window.openTaskDrawer('${t.id}')"><span>${esc(t.checkpointId)} · ${esc(t.title)}</span><code>${t.blobSha256 ? t.blobSha256.slice(0, 8) : 'ok'}</code></div>`).join('')
    : '<div class="muted">暂无产物指针</div>';

  document.getElementById('right-reports').innerHTML = reps.length
    ? reps.map((t) => `<div class="hub-task-row" onclick="window.openTaskDrawer('${t.id}')"><span>${esc(t.feedbackSummary || t.title)}</span><span class="pill pill-done">已回传</span></div>`).join('')
    : '<div class="muted">显性任务完成后将在此展示报告摘要</div>';

  const lanes = [
    { name: '主代理 (中控)', color: 'var(--green)', count: tasks.length },
    ...localAgents.slice(0, 2).map((a) => ({ name: a.name, color: 'var(--amber)', count: localTasks.length })),
    { name: '🌐 他机节点', color: 'var(--cyan)', count: remoteTasks.length },
  ];
  document.getElementById('swimlanes').innerHTML = lanes.map((l) => `
    <div class="lane-row">
      <div class="muted">${esc(l.name)}</div>
      <div class="lane-track">
        ${Array.from({ length: Math.min(8, Math.max(1, l.count)) }).map(() => `<span class="lane-node" style="background:${l.color};box-shadow:0 0 8px ${l.color};"></span>`).join('')}
      </div>
    </div>`).join('');

  renderChatDock();
  requestAnimationFrame(drawSvgLinks);
}

function renderChatDock() {
  const sel = document.getElementById('chat-target-sel');
  if (sel && state) {
    const prev = sel.value;
    const cId = state.conductor?.agentId || 'agy';
    const localOpts = (state.agents || []).map((a) => `<option value="local|${a.id}|${esc(a.name)}">${a.id === cId ? '★ 主代理: ' : '🏠 本机: '}${esc(a.name)}</option>`);
    const remoteOpts = (collab.remoteNodes || []).map((n) => `<option value="remote|${n.id}|${esc(n.name)}">🌐 他机(@${esc(n.username || '外部')}): ${esc(n.name)}</option>`);
    sel.innerHTML = [...localOpts, ...remoteOpts].join('');
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
  }
  const logEl = document.getElementById('chat-log');
  if (logEl) {
    logEl.innerHTML = chatMessages.length
      ? chatMessages.map((m) => `<div class="chat-msg ${m.role === 'user' ? 'chat-msg-user' : 'chat-msg-agent'}"><strong>${m.role === 'user' ? '我' : esc(m.targetAgent)}</strong> [${esc(m.createdAt)}]: ${esc(m.content)}</div>`).join('')
      : '<div class="muted">选择目标 Agent 并输入需求，即可直接调度派发或输入“查看信箱”读取 read_inbox...</div>';
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function drawSvgLinks() {
  const svg = document.getElementById('topo-svg');
  const stage = document.getElementById('topo-stage');
  const hub = document.getElementById('hub-card');
  if (!svg || !stage || !hub) return;
  const sr = stage.getBoundingClientRect();
  const hr = hub.getBoundingClientRect();
  const hxL = hr.left - sr.left;
  const hxR = hr.right - sr.left;
  const hy = hr.top - sr.top + hr.height / 2;
  const paths = [];
  document.querySelectorAll('#left-local-agents .node-card, #left-remote-agents .node-card').forEach((card) => {
    const cr = card.getBoundingClientRect();
    const x1 = cr.right - sr.left;
    const y1 = cr.top - sr.top + cr.height / 2;
    const cx = (x1 + hxL) / 2;
    const cls = card.classList.contains('running-glow') ? 'flow-amber' : card.classList.contains('remote-highlight') ? 'flow-remote' : 'flow-local';
    paths.push(`<path class="flow-line ${cls}" d="M ${hxL} ${hy} C ${cx} ${hy}, ${cx} ${y1}, ${x1} ${y1}" />`);
  });
  ['right-artifacts', 'right-reports'].forEach((id) => {
    const card = document.getElementById(id);
    if (!card) return;
    const cr = card.getBoundingClientRect();
    const x2 = cr.left - sr.left;
    const y2 = cr.top - sr.top + cr.height / 2;
    const cx = (hxR + x2) / 2;
    paths.push(`<path class="flow-line flow-done" d="M ${hxR} ${hy} C ${cx} ${hy}, ${cx} ${y2}, ${x2} ${y2}" />`);
  });
  svg.innerHTML = paths.join('');
}

window.closeAllOverlays = () => {
  ['task-drawer', 'migration-drawer', 'settings-drawer', 'modal-back'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  activeTaskId = null;
};

function showModal(html) {
  window.closeAllOverlays();
  document.getElementById('modal-box').innerHTML = html;
  document.getElementById('modal-back').classList.remove('hidden');
}

window.openTaskDrawer = (id) => {
  window.closeAllOverlays();
  activeTaskId = id;
  renderTaskDrawer(id);
  document.getElementById('task-drawer').classList.remove('hidden');
};

function renderTaskDrawer(id) {
  const t = state?.tasks?.find((x) => x.id === id);
  if (!t) return;
  document.getElementById('td-title').textContent = t.title;
  const events = t.events?.length ? t.events : [{ time: '--:--:--', actor: '系统', message: '等待执行流...' }];
  document.getElementById('td-body').innerHTML = `
    ${t.gate?.pending ? `<div class="gate-banner"><div><strong>❗ Decision Gate：</strong>${esc(t.gate.reason)}</div><div style="display:flex;gap:6px;"><button class="tbtn tbtn-primary" onclick="window.tdGate('${t.id}','approve')">✓ 批准放行</button><button class="tbtn" onclick="window.tdGate('${t.id}','reject')">↩ 打回</button></div></div>` : ''}
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <button class="tbtn tbtn-primary" onclick="window.openAssignModal('${t.id}')">🚀 派发 / 转派给 Agent</button>
      ${t.worktree ? `<span class="wt-badge">⎇ ${esc(t.worktree.branch)}</span>` : `<button class="tbtn" onclick="window.tdWorktree('${t.id}')">开辟 Worktree 隔离</button>`}
      ${t.status !== 'done' && !t.gate?.pending ? `<button class="tbtn" onclick="window.tdGate('${t.id}','request')">挂起决策门禁 (!)</button>` : ''}
      ${t.status === 'running' && t.mode === 'local' ? `<button class="tbtn tbtn-amber" onclick="window.tdOverflow('${t.id}')">转交他机协同</button>` : ''}
      ${t.status === 'running' && t.mode === 'remote' ? `<button class="tbtn tbtn-amber" onclick="window.tdRelay('${t.id}')">断点自动接力</button>` : ''}
      ${t.status === 'running' ? `<button class="tbtn" onclick="window.tdBurn('${t.id}')">推进消耗 (+25%)</button>` : ''}
      ${t.status === 'paused' ? `<button class="tbtn tbtn-primary" onclick="window.tdAddBudget('${t.id}')">放宽 30% 上限继续</button>` : ''}
      ${t.status !== 'done' ? `<button class="tbtn tbtn-primary" onclick="window.tdAccept('${t.id}')">主控回读并验收</button>` : ''}
    </div>
    <div class="muted" style="background:rgba(30,41,59,0.55);padding:7px 10px;border-radius:6px;">
      <div><strong>协同链路：</strong>${(t.chain || []).map(esc).join(' → ')}</div>
      <div style="margin-top:3px;">检查点 <strong>${esc(t.checkpointId)}</strong> · 指针 ${t.envelopeKB}KB ${t.blobSha256 ? `· SHA-256: <code>${esc(t.blobSha256.slice(0, 12))}</code>` : ''} ${t.blobUrl ? `· <a href="${t.blobUrl}" target="_blank" style="color:var(--cyan);">查看指针原件</a>` : ''}</div>
    </div>
    ${tokenBarHtml(t.usedK, t.maxK)}
    <div class="live-terminal">${events.map((e) => `<div class="term-line"><span class="term-time">[${esc(e.time)}]</span><span class="term-actor">${esc(e.actor)}:</span><span>${esc(e.message)}</span></div>`).join('')}</div>
    <form style="display:flex;gap:8px;align-items:center;" onsubmit="window.tdFeedback(event, '${t.id}')">
      <input id="td-fb-input" type="text" placeholder="发送人工批注 / 纠偏指令..." />
      <button type="submit" class="tbtn tbtn-primary">发送</button>
    </form>
    ${t.feedbackSummary ? `<div class="feedback-box">↩️ ${esc(t.feedbackSummary)}</div>` : ''}`;
}

window.tdWorktree = async (id) => { await api(`/api/tasks/${id}/worktree`, 'POST'); await refresh(); };
window.tdGate = async (id, action) => { await api(`/api/tasks/${id}/gate`, 'POST', { action }); await refresh(); };
window.tdOverflow = async (id) => { await api(`/api/tasks/${id}/overflow-platform`, 'POST'); await refresh(); };
window.tdRelay = async (id) => { await api(`/api/tasks/${id}/relay`, 'POST'); await refresh(); };
window.tdBurn = async (id) => { await api(`/api/tasks/${id}/burn`, 'POST'); await refresh(); };
window.tdAddBudget = async (id) => { await api(`/api/tasks/${id}/add-budget`, 'POST'); await refresh(); };
window.tdAccept = async (id) => { await api(`/api/tasks/${id}/accept`, 'POST', {}); await refresh(); };
window.tdFeedback = async (e, id) => {
  e.preventDefault();
  const inp = document.getElementById('td-fb-input');
  if (!inp?.value?.trim()) return;
  await api(`/api/tasks/${id}/feedback`, 'POST', { author: '人工批注', message: inp.value.trim() });
  inp.value = '';
  await refresh();
};

window.copyText = (elId, btn) => {
  const el = document.getElementById(elId);
  if (!el) return;
  navigator.clipboard?.writeText(el.value || '').then(() => {
    if (btn) { const old = btn.textContent; btn.textContent = '✓ 已复制'; setTimeout(() => { btn.textContent = old; }, 1500); }
  }).catch(() => { el.select(); });
};

window.openConductorModal = () => {
  const c = state.conductor || {};
  const origin = window.location.origin;
  const prompt = `【角色】你是本机 agentpool 云协同中控台 (${origin}) 的主控 Agent。
【Step 1 · 读取规则与中继状态】
- 读取协同与脱敏规则：GET ${origin}/api/rules
- 检查长期跨机 Relay 状态：GET ${origin}/api/relay/status
【Step 2 · 注册主控身份】
- POST ${origin}/api/conductor/connect {"agentId":"${c.agentId || 'agy'}"}
【Step 3 · 调度派发与回馈聚合】
- 派发任务：POST ${origin}/api/tasks/dispatch 或 POST ${origin}/api/tasks/<taskId>/assign（支持本机协同或指定他机节点）。
- 显性任务完成后回传摘要与 SHA-256 指针；隐性任务仅写 read_inbox，定期调用 GET ${origin}/api/conductor/inbox 聚合读取。
【Step 4 · 安全与迁移规范】
- 所有出站内容必须经过脱敏守卫，严禁明文外发密钥/凭证；
- 更换主控时导出统一记忆文件夹：POST ${origin}/api/conductor/bundle/export。`;
  showModal(`
    <div class="card-head"><h3>主控 Agent 管理</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      <label>选择 / 更换主控 Agent
        <select id="cm-sel">${state.agents.map((a) => `<option value="${a.id}" ${a.id === c.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="tbtn tbtn-primary" onclick="window.cmConnect()">接入 / 切换为主控</button>
        <button class="tbtn" onclick="window.cmScan()">重新扫描本机 Agent</button>
        <button class="tbtn" onclick="window.copyText('cm-prompt', this)">📋 一键复制主控提示词</button>
      </div>
      <label>主控接入提示词<textarea id="cm-prompt" class="prompt-box" readonly>${esc(prompt)}</textarea></label>
    </div>`);
};
window.cmConnect = async () => {
  const agentId = document.getElementById('cm-sel').value;
  await api(state.conductor?.connected ? '/api/conductor/switch' : '/api/conductor/connect', 'POST', { agentId });
  window.closeAllOverlays();
  await refresh();
};
window.cmScan = async () => { await api('/api/agents/scan', 'POST'); await refresh(); window.openConductorModal(); };

window.openAgentModal = (kind, id) => {
  const list = kind === 'local' ? state.agents : (collab.remoteNodes || []);
  const a = list.find((x) => x.id === id);
  if (!a) return;
  const isInst = id.includes('-inst-');
  showModal(`
    <div class="card-head"><h3>${esc(a.name)} · Token 边界与多开</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      <label>协同角色<select id="am-role">${AGENT_ROLES.map((r) => `<option value="${r}" ${a.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <div class="form-row">
        <label>输入最小值 Min (K)<input id="am-min" type="number" value="${a.minK}" /></label>
        <label>Token 消耗上限 Max (K)<input id="am-max" type="number" value="${a.maxK}" /></label>
      </div>
      ${kind === 'local' ? `
        <div class="form-row">
          <label>借给他人（留空=自用）<input id="am-lent-to" type="text" placeholder="例如：@张三" value="${esc(a.lentTo || '')}" /></label>
          <label>借出额度 (K)<input id="am-lent-quota" type="number" min="0" value="${a.lentQuotaK || 0}" /></label>
        </div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="tbtn tbtn-primary" onclick="window.amSave('${kind}','${id}')">保存边界配置</button>
        ${isInst ? `<button class="tbtn tbtn-amber" onclick="window.amRemoveInst('${id}')">移除该多开实例</button>` : ''}
      </div>
      ${kind === 'local' ? `
        <div style="border-top:1px solid var(--border);padding-top:10px;margin-top:4px;">
          <div class="muted" style="margin-bottom:6px;">支持同平台多开账号（如 Cockpit Tools 多开多个同平台号）：</div>
          <div class="form-row">
            <input id="am-inst-label" type="text" placeholder="账号备注，如 副号-Pro2" value="副号-Pro2" />
            <button class="tbtn" onclick="window.amAddInst('${id}')">+ 添加同平台多开账号</button>
          </div>
        </div>` : ''}
    </div>`);
};
window.amAddInst = async (baseId) => {
  const accountLabel = document.getElementById('am-inst-label')?.value?.trim() || '副号';
  const maxK = Number(document.getElementById('am-max')?.value) || 4000;
  await api('/api/agents/instance', 'POST', { baseId, accountLabel, maxK });
  window.closeAllOverlays();
  await refresh();
};
window.amRemoveInst = async (id) => {
  await api('/api/agents/instance/delete', 'POST', { id });
  window.closeAllOverlays();
  await refresh();
};
window.amSave = async (kind, id) => {
  const role = document.getElementById('am-role').value;
  const minK = Number(document.getElementById('am-min').value) || 20;
  const maxK = Number(document.getElementById('am-max').value) || 4000;
  if (kind === 'local') {
    const lentTo = document.getElementById('am-lent-to')?.value?.trim() || '';
    const lentQuotaK = Math.max(0, Number(document.getElementById('am-lent-quota')?.value) || 0);
    const next = state.agents.map((a) => (a.id === id ? { ...a, role, minK, maxK, lentTo, lentQuotaK } : a));
    await api('/api/agents', 'POST', { agents: next });
  } else {
    await api('/api/collab/nodes/config', 'POST', { nodes: [{ id, role, minK, maxK }] });
  }
  window.closeAllOverlays();
  await refresh();
};

function buildTargetOptionsHtml() {
  const localOpts = (state?.agents || []).map((a) => `<option value="local|${esc(a.id)}|${esc(a.name)}">🏠 本机: ${esc(a.name)}</option>`);
  const remoteOpts = (collab?.remoteNodes || []).map((n) => `<option value="remote|${esc(n.id)}|@${esc(n.username || '外部')}·${esc(n.name)}">🌐 他机(@${esc(n.username || '外部')}): ${esc(n.name)} [${n.status === 'online' ? '在线' : '离线'}]</option>`);
  return [...localOpts, ...remoteOpts, '<option value="remote||任意在线他机节点">🌐 任意在线他机节点</option>'].join('');
}

window.openAssignModal = (taskId) => {
  const t = state?.tasks?.find((x) => x.id === taskId);
  if (!t) return;
  showModal(`
    <div class="card-head"><h3>🚀 派发任务给本机 / 他机 Agent</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <form id="asg-form" class="modal-body">
      <div class="muted">任务：<strong>${esc(t.title)}</strong> · 检查点 <code>${esc(t.checkpointId)}</code></div>
      <label>选择目标 Agent
        <select id="asg-target">${buildTargetOptionsHtml()}</select>
      </label>
      <label>补充指令（可选，随 SHA-256 指针一同派发）
        <textarea id="asg-inst" rows="3" placeholder="例如：请重点核查日志中的慢查询并回传摘要..."></textarea>
      </label>
      <button type="submit" class="tbtn tbtn-primary">确认派发</button>
    </form>`);
  document.getElementById('asg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [targetKind, targetId, targetName] = (document.getElementById('asg-target').value || 'local||本机').split('|');
    const instruction = document.getElementById('asg-inst').value.trim();
    await api(`/api/tasks/${taskId}/assign`, 'POST', { targetKind, targetId, targetName, instruction });
    window.closeAllOverlays();
    await refresh();
  });
};

window.openInviteModal = () => {
  const s = state?.settings || {};
  const rUrl = String(s.relayUrl || '').trim().replace(/\/+$/, '');
  const rRoom = String(s.relayRoom || '').trim();
  const isRelay = Boolean(rUrl && rRoom);
  const isPub = window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost';
  const defaultBase = isPub ? window.location.origin : (collab.lanUrls?.[0] || window.location.origin);
  const buildPrompt = (b) => isRelay
    ? `【角色】你是接入 agentpool 长期跨机中继 Relay 的他机协作 Agent。
- 中继地址：${rUrl}
- 固定房间：${rRoom}
【Step 0 · 连通性预检】
- 先执行 GET ${rUrl}/health；若超时或报错，立即停止并向用户报告具体错误，不要写入脏数据。
【Step 1 · 用户名注册并生成实时控制台】
- 调用 POST ${rUrl}/rooms/${encodeURIComponent(rRoom)}/nodes/register {"username":"<必填用户名>","name":"WorkBuddy","machine":"Remote-PC","maxK":4000}
- 注册成功后，立即把专属实时控制台链接发给用户打开：
  ${window.location.origin}/join.html?relay=${encodeURIComponent(rUrl)}&room=${encodeURIComponent(rRoom)}&node=u-<你的用户名>-WorkBuddy
【Step 2 · 领单与校验】
- 调用 POST ${rUrl}/rooms/${encodeURIComponent(rRoom)}/jobs/claim {"node_id":"u-<你的用户名>-WorkBuddy","kind":"remote"}
- 若返回 job 为 null，说明当前无待办，保持待命并定期发送心跳 POST ${rUrl}/rooms/${encodeURIComponent(rRoom)}/nodes/u-<你的用户名>-WorkBuddy/heartbeat。
- 领到任务后校验 inputSha256（若 encrypted 为 true，按房间密钥解密）。
【Step 3 · 安全回传】
- 若任务结果涉及敏感数据，先向用户确认摘要后再调用：
  POST ${rUrl}/rooms/${encodeURIComponent(rRoom)}/jobs/<jobId>/submit {"node_id":"u-<你的用户名>-WorkBuddy","output_content":"<处理结果>"}`
    : `【角色】你是接入 agentpool 跨机协同中枢 (${b}) 的他机协作 Agent。
【Step 0 · 连通性预检】
- 先执行 GET ${b}/api/health；若超时、530/1033 或连接被关闭，立即停止并向用户报告具体错误（提示主控端关闭 Clash/VPN TUN 或改用 Relay 中继），不要写入脏数据。
【Step 1 · 用户名注册并生成实时控制台】
- 调用 POST ${b}/api/collab/nodes/register {"username":"<必填用户名>","name":"WorkBuddy","machine":"Remote-PC","maxK":4000}
- 注册成功后，立即把专属实时控制台链接发给用户打开（也可直接打开 ${b}/join.html 填表）：
  ${b}/join.html?node=u-<你的用户名>-WorkBuddy
【Step 2 · 领单与校验】
- 调用 POST ${b}/api/collab/jobs/claim {"node_id":"u-<你的用户名>-WorkBuddy","kind":"remote"}
- 若返回 job 为 null，说明当前无待办，保持待命并定期发送心跳 POST ${b}/api/collab/nodes/u-<你的用户名>-WorkBuddy/heartbeat。
- 领到任务后下载签名指针并校验 inputSha256。
【Step 3 · 安全回传】
- 若任务结果涉及敏感数据，先向用户确认摘要后再调用：
  POST ${b}/api/collab/jobs/<jobId>/submit {"node_id":"u-<你的用户名>-WorkBuddy","output_content":"<处理结果>"}`;
  const joinLink = isRelay
    ? `${window.location.origin}/join.html?relay=${encodeURIComponent(rUrl)}&room=${encodeURIComponent(rRoom)}`
    : `${defaultBase}/join.html`;
  showModal(`
    <div class="card-head"><h3>🌐 邀请他机 / 朋友的 Agent 接入</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      ${isRelay ? `
        <div class="feedback-box">✅ <strong>已启用长期 Relay 中继模式</strong>（免隧道 / 固定房间：<code>${esc(rRoom)}</code> · ${s.relaySecret ? '🔒 已开启 E2EE 端到端加密' : '明文指针'}）</div>
      ` : `
        <div class="gate-banner" style="flex-direction:column;align-items:flex-start;gap:4px;">
          <strong>⚠️ 跨机连通前置检查（VPN / 虚拟网卡 / TUN 必看）</strong>
          <div class="muted" style="color:var(--ink);">若本机开启了 Clash / Mihomo TUN 模式或 VPN 虚拟网卡，会导致国内他机（如 WorkBuddy）无法连入。建议在右上角「⚙ 设置」中配置 <strong>长期 Relay 中继</strong>（免隧道），或先关闭 TUN 模式后运行 <code>cloudflared tunnel --protocol http2 --url http://127.0.0.1:4320</code>。</div>
        </div>
        <label>中枢访问地址（可粘贴公网 <code>https://*.trycloudflare.com</code> 地址实时生成提示词）
          <input id="inv-base-url" type="text" value="${esc(defaultBase)}" />
        </label>
      `}
      <label>他机实时协同控制台链接（发给对方浏览器打开）
        <input id="inv-join-url" type="text" readonly value="${esc(joinLink)}" onclick="this.select()" />
      </label>
      <label>零命令行接入提示词（发给对方 Agent 对话框）
        <textarea id="inv-prompt" class="prompt-box" readonly>${esc(buildPrompt(defaultBase))}</textarea>
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="tbtn tbtn-primary" onclick="window.copyText('inv-prompt', this)">📋 一键复制接入提示词</button>
        <button class="tbtn" onclick="window.spawnDemo()">启动本地测试他机 Worker</button>
      </div>
    </div>`);
  document.getElementById('inv-base-url')?.addEventListener('input', (e) => {
    const b = (e.target.value || '').trim().replace(/\/+$/, '') || defaultBase;
    document.getElementById('inv-join-url').value = `${b}/join.html`;
    document.getElementById('inv-prompt').value = buildPrompt(b);
  });
};
window.spawnDemo = async () => { await api('/api/collab/spawn-demo-remote', 'POST'); window.closeAllOverlays(); setTimeout(refresh, 700); };

document.getElementById('btn-new-task').addEventListener('click', () => {
  showModal(`
    <div class="card-head"><h3>派发协同任务</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <form id="nt-form" class="modal-body">
      <label>任务名称<input id="nt-title" type="text" required placeholder="例如：跨机竞品数据清洗与摘要" /></label>
      <div class="form-row">
        <label>指定目标 Agent<select id="nt-target">${buildTargetOptionsHtml()}</select></label>
        <label>回馈模式<select id="nt-vis"><option value="explicit">📋 显性（回传摘要）</option><option value="implicit">🔇 隐性（静默入信箱）</option></select></label>
      </div>
      <label>Token 上限 Max (K)<input id="nt-max" type="number" value="1200" /></label>
      <label class="check-row"><input id="nt-sens" type="checkbox" /><span>模拟包含 .env 敏感凭证（触发脱敏告警）</span></label>
      <button type="submit" class="tbtn tbtn-primary">立即派发</button>
    </form>`);
  document.getElementById('nt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [targetKind, targetId, targetName] = (document.getElementById('nt-target').value || 'local||本机').split('|');
    await api('/api/tasks/dispatch', 'POST', {
      title: document.getElementById('nt-title').value.trim(),
      mode: targetKind === 'remote' ? 'remote' : 'local',
      target_node_id: targetKind === 'remote' ? (targetId || null) : null,
      target_name: targetName || null,
      visibility: document.getElementById('nt-vis').value,
      max_k: Number(document.getElementById('nt-max').value) || 1200,
      has_sensitive: document.getElementById('nt-sens').checked,
      content: 'topology-dispatch-pointer',
    });
    window.closeAllOverlays();
    await refresh();
  });
});

document.getElementById('btn-invite-remote').addEventListener('click', window.openInviteModal);

document.getElementById('btn-open-inbox').addEventListener('click', async () => {
  const res = await api('/api/conductor/inbox');
  showModal(`
    <div class="card-head"><h3>📥 主代理 read_inbox 回馈信箱</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      ${res.items?.length ? res.items.map((i) => `<div class="hub-task-row" style="flex-direction:column;align-items:flex-start;"><strong>${i.priority === 'alert' ? '⚠️' : i.priority === 'silent' ? '🔇' : '📋'} ${esc(i.title)}</strong><div class="muted">${esc(i.summary)}</div></div>`).join('') : '<div class="muted">信箱暂无记录</div>'}
      <button class="tbtn tbtn-primary" onclick="window.markInboxRead()">全部标记已读并复制主对话摘要</button>
    </div>`);
});
window.markInboxRead = async () => {
  const res = await api('/api/conductor/inbox/read', 'POST', {});
  navigator.clipboard?.writeText(res.digestForConductor || '').catch(() => {});
  window.closeAllOverlays();
  await refresh();
};

document.getElementById('btn-open-migration').addEventListener('click', () => {
  window.closeAllOverlays();
  const b = bundleInfo || { exists: false, files: [] };
  const files = ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/', 'blobs/'];
  document.getElementById('migration-body').innerHTML = `
    <div class="muted">更换主控 Agent 时，新主控只需读取项目下的 <code>.agentpool/</code> 即可无缝接管。</div>
    <div class="bundle-files">${files.map((f) => `<span class="bundle-pill ${b.exists ? '' : 'missing'}">.agentpool/${f}</span>`).join('')}</div>
    <input id="mig-note" type="text" placeholder="可选：给下一任主控 Agent 留交接备注..." />
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="tbtn tbtn-primary" onclick="window.migExport()">一键导出至 .agentpool/</button>
      <button class="tbtn" onclick="window.migImport()" ${b.exists ? '' : 'disabled'}>从 .agentpool/ 导入接管</button>
    </div>
    ${b.handoffMarkdown ? `<pre class="bundle-preview">${esc(b.handoffMarkdown)}</pre>` : ''}`;
  document.getElementById('migration-drawer').classList.remove('hidden');
});
window.migExport = async () => { await api('/api/conductor/bundle/export', 'POST', { handoffNotes: document.getElementById('mig-note')?.value || '' }); await refresh(); document.getElementById('btn-open-migration').click(); };
window.migImport = async () => { await api('/api/conductor/bundle/import', 'POST', {}); window.closeAllOverlays(); await refresh(); };

document.getElementById('btn-open-settings').addEventListener('click', () => {
  window.closeAllOverlays();
  const s = state.settings || {};
  document.getElementById('settings-body').innerHTML = `
    <div class="form-row">
      <label>最大并发任务数<input id="st-conc" type="number" value="${s.maxConcurrentTasks || 6}" /></label>
      <label>指针信封上限 (KB)<input id="st-kb" type="number" value="${s.envelopeMaxKb || 4}" /></label>
    </div>
    <div style="border-top:1px solid var(--border);padding-top:10px;margin-top:6px;">
      <div class="col-title" style="margin-bottom:6px;"><span>🌐 长期跨机中继 Relay（免隧道 / 固定房间码）</span><span class="pill ${relayStatus.connected ? 'pill-done' : 'pill-run'}">${relayStatus.enabled ? (relayStatus.connected ? '已连通' : '未连通') : '未启用'}</span></div>
      <label>Relay 中继地址<input id="st-relay-url" type="text" placeholder="例如：http://127.0.0.1:4330 或 https://xxx.workers.dev" value="${esc(s.relayUrl || '')}" /></label>
      <div class="form-row">
        <label>固定房间码<input id="st-relay-room" type="text" placeholder="例如：team-alpha" value="${esc(s.relayRoom || '')}" /></label>
        <label>房间 E2EE 密钥（可选）<input id="st-relay-secret" type="password" placeholder="留空则明文指针" value="${esc(s.relaySecret || '')}" /></label>
      </div>
      <button type="button" class="tbtn" style="margin-top:4px;" onclick="document.getElementById('st-relay-room').value='room-'+Math.random().toString(36).slice(2,8)">随机生成房间码</button>
    </div>
    <div style="display:flex;gap:8px;margin-top:6px;">
      <button class="tbtn tbtn-primary" onclick="window.saveSet()">保存参数</button>
      <button class="tbtn tbtn-amber" onclick="window.resetAll()">清空重置状态</button>
    </div>
    <h4 style="margin:8px 0 4px;">审计日志</h4>
    <div class="live-terminal">${(state.auditLogs || []).slice().reverse().map((l) => `<div class="term-line">${esc(l)}</div>`).join('')}</div>`;
  document.getElementById('settings-drawer').classList.remove('hidden');
});
window.saveSet = async () => {
  await api('/api/settings', 'POST', {
    maxConcurrentTasks: Number(document.getElementById('st-conc').value),
    envelopeMaxKb: Number(document.getElementById('st-kb').value),
    relayUrl: document.getElementById('st-relay-url')?.value?.trim() || '',
    relayRoom: document.getElementById('st-relay-room')?.value?.trim() || '',
    relaySecret: document.getElementById('st-relay-secret')?.value || '',
  });
  await api('/api/relay/sync', 'POST', {});
  window.closeAllOverlays();
  await refresh();
};
window.resetAll = async () => { await api('/api/reset', 'POST'); window.closeAllOverlays(); await refresh(); };

window.addEventListener('resize', drawSvgLinks);
document.getElementById('btn-toggle-chat')?.addEventListener('click', () => {
  document.getElementById('chat-body')?.classList.toggle('hidden');
});
document.getElementById('chat-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('chat-input');
  const text = inp?.value?.trim();
  if (!text) return;
  const [targetKind, targetId, targetName] = (document.getElementById('chat-target-sel')?.value || 'local|agy|主代理').split('|');
  inp.value = '';
  const res = await api('/api/chat/send', 'POST', { targetKind, targetId, targetName, text });
  if (res.ok) {
    chatMessages = res.messages || [];
    await refresh();
  }
});
refresh();
setInterval(() => {
  const t = document.activeElement?.tagName;
  if (t !== 'INPUT' && t !== 'SELECT' && t !== 'TEXTAREA') refresh();
}, 2500);
