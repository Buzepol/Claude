// Start de online PHP-instance met `php -S` voor tests.
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { tmpHome } from './helpers.js';

export function hasPhp() {
  try {
    const m = execFileSync('php', ['-m']).toString();
    return /pdo_sqlite/i.test(m);
  } catch { return false; }
}

function freePort() {
  return new Promise((res) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

export async function startPhp(overrides = {}) {
  const home = tmpHome();
  const dataDir = join(home, 'data');
  mkdirSync(dataDir);
  const hash = execFileSync('php', ['-r', 'echo password_hash("onlinegeheim", PASSWORD_DEFAULT);']).toString();
  const cfg = {
    admin_password_hash: hash, api_key: 'onlinekey123456', pin: '4321', sync_token: 'synctoken-abcdef-123456',
    timezone: 'Europe/Amsterdam', data_dir: dataDir, ...overrides,
  };
  const cfgFile = join(home, 'config.php');
  writeFileSync(cfgFile, `<?php\nreturn ${phpExport(cfg)};\n`);
  const port = await freePort();
  const root = resolve('online');
  const proc = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', root, join(root, 'router-dev.php')], {
    env: { ...process.env, BM_CONFIG: cfgFile, BM_TEST_HOOKS: '1' }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let errLog = '';
  proc.stderr.on('data', (d) => { errLog += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(base + '/api/time'); if (r.ok) break; } catch { /* nog niet klaar */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    base, cfg, home, get log() { return errLog; },
    stop: () => new Promise((r) => { proc.once('exit', r); proc.kill(); }),
  };
}

function phpExport(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return '[' + Object.entries(v).map(([k, x]) => `'${k}' => ${phpExport(x)}`).join(', ') + ']';
}
