import readline from 'node:readline';
import { APP_VERSION } from './config.mjs';
import * as svc from './poolService.mjs';
import * as collab from './collabService.mjs';
import * as migration from './migrationService.mjs';

const TOOLS = [
  { name: 'pool_get_rules', description: '读取 agentpool 协同规则、脱敏策略、全局参数与 .agentpool/ 迁移规范', inputSchema: { type: 'object', properties: {} } },
  { name: 'pool_conductor_connect', description: '注册本机主控 Agent 接入中控台', inputSchema: { type: 'object', properties: { agentId: { type: 'string' } } } },
  { name: 'pool_dispatch_task', description: '创建协同任务（默认本机协同，或指定 mode=remote 转交他机跨机协同）', inputSchema: { type: 'object', properties: { title: { type: 'string' }, source_project: { type: 'string' }, raw_kb: { type: 'number' }, mode: { type: 'string' }, content: { type: 'string' } }, required: ['title'] } },
  { name: 'pool_overflow_platform', description: '将运行中任务保存检查点并转交他机跨机节点协同', inputSchema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] } },
  { name: 'pool_accept_task', description: '主控回读产物并完成 SHA-256 验收回流', inputSchema: { type: 'object', properties: { taskId: { type: 'string' }, artifact_content: { type: 'string' } }, required: ['taskId'] } },
  { name: 'pool_status', description: '获取当前中控台主控状态、Agent 矩阵、全局参数与任务列表', inputSchema: { type: 'object', properties: {} } },
  { name: 'pool_read_inbox', description: '读取主控 Agent 回馈信箱（含异常告警、显性报告摘要与隐性任务聚合）', inputSchema: { type: 'object', properties: { markRead: { type: 'boolean' } } } },
  { name: 'pool_export_bundle', description: '将当前项目状态、结构化记忆(MEMORY/HANDOFF/STATE/RULES)、检查点与指针 Blobs 导出至 .agentpool/ 目录', inputSchema: { type: 'object', properties: { nextConductor: { type: 'string' }, handoffNotes: { type: 'string' }, memoryNotes: { type: 'string' }, bundleDir: { type: 'string' } } } },
  { name: 'pool_import_bundle', description: '从 .agentpool/ 统一目录校验 SHA-256 并导入项目上下文与任务状态，可选切换新主控 Agent 无缝接管', inputSchema: { type: 'object', properties: { bundleDir: { type: 'string' }, newConductorId: { type: 'string' }, newConductorName: { type: 'string' } } } },
  { name: 'collab_dispatch_job', description: '派发跨机(remote)或本机(local)指针协作任务，自动脱敏并生成 HMAC 限时签名 URL', inputSchema: { type: 'object', properties: { title: { type: 'string' }, target_kind: { type: 'string' }, target_node_id: { type: 'string' }, content: { type: 'string' } }, required: ['title'] } },
  { name: 'collab_verify_job', description: '主控核验跨机协作节点回传产物的 SHA-256 并验收完成', inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] } },
];

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;

  // JSON-RPC notifications have no id and expect no reply
  if (id === undefined || id === null) return;

  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  const replyError = (code, message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');

  if (method === 'initialize') {
    return reply({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'agentpool-mcp', version: APP_VERSION } });
  }
  if (method === 'tools/list') {
    return reply({ tools: TOOLS });
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let data;
      if (name === 'pool_get_rules') data = svc.getRules();
      else if (name === 'pool_conductor_connect') data = svc.connectConductor(args.agentId || 'agy');
      else if (name === 'pool_dispatch_task') data = svc.dispatchTask(args);
      else if (name === 'pool_overflow_platform') data = svc.overflowToPlatform(args.taskId);
      else if (name === 'pool_accept_task') data = svc.acceptTask(args.taskId, args.artifact_content);
      else if (name === 'pool_status') data = svc.getState();
      else if (name === 'pool_read_inbox') data = svc.readInbox({ markRead: Boolean(args.markRead) });
      else if (name === 'pool_export_bundle') data = migration.exportBundle(args);
      else if (name === 'pool_import_bundle') data = migration.importBundle(args);
      else if (name === 'collab_dispatch_job') data = collab.createJob(args);
      else if (name === 'collab_verify_job') data = collab.verifyJob(args.jobId);
      else return reply({ isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] });
      return reply({ content: [{ type: 'text', text: JSON.stringify(data) }] });
    } catch (err) {
      return reply({ isError: true, content: [{ type: 'text', text: err.message || String(err) }] });
    }
  }
  return replyError(-32601, `Method not found: ${method}`);
});
