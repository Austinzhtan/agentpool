import path from 'node:path';
import { BUNDLE_DIR } from './config.mjs';
import { exportBundle, importBundle, inspectBundle } from './migrationService.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || 'inspect';

function getFlag(name, fallback = null) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const dir = path.resolve(getFlag('--dir', BUNDLE_DIR));

try {
  if (cmd === 'export') {
    const res = exportBundle({
      bundleDir: dir,
      nextConductor: getFlag('--next-conductor', null),
      handoffNotes: getFlag('--notes', null),
    });
    console.log(JSON.stringify({ ok: true, action: 'export', bundleDir: res.bundleDir, counts: res.counts, files: res.files }, null, 2));
  } else if (cmd === 'import') {
    const res = importBundle({
      bundleDir: dir,
      newConductorId: getFlag('--conductor', null),
      newConductorName: getFlag('--conductor-name', null),
    });
    console.log(JSON.stringify({ ok: true, action: 'import', ...res }, null, 2));
  } else if (cmd === 'inspect' || cmd === 'verify') {
    const res = inspectBundle({ bundleDir: dir });
    console.log(JSON.stringify({
      ok: res.exists && res.valid,
      action: cmd,
      bundleDir: res.bundleDir,
      exists: res.exists,
      valid: res.valid,
      errors: res.errors,
      warnings: res.warnings,
      summary: res.summary,
    }, null, 2));
    if (cmd === 'verify' && (!res.exists || !res.valid)) process.exit(1);
  } else {
    console.error('Usage: node src/migrate.mjs <export|import|inspect|verify> [--dir ./.agentpool] [--conductor <agentId>] [--notes "..."]');
    process.exit(1);
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
}
