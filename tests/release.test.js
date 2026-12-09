import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, statSync, chmodSync, cpSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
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

const APPNAME = 'Buzepol Markers.app';
const RES = `${APPNAME}/Contents/Resources/app`;

test('shell scripts parse', () => {
  for (const f of ['local/start.command', 'local/macos/launcher.sh', 'local/lib/bootstrap.sh', 'scripts/build-release.sh']) {
    const r = spawnSync('bash', ['-n', f]);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('release zip contains only the .app and README, online folder complete', () => {
  const d = build();
  const zip = join(d, `buzepol-markers-${VER}.zip`);
  assert.ok(existsSync(zip));
  const list = execFileSync('unzip', ['-Z1', zip]).toString().split('\n').filter(Boolean);
  for (const f of [`${APPNAME}/Contents/Info.plist`, `${APPNAME}/Contents/MacOS/BuzepolMarkers`, `${APPNAME}/Contents/Resources/AppIcon.icns`,
    `${RES}/server.js`, `${RES}/lib/store.js`, `${RES}/lib/bootstrap.sh`, `${RES}/lib/print-port.js`, `${RES}/app/index.html`, `${RES}/app/js/lib/tc.js`,
    `${RES}/VERSION`, `${RES}/runtime.version`, `${RES}/package.json`, 'README.txt']) {
    assert.ok(list.includes(f), `ontbreekt in zip: ${f}`);
  }
  assert.ok(list.every((f) => f === 'README.txt' || f.startsWith(`${APPNAME}/`)), 'alleen de .app en README in de zip');
  assert.ok(!list.some((f) => /runtime\/node|\.command$/.test(f)), 'geen Node-runtime en geen .command-scripts');
  assert.match(execFileSync('unzip', ['-Z', zip, `${APPNAME}/Contents/MacOS/BuzepolMarkers`]).toString(), /^-rwx/);
  const x = tmp('bm-plist-');
  execFileSync('unzip', ['-q', zip, '-d', x]);
  const plist = JSON.parse(execFileSync('python3', ['-I', '-c',
    'import plistlib,json,sys;print(json.dumps(plistlib.load(open(sys.argv[1],"rb"))))', join(x, APPNAME, 'Contents', 'Info.plist')]).toString());
  assert.equal(plist.CFBundleExecutable, 'BuzepolMarkers');
  assert.equal(plist.CFBundleIdentifier, 'nl.buzepol.markers');
  assert.equal(plist.CFBundleShortVersionString, VER);
  assert.equal(plist.CFBundleIconFile, 'AppIcon');
  assert.equal(plist.CFBundlePackageType, 'APPL');
  assert.equal(readFileSync(join(x, APPNAME, 'Contents', 'Resources', 'AppIcon.icns')).subarray(0, 4).toString(), 'icns');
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

test('server runs from inside the .app and serves the frontend', async () => {
  const d = build();
  const x = tmp('bm-x-');
  execFileSync('unzip', ['-q', join(d, `buzepol-markers-${VER}.zip`), '-d', x]);
  const { startServer } = await import(resolve(x, RES, 'server.js'));
  const srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: tmpHome() }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false });
  try {
    const c = client(`http://127.0.0.1:${srv.port}`);
    assert.equal((await c.get('/api/info')).json.version, VER);
    assert.match((await c.get('/')).text, /Buzepol Markers/);
  } finally { await srv.close(); }
});

function freePort() {
  return new Promise((res) => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

function run(cmd, args, env) {
  return new Promise((res) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { out += b; });
    p.on('close', (status) => res({ status, out }));
  });
}

test('app launcher: downloads runtime outside the bundle, starts the server in the background, is idempotent', { timeout: 60000 }, async () => {
  const d = build();
  const x = tmp('bm-launch-');
  execFileSync('unzip', ['-q', join(d, `buzepol-markers-${VER}.zip`), '-d', x]);
  const launcher = join(x, APPNAME, 'Contents', 'MacOS', 'BuzepolMarkers');
  // nep-runtime die naar de systeem-Node doorverwijst, maar zich als de vastgezette versie meldt
  const work = tmp('bm-rt-');
  const name = `node-v${NODEV}-linux-x64`;
  mkdirSync(join(work, name, 'bin'), { recursive: true });
  writeFileSync(join(work, name, 'bin', 'node'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo v${NODEV}; exit 0; fi\nexec "${process.execPath}" "$@"\n`);
  chmodSync(join(work, name, 'bin', 'node'), 0o755);
  execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: work });
  const tgz = readFileSync(join(work, `${name}.tar.gz`));
  const mirror = await serve((req, res) => {
    if (req.url === `/m/v${NODEV}/SHASUMS256.txt`) return res.end(`${sha(tgz)}  ${name}.tar.gz\n`);
    if (req.url === `/m/v${NODEV}/${name}.tar.gz`) return res.end(tgz);
    res.statusCode = 404; res.end();
  });
  const home = tmpHome();
  const data = join(home, 'data');
  mkdirSync(data, { recursive: true });
  const port = await freePort();
  writeFileSync(join(data, 'config.jsonc'), JSON.stringify({ port, bind: '127.0.0.1' }));
  const env = { HOME: home, BUZEPOL_MARKERS_HOME: data, BM_PLATFORM: 'linux', BM_ARCH: 'x86_64', BM_NODEJS_BASE: `${mirror.base}/nope`, BM_MIRROR: `${mirror.base}/m`, BM_NO_BROWSER: '1' };
  try {
    const r1 = await run('bash', [launcher], env);
    assert.equal(r1.status, 0, r1.out);
    assert.ok(existsSync(join(data, 'runtime', name, 'bin', 'node')), 'runtime in Application Support');
    assert.ok(!existsSync(join(x, APPNAME, 'Contents', 'Resources', 'app', 'runtime')), 'app-bundle blijft ongewijzigd');
    const t = await fetch(`http://127.0.0.1:${port}/api/time`);
    assert.equal(t.status, 200);
    const pid = Number(readFileSync(join(data, 'server.pid'), 'utf8'));
    assert.ok(pid > 0);
    const r2 = await run('bash', [launcher], env);
    assert.equal(r2.status, 0, r2.out);
    assert.match(r2.out, /draait al/);
    assert.equal(Number(readFileSync(join(data, 'server.pid'), 'utf8')), pid);
    process.kill(pid);
  } finally { await mirror.close(); }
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
    // RUNTIME_ROOT: runtime buiten de app-map (gebruikt door de .app)
    const rt = tmp('bm-rtroot-');
    r = await runBootstrap(app, { ...env, RUNTIME_ROOT: rt });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(existsSync(join(rt, t.name, 'bin', 'node')));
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

