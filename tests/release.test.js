import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, statSync, chmodSync, cpSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { client, tmpHome } from './helpers.js';

const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const VER = readFileSync('VERSION', 'utf8').trim();
const NODEV = readFileSync('local/runtime.version', 'utf8').trim();

function serve(handler) {
  return new Promise((res) => {
    const s = createServer(handler);
    s.listen(0, '127.0.0.1', () => res({ base: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) }));
  });
}

let dist;
function build() {
  if (dist) return dist;
  dist = tmp('bm-dist-');
  execFileSync('bash', ['scripts/build-release.sh'], { env: { ...process.env, BM_DIST: dist }, stdio: 'pipe' });
  return dist;
}

test('shell scripts parse', () => {
  for (const f of ['local/start.command', 'local/update.command', 'local/install-autostart.command', 'local/uninstall-autostart.command', 'local/lib/bootstrap.sh', 'scripts/build-release.sh']) {
    const r = spawnSync('bash', ['-n', f]);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('release zip and online folder', () => {
  const d = build();
  const zip = join(d, `buzepol-markers-${VER}.zip`);
  assert.ok(existsSync(zip));
  const list = execFileSync('unzip', ['-Z1', zip]).toString().split('\n');
  for (const f of ['BuzepolMarkers/server.js', 'BuzepolMarkers/start.command', 'BuzepolMarkers/update.command', 'BuzepolMarkers/lib/store.js',
    'BuzepolMarkers/lib/schema.sql', 'BuzepolMarkers/app/index.html', 'BuzepolMarkers/app/js/lib/tc.js', 'BuzepolMarkers/README.txt', 'BuzepolMarkers/VERSION', 'BuzepolMarkers/runtime.version', 'BuzepolMarkers/package.json']) {
    assert.ok(list.includes(f), `ontbreekt in zip: ${f}`);
  }
  assert.ok(!list.some((f) => f.includes('runtime/node')), 'zip mag geen Node bevatten');
  const perms = execFileSync('unzip', ['-Z', zip, 'BuzepolMarkers/start.command']).toString();
  assert.match(perms, /^-rwx/);
  const onl = join(d, 'online');
  for (const f of ['api.php', '.htaccess', 'index.html', 'js/app.js', 'lib/store.php', 'lib/.htaccess', 'data/.htaccess', 'download/index.php', 'check.php', 'config.example.php', `download/files/buzepol-markers-${VER}.zip`]) {
    assert.ok(existsSync(join(onl, f)), `ontbreekt online: ${f}`);
  }
  assert.ok(!existsSync(join(onl, 'router-dev.php')));
  const v = JSON.parse(readFileSync(join(onl, 'version.json'), 'utf8'));
  assert.equal(v.version, VER);
  assert.equal(v.node, NODEV);
  assert.equal(v.sha256, sha(readFileSync(zip)));
});

test('server runs from the extracted zip and serves ./app', async () => {
  const d = build();
  const x = tmp('bm-x-');
  execFileSync('unzip', ['-q', join(d, `buzepol-markers-${VER}.zip`), '-d', x]);
  const { startServer } = await import(resolve(x, 'BuzepolMarkers/server.js'));
  const srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: tmpHome() }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false });
  try {
    const c = client(`http://127.0.0.1:${srv.port}`);
    assert.equal((await c.get('/api/info')).json.version, VER);
    assert.match((await c.get('/')).text, /Buzepol Markers/);
  } finally { await srv.close(); }
});

