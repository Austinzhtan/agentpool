import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { AGENT_ROLES, DATA_DIR, DB_PATH, DEFAULT_SETTINGS } from './config.mjs';
import { detectLocalAgents } from './detector.mjs';
import { scanAgentUsage } from './usageScanner.mjs';

fs.mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    pools_json TEXT NOT NULL,
    min_k INTEGER NOT NULL,
    max_k INTEGER NOT NULL,
    buy_used_k INTEGER NOT NULL DEFAULT 0,
    sell_used_k INTEGER NOT NULL DEFAULT 0,
    sell_total_k INTEGER NOT NULL DEFAULT 1000,
    buy_usd REAL NOT NULL DEFAULT 0,
    sell_usd REAL NOT NULL DEFAULT 0,
    local_used_24h_k INTEGER NOT NULL DEFAULT 0,
    local_total_k INTEGER NOT NULL DEFAULT 0,
    usage_source TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    detected_path TEXT,
    lent_to TEXT NOT NULL DEFAULT '',
    lent_quota_k INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_project TEXT NOT NULL,
    checkpoint_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    pool TEXT NOT NULL,
    est_k INTEGER NOT NULL,
    used_k INTEGER NOT NULL,
    max_k INTEGER NOT NULL,
    frozen_usd REAL NOT NULL DEFAULT 0,
    actual_usd REAL NOT NULL DEFAULT 0,
    refund_usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    envelope_kb REAL NOT NULL,
    raw_kb INTEGER NOT NULL,
    blob_sha256 TEXT,
    chain_json TEXT NOT NULL,
    feedback_summary TEXT,
    worktree_json TEXT,
    events_json TEXT NOT NULL DEFAULT '[]',
    gate_json TEXT,
    visibility TEXT NOT NULL DEFAULT 'explicit',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS checkpoints (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    summary TEXT NOT NULL,
    artifact_sha256 TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    amount_usd REAL NOT NULL,
    fee_usd REAL NOT NULL,
    seller_usd REAL NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT,
    visibility TEXT NOT NULL,
    priority TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    pointer_sha256 TEXT,
    read_flag INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    target_agent TEXT NOT NULL,
    content TEXT NOT NULL,
    task_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collab_nodes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    machine TEXT NOT NULL,
    status TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    capabilities_json TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '本机与他机双向（用于本机+用于他机）',
    min_k INTEGER NOT NULL DEFAULT 20,
    max_k INTEGER NOT NULL DEFAULT 4000,
    in_used_k INTEGER NOT NULL DEFAULT 0,
    out_used_k INTEGER NOT NULL DEFAULT 0,
    username TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS collab_jobs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    target_node_id TEXT,
    from_node TEXT NOT NULL,
    input_sha256 TEXT NOT NULL,
    input_url TEXT NOT NULL,
    output_sha256 TEXT,
    output_url TEXT,
    output_preview TEXT,
    checkpoint_id TEXT NOT NULL,
    status TEXT NOT NULL,
    lease_holder TEXT,
    events_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// Safe migrations for existing SQLite databases
const safeAlter = (sql) => { try { db.exec(sql); } catch {} };
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN role TEXT NOT NULL DEFAULT '本机与他机双向（用于本机+用于他机）';`);
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN min_k INTEGER NOT NULL DEFAULT 20;`);
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN max_k INTEGER NOT NULL DEFAULT 4000;`);
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN in_used_k INTEGER NOT NULL DEFAULT 0;`);
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN out_used_k INTEGER NOT NULL DEFAULT 0;`);
safeAlter(`ALTER TABLE tasks ADD COLUMN worktree_json TEXT;`);
safeAlter(`ALTER TABLE tasks ADD COLUMN events_json TEXT NOT NULL DEFAULT '[]';`);
safeAlter(`ALTER TABLE tasks ADD COLUMN gate_json TEXT;`);
safeAlter(`ALTER TABLE tasks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'explicit';`);
safeAlter(`ALTER TABLE collab_nodes ADD COLUMN username TEXT NOT NULL DEFAULT '';`);
safeAlter(`ALTER TABLE agents ADD COLUMN lent_to TEXT NOT NULL DEFAULT '';`);
safeAlter(`ALTER TABLE agents ADD COLUMN lent_quota_k INTEGER NOT NULL DEFAULT 0;`);

export function getMeta(key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setMeta(key, val) {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, JSON.stringify(val));
}

export function addAudit(category, message) {
  const t = new Date().toTimeString().slice(0, 8);
  db.prepare('INSERT INTO audit_logs (category, message, created_at) VALUES (?, ?, ?)').run(category, message, t);
}

export function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM agents').get().c;
  if (count > 0) return;
  resetDatabase();
}

export function resetDatabase() {
  db.exec('DELETE FROM meta; DELETE FROM agents; DELETE FROM tasks; DELETE FROM checkpoints; DELETE FROM ledger; DELETE FROM audit_logs; DELETE FROM collab_nodes; DELETE FROM collab_jobs; DELETE FROM inbox; DELETE FROM chat_messages;');
  const { detected } = detectLocalAgents();
  const list = detected.length ? detected : [{
    id: 'agy', name: 'Google Antigravity', sourceType: '默认回退', detectedPath: '',
    minK: 100, maxK: 8000,
  }];
  const first = list[0];
  const second = list[1] || list[0];

  setMeta('intercepted_count', 0);
  setMeta('relay_count', 0);
  setMeta('app_settings', DEFAULT_SETTINGS);
  setMeta('conductor', { connected: false, agentId: first.id, agentName: first.name, connectedAt: null });

  const insAgent = db.prepare(`INSERT INTO agents (id, name, role, pools_json, min_k, max_k, buy_used_k, sell_used_k, sell_total_k, buy_usd, sell_usd, local_used_24h_k, local_total_k, usage_source, status, detected_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`);
  list.forEach((a, idx) => {
    const u = scanAgentUsage(a.id);
    const role = idx === 0 ? AGENT_ROLES[1] : (idx % 2 === 1 ? AGENT_ROLES[0] : AGENT_ROLES[2]);
    insAgent.run(a.id, a.name, role, '[]', a.minK || 20, a.maxK || 4000, 0, 0, a.maxK || 4000, u.used24hK, u.totalUsedK, u.source, `已探测 · ${a.sourceType}`, a.detectedPath || '');
  });

  addAudit('初始化', '中控台已按本机环境初始化，当前无任务，等待主控 Agent 接入与对话需求派发');
}

seedIfEmpty();
