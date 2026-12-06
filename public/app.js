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
              <span class="pill pill-exp">👤 @${esc(n.username || '未命名')} · ${n.status === 'online' ? '在线' : n.status === 'ondemand' ? '按需待命' : '离线'}</span>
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
      ${t.worktree ? `<span class="wt-badge">⎇ ${esc(t.worktree.branch)}</span>` : `<button class="tbtn" onclick="window.tdWorktree('${t.id}')">开辟隔离工作区</button>`}
      ${t.status !== 'done' && !t.gate?.pending ? `<button class="tbtn" onclick="window.tdGate('${t.id}','request')">人工审批卡点</button>` : ''}
      ${t.status === 'running' && t.mode === 'local' ? `<button class="tbtn tbtn-amber" onclick="window.tdOverflow('${t.id}')">转交他机协同</button>` : ''}
      ${t.status === 'running' && t.mode === 'remote' ? `<button class="tbtn tbtn-amber" onclick="window.tdRelay('${t.id}')">异常续跑</button>` : ''}
      ${t.status === 'paused' ? `<button class="tbtn tbtn-primary" onclick="window.tdAddBudget('${t.id}')">放宽 30% 上限继续</button>` : ''}
      ${t.status !== 'done' ? `<button class="tbtn tbtn-primary" onclick="window.tdAccept('${t.id}')">手动验收（兜底）</button>` : ''}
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

window.tdWorktree = async (id) => { await api(`/api/tasks/${id}/worktree`, 'POST'); window.showToast('✓ 已开辟独立隔离工作区'); await refresh(); };
window.tdGate = async (id, action) => { await api(`/api/tasks/${id}/gate`, 'POST', { action }); window.showToast(action === 'request' ? '⚠️ 已挂起人工审批卡点' : action === 'approve' ? '✓ 已批准放行' : '↩ 已打回重做'); await refresh(); };
window.tdOverflow = async (id) => { await api(`/api/tasks/${id}/overflow-platform`, 'POST'); window.showToast('✓ 已转交他机协同处理'); await refresh(); };
window.tdRelay = async (id) => { await api(`/api/tasks/${id}/relay`, 'POST'); window.showToast('✓ 已触发断点异常续跑'); await refresh(); };
window.tdBurn = async (id) => { await api(`/api/tasks/${id}/burn`, 'POST'); await refresh(); };
window.tdAddBudget = async (id) => { await api(`/api/tasks/${id}/add-budget`, 'POST'); window.showToast('✓ 已放宽 30% Token 上限'); await refresh(); };
window.tdAccept = async (id) => { await api(`/api/tasks/${id}/accept`, 'POST', {}); window.showToast('✓ 已完成手动验收并回流'); await refresh(); };
window.tdFeedback = async (e, id) => {
  e.preventDefault();
  const inp = document.getElementById('td-fb-input');
  if (!inp?.value?.trim()) return;
  await api(`/api/tasks/${id}/feedback`, 'POST', { author: '人工批注', message: inp.value.trim() });
  inp.value = '';
  window.showToast('✓ 批注指令已发送');
  await refresh();
};

window.showToast = (msg) => {
  let el = document.getElementById('ap-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ap-toast';
    el.className = 'toast-bar';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(window._apToastTimer);
  window._apToastTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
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
      <div class="muted">选择本机哪个 AI 作为总指挥，再把下方提示词发给它的对话框即可接管。</div>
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
  window.showToast('✓ 已切换并连接主控 Agent');
  await refresh();
};
window.cmScan = async () => { await api('/api/agents/scan', 'POST'); window.showToast('✓ 已重新扫描本机 Agent'); await refresh(); window.openConductorModal(); };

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
  const remoteOpts = (collab?.remoteNodes || []).map((n) => `<option value="remote|${esc(n.id)}|@${esc(n.username || '外部')}·${esc(n.name)}">🌐 他机(@${esc(n.username || '外部')}): ${esc(n.name)} [${n.status === 'online' ? '在线' : n.status === 'ondemand' ? '按需待命' : '离线'}]</option>`);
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
    window.showToast(`✓ 任务已派发给 ${targetName || '目标节点'}`);
    await refresh();
  });
};