test('updater: backup, replace code, keep runtime; bearer token required', async () => {
  const d = build();
  const zipBuf = readFileSync(join(d, `buzepol-markers-${VER}.zip`));
  const x = tmp('bm-old-');
  execFileSync('unzip', ['-q', join(d, `buzepol-markers-${VER}.zip`), '-d', x]);
  const app = join(x, 'BuzepolMarkers');
  writeFileSync(join(app, 'VERSION'), '0.9.0\n');
  writeFileSync(join(app, 'lib', 'oud-bestand.txt'), 'x');
  mkdirSync(join(app, 'runtime', 'node-vX'), { recursive: true });
  writeFileSync(join(app, 'runtime', 'node-vX', 'keep'), 'runtime');
  const home = tmpHome();
  writeFileSync(join(home, 'config.jsonc'), JSON.stringify({ sync: { token: 'tok-1234567890abcdefghij', url: 'http://unused' } }));
  const srv = await serve((req, res) => {
    if (req.url === '/version.json') {
      res.end(JSON.stringify({ version: VER, file: `buzepol-markers-${VER}.zip`, sha256: sha(zipBuf) }));
    } else if (req.url.startsWith('/download/?f=') && req.headers.authorization === 'Bearer tok-1234567890abcdefghij') {
      res.end(zipBuf);
    } else { res.statusCode = 401; res.end('nee'); }
  });
  try {
    const { runUpdate } = await import('../local/lib/update.js');
    const logs = [];
    const r = await runUpdate({ appDir: app, env: { BUZEPOL_MARKERS_HOME: home, BM_UPDATE_BASE: srv.base }, log: (m) => logs.push(m) });
    assert.equal(r.updated, true);
    assert.equal(readFileSync(join(app, 'VERSION'), 'utf8').trim(), VER);
    assert.ok(!existsSync(join(app, 'lib', 'oud-bestand.txt')));
    assert.equal(readFileSync(join(app, 'runtime', 'node-vX', 'keep'), 'utf8'), 'runtime');
    assert.ok(existsSync(r.backup));
    assert.ok(execFileSync('unzip', ['-Z1', r.backup]).toString().includes('lib/oud-bestand.txt'));
    assert.ok(statSync(join(app, 'start.command')).mode & 0o100);
    const again = await runUpdate({ appDir: app, env: { BUZEPOL_MARKERS_HOME: home, BM_UPDATE_BASE: srv.base }, log: () => {} });
    assert.equal(again.updated, false);
    // fout sha → niets wijzigen
    writeFileSync(join(app, 'VERSION'), '0.9.0\n');
    const bad = await serve((req, res) => {
      if (req.url === '/version.json') res.end(JSON.stringify({ version: VER, file: 'x.zip', sha256: 'deadbeef' }));
      else res.end(zipBuf);
    });
    await assert.rejects(runUpdate({ appDir: app, env: { BUZEPOL_MARKERS_HOME: home, BM_UPDATE_BASE: bad.base }, log: () => {} }), /Controlegetal/);
    assert.equal(readFileSync(join(app, 'VERSION'), 'utf8').trim(), '0.9.0');
    await bad.close();
  } finally { await srv.close(); }
});

// Bootstrap zonder internet: een nep-"nodejs.org" (404) en een nep-mirror met een nep-node.
function fakeRuntimeTarball(dir, platform, arch) {
  const name = `node-v${NODEV}-${platform}-${arch}`;
  mkdirSync(join(dir, name, 'bin'), { recursive: true });
  writeFileSync(join(dir, name, 'bin', 'node'), `#!/bin/sh\necho v${NODEV}\n`);
  chmodSync(join(dir, name, 'bin', 'node'), 0o755);
  execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: dir });
  return { name, file: `${name}.tar.gz`, buf: readFileSync(join(dir, `${name}.tar.gz`)) };
}

// Async: de nep-mirror draait in dit proces, dus de event loop mag niet blokkeren.
function runBootstrap(appDir, env) {
  return new Promise((res) => {
    const p = spawn('bash', ['-c', 'source "$APP_DIR/lib/bootstrap.sh" && ensure_runtime && echo "NODE=$NODE_BIN"'], {
      env: { ...process.env, APP_DIR: appDir, BM_PLATFORM: 'linux', BM_ARCH: 'x86_64', ...env },
    });
    let stdout = ''; let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => res({ status, stdout, stderr }));
  });
}

