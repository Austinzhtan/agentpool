/**
 * Zero-Git GitHub Repository Publisher (uses Node.js >=22 built-in fetch + GitHub REST API).
 *
 * Usage:
 *   $env:GITHUB_TOKEN="ghp_your_token"
 *   node scripts/github-upload.mjs --repo agentpool --visibility public
 *
 * Options:
 *   --owner <username>        GitHub username or org (defaults to authenticated user)
 *   --repo <name>             Repository name (default: agentpool)
 *   --branch <name>           Target branch (default: main)
 *   --visibility <pub|priv>   public or private (default: public)
 *   --message <text>          Commit message
 *   --dry-run                 Only list files that would be uploaded
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const getArg = (k, def = null) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const hasFlag = (k) => args.includes(k);

const REPO = getArg('--repo', 'agentpool');
const BRANCH = getArg('--branch', 'main');
const VISIBILITY = getArg('--visibility', 'public');
const COMMIT_MSG = getArg('--message', 'feat: initial release of agentpool');
const DRY_RUN = hasFlag('--dry-run');
let OWNER = getArg('--owner', null);
const TOKEN = process.env.GITHUB_TOKEN || '';

const EXCLUDE_EXACT = new Set(['.git', 'node_modules', '.env', 'Thumbs.db', '.DS_Store']);
function shouldExclude(relPosix) {
  const parts = relPosix.split('/');
  if (parts.some((p) => EXCLUDE_EXACT.has(p))) return true;
  if (/^data\/.+\.db(-shm|-wal)?$/i.test(relPosix)) return true;
  if (relPosix.startsWith('data/blobs/')) return true;
  if (relPosix.startsWith('bin/') && relPosix !== 'bin/.gitkeep') return true;
  if (/^\.env\..+/.test(relPosix) && relPosix !== '.env.example') return true;
  if (/\.(pem|key|log)$/i.test(relPosix)) return true;
  if (relPosix.startsWith('.agentpool/blobs/') && relPosix !== '.agentpool/blobs/.gitkeep') return true;
  return false;
}

function collectFiles(dir, prefix = '', out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (shouldExclude(rel)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectFiles(full, rel, out);
    else if (ent.isFile()) out.push({ rel, full });
  }
  return out;
}

async function gh(endpoint, method = 'GET', body = null) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'agentpool-publisher',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  return { status: res.status, ok: res.ok, data: json };
}

const files = collectFiles(ROOT_DIR);
console.log(`Found ${files.length} clean files to publish (excluded runtime DBs, binaries, .env).`);

if (DRY_RUN) {
  for (const f of files) console.log(`  + ${f.rel}`);
  process.exit(0);
}

if (!TOKEN) {
  console.error('Error: GITHUB_TOKEN environment variable is required (with repo scope).');
  process.exit(1);
}

const me = await gh('/user');
if (!me.ok) {
  console.error('Failed to authenticate with GitHub:', me.status, me.data);
  process.exit(1);
}
if (!OWNER) OWNER = me.data.login;
console.log(`Authenticated as @${me.data.login}, target repository: ${OWNER}/${REPO}`);

let repoRes = await gh(`/repos/${OWNER}/${REPO}`);
if (repoRes.status === 404) {
  const createEndpoint = OWNER === me.data.login ? '/user/repos' : `/orgs/${OWNER}/repos`;
  const created = await gh(createEndpoint, 'POST', {
    name: REPO,
    description: 'Local-first multi-agent collaboration hub with SHA-256 pointer transport, Cloudflare Tunnel, MCP server, HTML console, and .agentpool/ conductor migration.',
    private: VISIBILITY === 'private',
    auto_init: false,
  });
  if (!created.ok) {
    console.error('Failed to create repository:', created.status, created.data);
    process.exit(1);
  }
  console.log(`Created repository ${OWNER}/${REPO}`);
} else if (!repoRes.ok) {
  console.error('Failed to inspect repository:', repoRes.status, repoRes.data);
  process.exit(1);
}

// Check if repo is empty (no commits yet); if empty, seed README via Contents API so Git Data API works cleanly.
const refRes = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
let parentCommitSha = null;
if (refRes.ok) {
  parentCommitSha = refRes.data.object.sha;
} else {
  const readmeFile = files.find((f) => f.rel === 'README.md') || files[0];
  const initRes = await gh(`/repos/${OWNER}/${REPO}/contents/${readmeFile.rel}`, 'PUT', {
    message: 'chore: initialize repository',
    content: fs.readFileSync(readmeFile.full).toString('base64'),
    branch: BRANCH,
  });
  if (!initRes.ok) {
    console.error('Failed to initialize empty branch:', initRes.status, initRes.data);
    process.exit(1);
  }
  parentCommitSha = initRes.data.commit.sha;
}

const treeEntries = [];
for (const f of files) {
  const contentBase64 = fs.readFileSync(f.full).toString('base64');
  const blobRes = await gh(`/repos/${OWNER}/${REPO}/git/blobs`, 'POST', {
    content: contentBase64,
    encoding: 'base64',
  });
  if (!blobRes.ok) {
    console.error(`Failed creating blob for ${f.rel}:`, blobRes.status, blobRes.data);
    process.exit(1);
  }
  treeEntries.push({
    path: f.rel,
    mode: f.rel.endsWith('.sh') ? '100755' : '100644',
    type: 'blob',
    sha: blobRes.data.sha,
  });
}

const treeRes = await gh(`/repos/${OWNER}/${REPO}/git/trees`, 'POST', { tree: treeEntries });
if (!treeRes.ok) {
  console.error('Failed creating git tree:', treeRes.status, treeRes.data);
  process.exit(1);
}

const commitRes = await gh(`/repos/${OWNER}/${REPO}/git/commits`, 'POST', {
  message: COMMIT_MSG,
  tree: treeRes.data.sha,
  parents: parentCommitSha ? [parentCommitSha] : [],
});
if (!commitRes.ok) {
  console.error('Failed creating commit:', commitRes.status, commitRes.data);
  process.exit(1);
}

const updateRef = await gh(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, 'PATCH', {
  sha: commitRes.data.sha,
  force: false,
});
if (!updateRef.ok) {
  console.error('Failed updating branch ref:', updateRef.status, updateRef.data);
  process.exit(1);
}

console.log(`Successfully published ${files.length} files to https://github.com/${OWNER}/${REPO} (commit ${commitRes.data.sha.slice(0, 7)})`);