const DEFAULT_RELAY_URL = 'https://relay.publicagentpool.top';

window.openInviteModal = async () => {
  const s = state?.settings || {};
  let room = String(s.relayRoom || '').trim() || `room-${Math.random().toString(36).slice(2, 8)}`;
  let token = String(s.relayToken || '').trim() || `tok-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
  let currentUrl = String(s.relayUrl || '').trim().replace(/\/+$/, '') || DEFAULT_RELAY_URL;
  let mode = currentUrl === DEFAULT_RELAY_URL ? 'public' : 'custom';

  if (!s.relayRoom || !s.relayToken) {
    await api('/api/settings', 'POST', { relayUrl: currentUrl, relayRoom: room, relayToken: token });
    await api('/api/relay/sync', 'POST', {});
    await refresh();
  }

  const RAW_KIT = 'https://raw.githubusercontent.com/Austinzhtan/agentpool/main/remote/';
  const buildPrompt = (url, rm, tok) => `【角色】你是接入 agentpool 跨机协同中枢的他机协作 Agent。
- 中枢地址：${url}
- 协同房间：${rm}
- 房间令牌（请求头 X-Room-Token）：${tok}
- 部署包清单：${RAW_KIT}MANIFEST.json
【Step 0 · 控制台与常驻/按需模式】
- 控制台链接（直接打开即可，无需部署）：${url}/console?relay=${encodeURIComponent(url)}&room=${encodeURIComponent(rm)}&token=${encodeURIComponent(tok)}（或下载 ${RAW_KIT}console.html 本地打开）
- 若本机可常驻运行 Node>=18，下载 ${RAW_KIT}worker.mjs 后执行（推荐加上 --exec 或 --api-url 实现无人值守全自动领单→执行→脱敏回传）：
  node worker.mjs run --relay ${url} --room ${rm} --token ${tok} --user <用户名> --exec "claude -p"
  （或 --api-url https://api.openai.com/v1/chat/completions --api-key <KEY>；不加 --exec 则仅落盘，需手动 submit）
- 若你是对话触发型 Agent，无需维持 20 秒心跳：注册时传 "mode":"ondemand" 即可（系统显示「按需待命」，不影响领单）。
【Step 1 · 连通检查与注册（所有 /rooms 接口均需带请求头 X-Room-Token: ${tok}）】
- 先检查 GET ${url}/health（异常则立即反馈）。
- 注册上线：POST ${url}/rooms/${encodeURIComponent(rm)}/nodes/register {"username":"<用户名>","name":"WorkBuddy","machine":"Remote-PC","mode":"ondemand","maxK":4000}（未指定用户名时用本机主机名或简短英文标识并告知用户）。
【Step 2 · 领单、验签与安全回传】
- 领单：POST ${url}/rooms/${encodeURIComponent(rm)}/jobs/claim {"node_id":"u-<你的用户名>-WorkBuddy","kind":"remote"}
- 验签与容量：若返回 inputHmac，用房间令牌（或 E2EE 密钥）对 "id|checkpointId|payload" 计算 HMAC-SHA256 核对；明文再核对 inputSha256；若 encrypted=true 且无密钥，拒单并回报 [NEED_SECRET]；若任务超过 maxK，拒单并回报 [REJECTED: EXCEEDS_MAXK]。
- 安全边界：默认仅执行只读分析/文本处理，禁止擅自改写重要文件、发邮件/消息、删数据或执行高危命令；若任务要求此类操作，先向当前他机用户确认，无人响应则回传 [NEED_LOCAL_APPROVAL]。
- 自动脱敏：回传前按规则将 API Key（sk-/ghp_/AKIA）、私钥块、password/token/secret 字段、手机号、身份证号自动替换为 [REDACTED] 后直接提交；仅当核心产物本身无法脱敏时才询问他机用户。
- 回传：POST ${url}/rooms/${encodeURIComponent(rm)}/jobs/<jobId>/submit {"node_id":"u-<你的用户名>-WorkBuddy","output_content":"<处理结果>"}`;

  showModal(`
    <div class="card-head"><h3>🌐 邀请他机 / 朋友的 Agent 接入</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      <div class="col-title"><span>Step 1 · 选择接入中枢类型</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button type="button" id="inv-mode-pub" class="tbtn ${mode === 'public' ? 'tbtn-primary' : ''}">🌐 平台默认中枢（推荐·个人/公开）</button>
        <button type="button" id="inv-mode-ent" class="tbtn ${mode === 'custom' ? 'tbtn-primary' : ''}">🏢 自建私有中枢（企业/自有服务器）</button>
      </div>
      <div id="inv-custom-wrap" class="${mode === 'custom' ? '' : 'hidden'}">
        <label>输入你的私有中枢地址（如 <code>https://relay.company.com</code> 或 <code>http://服务器IP:4330</code>）
          <input id="inv-custom-url" type="text" value="${mode === 'custom' ? esc(currentUrl) : ''}" placeholder="https://relay.your-company.com" />
        </label>
      </div>
      <div class="form-row" style="align-items:flex-end;">
        <label style="flex:1;">协同房间码（双方一致即可自动配对）
          <input id="inv-room" type="text" value="${esc(room)}" />
        </label>
        <button type="button" id="inv-rand-room" class="tbtn">🎲 换一个</button>
      </div>
      <div class="form-row" style="align-items:flex-end;">
        <label style="flex:1;">房间令牌 (X-Room-Token，防未授权读写)
          <input id="inv-token" type="text" value="${esc(token)}" />
        </label>
        <button type="button" id="inv-rand-token" class="tbtn">🔑 换令牌</button>
      </div>

      <div class="col-title" style="margin-top:4px;"><span>Step 2 · 复制提示词发给对方 Agent</span></div>
      <textarea id="inv-prompt" class="prompt-box" readonly>${esc(buildPrompt(currentUrl, room, token))}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="tbtn tbtn-primary" onclick="window.copyText('inv-prompt', this)">📋 一键复制接入提示词</button>
        <button type="button" id="inv-copy-link" class="tbtn">🔗 复制他机控制台链接</button>
      </div>

      <div class="col-title" style="margin-top:4px;"><span>Step 3 · 启用并开始协同</span></div>
      <div class="muted">对方上线后会自动出现在左侧「他机节点」，即可点击任务「🚀 派发」或通过对话框调度。</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="inv-apply" class="tbtn tbtn-primary">✓ 应用当前中枢配置</button>
        <button type="button" class="tbtn" onclick="window.spawnDemo()">启动本地测试他机 Worker</button>
      </div>
    </div>`);

  const syncUi = () => {
    const u = mode === 'public'
      ? DEFAULT_RELAY_URL
      : ((document.getElementById('inv-custom-url')?.value || '').trim().replace(/\/+$/, '') || 'https://你的私有中枢地址');
    const rm = (document.getElementById('inv-room')?.value || '').trim() || room;
    const tok = (document.getElementById('inv-token')?.value || '').trim() || token;
    document.getElementById('inv-mode-pub').classList.toggle('tbtn-primary', mode === 'public');
    document.getElementById('inv-mode-ent').classList.toggle('tbtn-primary', mode === 'custom');
    document.getElementById('inv-custom-wrap').classList.toggle('hidden', mode === 'public');
    document.getElementById('inv-prompt').value = buildPrompt(u, rm, tok);
    // 所见即所得：展示给他机的中枢/房间码/令牌必须与本机一致，否则派单会进入另一个房间
    if (/^https?:\/\//.test(u) && !u.includes('你的私有')) {
      clearTimeout(window.__invApplyTimer);
      window.__invApplyTimer = setTimeout(async () => {
        await api('/api/settings', 'POST', { relayUrl: u, relayRoom: rm, relayToken: tok });
        await api('/api/relay/sync', 'POST', {});
      }, 500);
    }
    return { u, rm, tok };
  };

  document.getElementById('inv-mode-pub').onclick = () => { mode = 'public'; syncUi(); };
  document.getElementById('inv-mode-ent').onclick = () => { mode = 'custom'; syncUi(); };
  document.getElementById('inv-custom-url').oninput = syncUi;
  document.getElementById('inv-room').oninput = syncUi;
  document.getElementById('inv-token').oninput = syncUi;
  document.getElementById('inv-rand-room').onclick = () => {
    document.getElementById('inv-room').value = `room-${Math.random().toString(36).slice(2, 8)}`;
    syncUi();
  };
  document.getElementById('inv-rand-token').onclick = () => {
    document.getElementById('inv-token').value = `tok-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
    syncUi();
  };
  document.getElementById('inv-copy-link').onclick = (e) => {
    const { u, rm, tok } = syncUi();
    const link = `${u}/console?relay=${encodeURIComponent(u)}&room=${encodeURIComponent(rm)}&token=${encodeURIComponent(tok)}`;
    navigator.clipboard?.writeText(link).then(() => {
      const btn = e.target; const old = btn.textContent; btn.textContent = '✓ 链接已复制';
      setTimeout(() => { btn.textContent = old; }, 1500);
    }).catch(() => {});
  };
  document.getElementById('inv-apply').onclick = async (e) => {
    const { u, rm, tok } = syncUi();
    await api('/api/settings', 'POST', { relayUrl: u, relayRoom: rm, relayToken: tok });
    await api('/api/relay/sync', 'POST', {});
    await refresh();
    const btn = e.target; btn.textContent = '✓ 已生效';
    setTimeout(() => { btn.textContent = '✓ 应用当前中枢配置'; }, 1500);
  };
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
    <div class="card-head"><h3>📥 后台回馈信箱 (read_inbox)</h3><button class="tbtn" onclick="window.closeAllOverlays()">关闭</button></div>
    <div class="modal-body">
      <div class="muted">隐性后台任务完成或触发脱敏告警时，结果会静默汇总在这里，不打断主对话。</div>
      ${res.items?.length ? res.items.map((i) => `<div class="hub-task-row" style="flex-direction:column;align-items:flex-start;"><strong>${i.priority === 'alert' ? '⚠️' : i.priority === 'silent' ? '🔇' : '📋'} ${esc(i.title)}</strong><div class="muted">${esc(i.summary)}</div></div>`).join('') : '<div class="muted">信箱暂无记录</div>'}
      <button class="tbtn tbtn-primary" onclick="window.markInboxRead()">全部标记已读并复制主对话摘要</button>
    </div>`);
});
window.markInboxRead = async () => {
  const res = await api('/api/conductor/inbox/read', 'POST', {});
  navigator.clipboard?.writeText(res.digestForConductor || '').catch(() => {});
  window.closeAllOverlays();
  window.showToast('✓ 已标记全部已读，并复制摘要到剪贴板');
  await refresh();
};

document.getElementById('btn-open-migration').addEventListener('click', () => {
  window.closeAllOverlays();
  const b = bundleInfo || { exists: false, files: [] };
  const files = ['HANDOFF.md', 'MEMORY.md', 'STATE.json', 'RULES.json', 'checkpoints/', 'blobs/'];
  document.getElementById('migration-body').innerHTML = `
    <div class="muted">当你要更换主控 AI（如换到 Claude / Cursor / Codex）或把项目拷到另一台电脑继续时，在这里打包交接上下文与未完成任务。</div>
    <div class="bundle-files">${files.map((f) => `<span class="bundle-pill ${b.exists ? '' : 'missing'}">.agentpool/${f}</span>`).join('')}</div>

    <div style="border-top:1px solid var(--border);padding-top:10px;margin-top:4px;">
      <div class="col-title" style="margin-bottom:6px;"><span>场景 A · 交接给下一个 AI（导出）</span></div>
      <label>1. 给下一任 AI 的交接备注（选填，将自动写入 <code>.agentpool/HANDOFF.md</code> 顶部）
        <input id="mig-note" type="text" placeholder="例如：重点接着排查登录接口超时问题..." />
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
        <button class="tbtn tbtn-primary" onclick="window.migExport()">📤 1. 一键导出交接包至 .agentpool/</button>
      </div>
      <label style="margin-top:10px;">2. 把下面这段「接管提示词」直接复制发给新 AI 对话框即可自动接管：
        <textarea id="mig-prompt" class="prompt-box" readonly>${esc(b.takeoverPrompt || '请先点击上方「一键导出交接包至 .agentpool/」生成接管提示词。')}</textarea>
      </label>
      <button class="tbtn" style="margin-top:6px;" onclick="window.copyText('mig-prompt', this)">📋 2. 一键复制接管提示词</button>
      ${b.handoffMarkdown ? `
        <details style="margin-top:8px;">
          <summary class="muted" style="cursor:pointer;">📄 查看本地生成的 .agentpool/HANDOFF.md 文件原文（供 AI 自动读取，无需手动发）</summary>
          <pre class="bundle-preview" style="margin-top:6px;">${esc(b.handoffMarkdown)}</pre>
        </details>` : ''}
    </div>

    <div style="border-top:1px solid var(--border);padding-top:10px;margin-top:6px;">
      <div class="col-title" style="margin-bottom:6px;"><span>场景 B · 在新机器/新会话恢复中控台（导入）</span></div>
      <div class="muted" style="margin-bottom:8px;">当你把带有 <code>.agentpool/</code> 的项目拷到本机，想把历史任务和节点恢复到当前网页中控台时点击：</div>
      <button class="tbtn" onclick="window.migImport()" ${b.exists ? '' : 'disabled'}>📥 从本地 .agentpool/ 恢复中控台状态</button>
    </div>`;
  document.getElementById('migration-drawer').classList.remove('hidden');
});
window.migExport = async () => {
  await api('/api/conductor/bundle/export', 'POST', { handoffNotes: document.getElementById('mig-note')?.value || '' });
  window.showToast('✓ 已导出至项目 .agentpool/ 目录（含交接备注与状态快照）');
  await refresh();
  document.getElementById('btn-open-migration').click();
};
window.migImport = async () => {
  await api('/api/conductor/bundle/import', 'POST', {});
  window.closeAllOverlays();
  window.showToast('✓ 已校验 SHA-256 并从 .agentpool/ 恢复中控台状态');
  await refresh();
};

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
      <div class="muted" style="margin-bottom:6px;">默认已填入官方免费公共中继，普通用户无需修改；企业/私有服务器用户可替换成自己的地址。</div>
      <label>Relay 中继地址<input id="st-relay-url" type="text" placeholder="例如：http://127.0.0.1:4330 或 https://xxx.workers.dev" value="${esc(s.relayUrl || '')}" /></label>
      <div class="form-row">
        <label>固定房间码<input id="st-relay-room" type="text" placeholder="例如：team-alpha" value="${esc(s.relayRoom || '')}" /></label>
        <label>房间令牌 (X-Room-Token)<input id="st-relay-token" type="text" placeholder="可选，防未授权读写" value="${esc(s.relayToken || '')}" /></label>
      </div>
      <label>房间 E2EE 密钥（可选）<input id="st-relay-secret" type="password" placeholder="留空则明文指针" value="${esc(s.relaySecret || '')}" /></label>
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
    relayToken: document.getElementById('st-relay-token')?.value?.trim() || '',
    relaySecret: document.getElementById('st-relay-secret')?.value || '',
  });
  await api('/api/relay/sync', 'POST', {});
  window.closeAllOverlays();
  window.showToast('✓ 设置已保存并同步');
  await refresh();
};
window.resetAll = async () => {
  if (!confirm('确认清空当前所有任务与节点状态吗？')) return;
  await api('/api/reset', 'POST');
  window.closeAllOverlays();
  window.showToast('✓ 已清空重置状态');
  await refresh();
};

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