test('bootstrap: falls back to mirror, verifies SHA-256, installs runtime', async () => {
  const work = tmp('bm-tar-');
  const t = fakeRuntimeTarball(work, 'linux', 'x64');
  let goodSums = `${sha(t.buf)}  ${t.file}\n0000  other.tar.gz\n`;
  const srv = await serve((req, res) => {
    if (req.url === `/mirror/v${NODEV}/SHASUMS256.txt`) return res.end(goodSums);
    if (req.url === `/mirror/v${NODEV}/${t.file}`) return res.end(t.buf);
    res.statusCode = 404; res.end();
  });
  try {
    const app = tmp('bm-app-');
    mkdirSync(join(app, 'lib'));
    cpSync('local/lib/bootstrap.sh', join(app, 'lib', 'bootstrap.sh'));
    cpSync('local/runtime.version', join(app, 'runtime.version'));
    const env = { BM_NODEJS_BASE: `${srv.base}/nodejs`, BM_MIRROR: `${srv.base}/mirror` };
    let r = await runBootstrap(app, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Controlegetal \(SHA-256\) klopt/);
    assert.ok(existsSync(join(app, 'runtime', t.name, 'bin', 'node')));
    // tweede keer: offline, geen download
    r = await runBootstrap(app, { BM_NODEJS_BASE: 'http://127.0.0.1:1', BM_MIRROR: 'http://127.0.0.1:1' });
    assert.equal(r.status, 0);
    assert.doesNotMatch(r.stdout, /Downloaden/);

    // verkeerde checksum → geen installatie, duidelijke melding
    const app2 = tmp('bm-app2-');
    mkdirSync(join(app2, 'lib'));
    cpSync('local/lib/bootstrap.sh', join(app2, 'lib', 'bootstrap.sh'));
    cpSync('local/runtime.version', join(app2, 'runtime.version'));
    goodSums = `${'0'.repeat(64)}  ${t.file}\n`;
    r = await runBootstrap(app2, env);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /Controlegetal klopt NIET/);
    assert.match(r.stderr, /kon niet worden gedownload/);
    assert.ok(!existsSync(join(app2, 'runtime', t.name)));
  } finally { await srv.close(); }
});

test('bootstrap: no internet and no runtime → Dutch explanation', async () => {
  const app = tmp('bm-app3-');
  mkdirSync(join(app, 'lib'));
  cpSync('local/lib/bootstrap.sh', join(app, 'lib', 'bootstrap.sh'));
  cpSync('local/runtime.version', join(app, 'runtime.version'));
  const r = await runBootstrap(app, { BM_NODEJS_BASE: 'http://127.0.0.1:1', BM_MIRROR: 'http://127.0.0.1:1' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /eerste keer starten heeft éénmalig internet nodig/i);
});

// Echte download van nodejs.org (optioneel): BM_TEST_DOWNLOAD=1
test('bootstrap downloads the real pinned Node from nodejs.org', { skip: !process.env.BM_TEST_DOWNLOAD, timeout: 300000 }, () => {
  const app = tmp('bm-real-');
  mkdirSync(join(app, 'lib'));
  cpSync('local/lib/bootstrap.sh', join(app, 'lib', 'bootstrap.sh'));
  cpSync('local/runtime.version', join(app, 'runtime.version'));
  const r = spawnSync('bash', ['-c', 'source "$APP_DIR/lib/bootstrap.sh" && ensure_runtime && "$NODE_BIN" --version'], {
    env: { ...process.env, APP_DIR: app, BM_PLATFORM: 'linux' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`v${NODEV.replace(/\./g, '\\.')}`));
  process.env.BM_REAL_NODE = join(app, 'runtime', `node-v${NODEV}-linux-x64`, 'bin', 'node');
});

test('install-autostart refuses TCC-protected folders like ~/Documents (review I7)', async () => {
  const home = tmp('bm-home-tcc-');
  const app = join(home, 'Documents', 'BuzepolMarkers');
  mkdirSync(join(app, 'lib'), { recursive: true });
  cpSync('local/install-autostart.command', join(app, 'install-autostart.command'));
  cpSync('local/lib/bootstrap.sh', join(app, 'lib', 'bootstrap.sh'));
  cpSync('local/runtime.version', join(app, 'runtime.version'));
  const r = spawnSync('bash', [join(app, 'install-autostart.command'), '--quiet'], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /Programma's|Applications/);
  assert.ok(!existsSync(join(home, 'Library', 'LaunchAgents', 'nl.buzepol.markers.plist')));
});
