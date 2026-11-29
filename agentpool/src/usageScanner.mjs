import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();

function scanAntigravity() {
  const brainDir = path.join(HOME, '.gemini', 'antigravity', 'brain');
  if (!fs.existsSync(brainDir)) return { used24hK: 0, totalUsedK: 0, calls: 0, source: '未找到本地日志' };

  const cutoff = Date.now() - 86400_000;
  let totalEff = 0;
  let recentEff = 0;
  let calls = 0;

  try {
    for (const ent of fs.readdirSync(brainDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const f = path.join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(f)) continue;
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.includes('"input_tokens"')) continue;
        try {
          const obj = JSON.parse(line);
          const inp = Number(obj.input_tokens) || 0;
          const cache = Number(obj.cache_read_tokens) || 0;
          const out = Number(obj.output_tokens) || 0;
          const eff = inp + out + 0.1 * cache;
          totalEff += eff;
          calls += 1;
          if (obj.created_at && Date.parse(obj.created_at) >= cutoff) {
            recentEff += eff;
          }
        } catch {}
      }
    }
  } catch {}

  return {
    used24hK: Math.round(recentEff / 1000),
    totalUsedK: Math.round(totalEff / 1000),
    calls,
    source: '实测日志 (transcript.jsonl)',
  };
}

function walkJsonl(dir, depth = 0, out = []) {
  if (depth > 4 || !fs.existsSync(dir)) return out;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkJsonl(p, depth + 1, out);
      else if (ent.name.endsWith('.jsonl')) out.push(p);
    }
  } catch {}
  return out;
}

function scanCodex() {
  const sessDir = path.join(HOME, '.codex', 'sessions');
  const files = walkJsonl(sessDir);
  if (!files.length) return { used24hK: 0, totalUsedK: 0, calls: 0, source: '未找到会话日志' };

  let total = 0;
  let calls = 0;
  for (const f of files) {
    try {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.includes('input_tokens') && !line.includes('total_tokens')) continue;
        const mTot = line.match(/"total_tokens"\s*:\s*(\d+)/);
        if (mTot) {
          total += Number(mTot[1]);
          calls += 1;
        }
      }
    } catch {}
  }
  return {
    used24hK: 0,
    totalUsedK: Math.round(total / 1000),
    calls,
    source: calls > 0 ? '实测日志 (.codex/sessions)' : '日志无token字段',
  };
}

export function scanAgentUsage(agentId) {
  if (agentId === 'agy') return scanAntigravity();
  if (agentId === 'codex') return scanCodex();
  return { used24hK: 0, totalUsedK: 0, calls: 0, source: '未公开本地日志' };
}
