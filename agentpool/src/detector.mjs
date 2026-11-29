import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');

function findInPath(cmds) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const cmd of cmds) {
    for (const d of dirs) {
      for (const ext of exts) {
        const full = path.join(d, cmd + ext);
        try {
          if (fs.existsSync(full)) return full;
        } catch {}
      }
    }
  }
  return null;
}

function firstExisting(paths) {
  for (const p of paths) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {}
  }
  return null;
}

const CATALOG = [
  {
    id: 'agy',
    name: 'Google Antigravity',
    cmds: ['antigravity', 'agy'],
    appDirs: [path.join(LOCAL, 'Programs', 'antigravity'), path.join(ROAMING, 'Antigravity')],
    cfgDirs: [path.join(HOME, '.gemini', 'antigravity')],
    defaultRole: '双向(自用+卖给平台)',
    defaultPools: ['mid', 'high'],
    minK: 100,
    maxK: 8000,
  },
  {
    id: 'workbuddy',
    name: 'WorkBuddy',
    cmds: ['workbuddy'],
    appDirs: [path.join(LOCAL, 'Programs', 'WorkBuddy'), path.join(LOCAL, 'WorkBuddy'), path.join(ROAMING, 'WorkBuddy')],
    cfgDirs: [path.join(HOME, '.workbuddy'), path.join(HOME, 'WorkBuddy')],
    defaultRole: '不足时调平台',
    defaultPools: ['low', 'mid'],
    minK: 50,
    maxK: 4000,
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy',
    cmds: ['codebuddy'],
    appDirs: [path.join(LOCAL, 'CodeBuddyExtension'), path.join(LOCAL, 'Programs', 'CodeBuddy')],
    cfgDirs: [path.join(HOME, '.codebuddy')],
    defaultRole: '仅本机协同',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 2000,
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    cmds: ['codex'],
    appDirs: [],
    cfgDirs: [path.join(HOME, '.codex')],
    defaultRole: '不足时调平台',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 1500,
  },
  {
    id: 'claude',
    name: 'Claude Code',
    cmds: ['claude'],
    appDirs: [],
    cfgDirs: [path.join(HOME, '.claude', 'settings.json'), path.join(HOME, '.claude.json')],
    defaultRole: '闲置卖给平台',
    defaultPools: ['low', 'mid'],
    minK: 50,
    maxK: 2000,
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    cmds: ['gemini'],
    appDirs: [],
    cfgDirs: [path.join(HOME, '.gemini', 'settings.json')],
    defaultRole: '仅本机协同',
    defaultPools: ['low'],
    minK: 10,
    maxK: 200,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    cmds: ['cursor'],
    appDirs: [path.join(LOCAL, 'Programs', 'cursor')],
    cfgDirs: [path.join(HOME, '.cursor')],
    defaultRole: '仅本机协同',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 2000,
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    cmds: ['windsurf'],
    appDirs: [path.join(LOCAL, 'Programs', 'windsurf')],
    cfgDirs: [path.join(HOME, '.codeium', 'windsurf')],
    defaultRole: '仅本机协同',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 2000,
  },
  {
    id: 'trae',
    name: 'Trae',
    cmds: ['trae'],
    appDirs: [path.join(LOCAL, 'Programs', 'Trae')],
    cfgDirs: [path.join(HOME, '.trae')],
    defaultRole: '仅本机协同',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 2000,
  },
  {
    id: 'kiro',
    name: 'Kiro',
    cmds: ['kiro'],
    appDirs: [path.join(LOCAL, 'Programs', 'Kiro')],
    cfgDirs: [path.join(HOME, '.kiro')],
    defaultRole: '仅本机协同',
    defaultPools: ['low', 'mid'],
    minK: 20,
    maxK: 2000,
  },
];

export function detectLocalAgents() {
  const detected = [];
  const undetected = [];
  for (const item of CATALOG) {
    const cmdHit = findInPath(item.cmds);
    const appHit = firstExisting(item.appDirs);
    const cfgHit = firstExisting(item.cfgDirs);
    const detectedPath = cmdHit || appHit || cfgHit;
    const sourceType = cmdHit ? '命令行' : appHit ? '程序目录' : cfgHit ? '配置目录' : null;
    const entry = {
      id: item.id,
      name: item.name,
      installed: Boolean(detectedPath),
      sourceType,
      detectedPath,
      defaultRole: item.defaultRole,
      defaultPools: item.defaultPools,
      minK: item.minK,
      maxK: item.maxK,
    };
    if (entry.installed) detected.push(entry);
    else undetected.push(entry);
  }
  return { detected, undetected };
}
