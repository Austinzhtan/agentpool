import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));
export const BLOB_DIR = path.join(DATA_DIR, 'blobs');
export const DB_PATH = path.join(DATA_DIR, 'agentpool.db');
export const BUNDLE_DIR = path.resolve(process.env.BUNDLE_DIR || path.join(ROOT_DIR, '.agentpool'));

export const APP_NAME = 'agentpool';
export const APP_VERSION = '0.8.6';
export const PROJECT_NAME = process.env.PROJECT_NAME || path.basename(ROOT_DIR);

export const PORT = Number(process.env.PORT || 4320);
export const HOST = process.env.HOST || '0.0.0.0';
export const SIGN_SECRET = process.env.SIGN_SECRET || 'agentpool-local-dev-secret';

export const AGENT_ROLES = [
  '仅本机协同',
  '本机与他机双向（用于本机+用于他机）',
  '用于他机',
];

export const DEFAULT_SETTINGS = {
  defaultCollabMode: 'local',      // 'local' | 'remote' | 'hybrid'
  pollIntervalMs: 2000,            // 前端状态轮询间隔 (ms)
  maxConcurrentTasks: 6,           // 最大并发协同任务数
  auditRetention: 200,             // 审计日志保留条数
  heartbeatTimeoutSec: 90,         // 他机节点心跳超时 (s)
  leaseTimeoutSec: 120,            // 任务租约超时回收 (s)
  cockpitMaxInstances: 4,          // Cockpit Tools 同平台多开实例上限
  envelopeMaxKb: 4,                // 指针信封最大体积 (KB)
  signTtlSec: 7200,                // HMAC 签名 URL 有效期 (s)
  sanitizeEnabled: true,           // 出站强制脱敏守卫
  verifySha256OnImport: true,      // 导入 .agentpool/ 强制 SHA-256 校验
  autoExportBundle: false,         // 任务验收后自动导出 .agentpool/
  autoConductorSwitch: true,       // 允许主控自动切换接管
  relayUrl: 'https://relay.publicagentpool.top', // 长期跨机中继 Relay 地址（默认公共中继，可改私有）
  relayRoom: '',                   // 固定房间码
  relayToken: '',                  // 房间访问令牌 X-Room-Token，防未授权读写
  relaySecret: '',                 // 房间端到端加密密钥（可选）
};

export const RELAY_NODES = [
  '他机节点 (Cloudflare Tunnel)',
  '本机协同 (Cockpit 实例#2)',
  '本机协同 (副节点)',
];
