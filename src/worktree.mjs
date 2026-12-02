import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DATA_DIR, ROOT_DIR } from './config.mjs';

export function provisionWorktree(taskId, repoDir = ROOT_DIR) {
  const safeId = String(taskId).replace(/[^a-zA-Z0-9_-]/g, '');
  const branch = `agentpool/${safeId}`;
  const wtDir = path.join(DATA_DIR, 'worktrees', safeId);
  fs.mkdirSync(path.dirname(wtDir), { recursive: true });

  const hasGitDir = fs.existsSync(path.join(repoDir, '.git'));
  if (hasGitDir && !fs.existsSync(wtDir)) {
    try {
      execFileSync('git', ['worktree', 'add', '-b', branch, wtDir], { cwd: repoDir, stdio: 'pipe' });
      return { mode: 'git-worktree', branch, path: wtDir, createdAt: new Date().toISOString() };
    } catch {
      // Fallback to isolated sandbox directory if git is missing or branch exists
    }
  }

  fs.mkdirSync(wtDir, { recursive: true });
  const marker = path.join(wtDir, 'ISOLATION.txt');
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(marker, `taskId=${safeId}\nbranch=${branch}\nmode=sandbox-dir\ncreatedAt=${new Date().toISOString()}\n`, 'utf8');
  }
  return { mode: 'sandbox-dir', branch, path: wtDir, createdAt: new Date().toISOString() };
}
