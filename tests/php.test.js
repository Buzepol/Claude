import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { client } from './helpers.js';
import { hasPhp, startPhp } from './phpserver.js';

const skip = !hasPhp() && 'php met pdo_sqlite niet beschikbaar';
let php;
before(async () => { if (!skip) php = await startPhp(); });
after(async () => { if (php) await php.stop(); });

const K = 'onlinekey123456';

test('schema.sql identical in local and online', () => {
  assert.equal(readFileSync('online/lib/schema.sql', 'utf8'), readFileSync('local/lib/schema.sql', 'utf8'));
});

test('info, time, companion flow', { skip }, async () => {
  const c = client(php.base);
  const info = (await c.get('/api/info')).json;
  assert.equal(info.instance, 'online');
  assert.equal(info.needsSetup, false);
  assert.equal(info.auth, null);
  assert.ok(Math.abs((await c.get('/api/time')).json.now - Date.now()) < 3000);
  let r = await c.get('/api/status?key=nope');
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { ok: false, error: 'bad_key' });
  r = await c.get(`/api/m/abcd?key=${K}`);
  assert.equal(r.json.error, 'unknown_button'); // knop wordt vóór sessie gecontroleerd (zoals lokaal)
  r = await c.get(`/api/session/start?key=${K}&name=Online%20show`);
  assert.equal(r.json.session.name, 'Online show');
  r = await c.get(`/api/m/zzzz?key=${K}`);
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'unknown_button');
  // online heeft geen standaardknoppen; maak er een via admin
  const a = client(php.base);
  assert.equal((await a.post('/api/login', { password: 'onlinegeheim' })).json.auth.kind, 'admin');
  const b = (await a.post('/api/buttons', { name: 'Goed', color: 'green' })).json.button;
  assert.match(b.id, /^[a-z0-9]{4}$/);
  r = await c.get(`/api/m/${b.id}?key=${K}`);
  assert.equal(r.json.ok, true);
  assert.match(r.json.tod, /^\d{2}:\d{2}:\d{2}$/);
  await c.get(`/api/m/${b.id}?key=${K}`);
  let s = (await c.get('/api/status', { 'x-api-key': K })).json;
  assert.equal(s.count, 2);
  assert.equal(s.last.name, 'Goed');
  assert.equal((await c.get(`/api/undo?key=${K}`)).json.ok, true);
  s = (await c.get(`/api/status?key=${K}`)).json;
  assert.equal(s.count, 1);
  await a.patch(`/api/buttons/${b.id}`, { active: 0 });
  assert.equal((await c.get(`/api/m/${b.id}?key=${K}`)).json.error, 'inactive_button');
  await a.patch(`/api/buttons/${b.id}`, { active: 1 });
  await c.get(`/api/session/stop?key=${K}`);
  assert.equal((await c.get(`/api/status?key=${K}`)).json.session, null);
});

test('login, device, web markers, sessions', { skip }, async () => {
  const c = client(php.base);
  assert.equal((await c.get('/api/live')).status, 401);
  assert.equal((await c.post('/api/login', { pin: '0000' })).status, 401);
  assert.equal((await c.post('/api/login', { pin: '4321', deviceName: 'Laptop' })).json.auth.deviceName, 'Laptop');
  assert.equal((await c.post('/api/buttons', { name: 'x', color: 'red' })).status, 403);
  const s = (await c.post('/api/sessions', { name: 'Web', fps: 25, clip_start_tc: '10:00:00:00', start: true })).json.session;
  assert.equal(s.status, 'active');
  assert.equal(s.origin, 'online');
  assert.equal(s.fps, 25);
  const btn = (await c.get('/api/buttons')).json.buttons[0];
  let r = await c.post('/api/markers', { buttonId: btn.id });
  assert.equal(r.json.marker.source, 'Laptop');
  r = await c.post('/api/markers', { name: 'Vrij', color: 'orange', note: 'n' });
  const mid = r.json.marker.id;
  r = await c.patch(`/api/markers/${mid}`, { note: 'gewijzigd' });
  assert.equal(r.json.marker.note, 'gewijzigd');
  assert.equal((await c.patch(`/api/markers/${mid}`, { color: 'pink' })).json.error, 'bad_color');
  const live = (await c.get('/api/live')).json;
  assert.equal(live.session.id, s.id);
  assert.equal(live.markers.length, 2);
  assert.equal((await c.del(`/api/markers/${mid}`)).json.ok, true);
  assert.equal((await c.get(`/api/sessions/${s.id}/markers`)).json.markers.length, 1);
  assert.equal((await c.patch(`/api/sessions/${s.id}`, { fps: 26 })).json.error, 'bad_fps');
  assert.equal((await c.patch(`/api/sessions/${s.id}`, { offset_ms: -500 })).json.session.offset_ms, -500);
  assert.equal((await c.patch(`/api/sessions/${s.id}`, { clip_path: '/Volumes/SSD/a b.mov' })).json.session.clip_path, '/Volumes/SSD/a b.mov');
  const list = (await c.get('/api/sessions')).json;
  assert.equal(list.sessions.find((x) => x.id === s.id).marker_count, 1);
  assert.equal(list.active.id, s.id);
  assert.equal((await c.post('/api/sessions/stop')).json.ok, true);
});

test('sync endpoint: auth, LWW, idempotent, returns changes', { skip }, async () => {
  const c = client(php.base);
  const auth = { authorization: 'Bearer synctoken-abcdef-123456' };
  assert.equal((await c.post('/api/sync', { since: 0, changes: {} })).status, 401);
  assert.equal((await c.get('/api/sync/ping', auth)).json.instance, 'online');
  const now = Date.now();
  const sess = { id: '11111111-1111-4111-8111-111111111111', name: 'Lokaal', date: '2026-12-01', fps: 29.97, drop_frame: 1, offset_ms: 0, clip_start_tc: '', clip_filename: '', clip_duration_tc: '', status: 'closed', origin: 'local', created_at: now, updated_at: now, deleted: 0 };
  const mk = { id: '22222222-2222-4222-8222-222222222222', session_id: sess.id, ts_ms: now, button_id: 'b7k2', name: 'G', color: 'green', note: '', source: 'companion', delayed: 0, client_ts_ms: null, created_at: now, updated_at: now, deleted: 0 };
  let r = await c.post('/api/sync', { since: 0, changes: { sessions: [sess], markers: [mk] } }, auth);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.applied, 2);
  assert.ok(r.json.cursor > 0);
  assert.equal(r.json.changes.sessions.some((x) => x.id === sess.id), false); // eigen push niet terugsturen
  const cursor = r.json.cursor;
  r = await c.post('/api/sync', { since: cursor, changes: { sessions: [sess], markers: [mk] } }, auth);
  assert.equal(r.json.applied, 0);
  assert.equal(r.json.skipped, 2);
  assert.equal(r.json.changes.markers.length, 0);
  r = await c.post('/api/sync', { since: cursor, changes: { sessions: [{ ...sess, name: 'Ouder', updated_at: now - 5 }] } }, auth);
  assert.equal(r.json.skipped, 1);
  // tie-break: gelijke updated_at, 'Z' > 'L' wint
  r = await c.post('/api/sync', { since: cursor, changes: { sessions: [{ ...sess, name: 'Zlater' }] } }, auth);
  assert.equal(r.json.applied, 1);
  r = await c.post('/api/sync', { since: cursor, changes: { markers: [{ ...mk, deleted: 1, updated_at: now + 1 }] } }, auth);
  assert.equal(r.json.applied, 1);
  const a = client(php.base);
  await a.post('/api/login', { password: 'onlinegeheim' });
  assert.equal((await a.get(`/api/sessions/${sess.id}/markers`)).json.markers.length, 0);
  const got = (await a.get(`/api/sessions/${sess.id}`)).json.session;
  assert.equal(got.name, 'Zlater');
  assert.equal(got.fps, 29.97);
  // een andere client krijgt de wijzigingen wel
  r = await c.post('/api/sync', { since: 0, changes: {} }, auth);
  assert.ok(r.json.changes.sessions.some((x) => x.id === sess.id && x.name === 'Zlater'));
  assert.ok(r.json.changes.markers.some((x) => x.id === mk.id && x.deleted === 1));
  assert.equal((await c.post('/api/sync', { since: 0, changes: { sessions: [{ ...sess, fps: 26, updated_at: now + 10 }] } }, auth)).json.error, 'bad_fps');
});

test('protected paths are not served', { skip }, async () => {
  const c = client(php.base);
  for (const p of ['/lib/db.php', '/lib/schema.sql', '/data/x', '/config.php', '/router-dev.php']) {
    const r = await c.get(p);
    assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
  }
});

test('htaccess files deny data and lib', () => {
  assert.match(readFileSync('online/data/.htaccess', 'utf8'), /Require all denied/);
  assert.match(readFileSync('online/lib/.htaccess', 'utf8'), /Require all denied/);
  const root = readFileSync('online/.htaccess', 'utf8');
  assert.match(root, /RewriteRule \^api\/ api\.php \[QSA,L\]/);
  assert.match(root, /config\\\.php/);
  assert.match(root, /^DirectoryIndex index\.html index\.php$/m); // download/ heeft alleen index.php (review I4)
});

test('canon() identical in JS and PHP', { skip }, async () => {
  const { canon } = await import('../local/lib/model.js');
  const { execFileSync } = await import('node:child_process');
  const recs = [
    ['sessions', { id: 'a', name: 'Ünï "x"', date: '2026-12-01', fps: 29.97, drop_frame: 1, offset_ms: -40, clip_start_tc: '10:00:00;00', clip_filename: 'a.mov', clip_duration_tc: '', status: 'active', origin: 'local', created_at: 1, updated_at: 2, deleted: 0 }],
    ['sessions', { id: 'b', name: 'n', date: '', fps: 25, drop_frame: 0, offset_ms: 0, clip_start_tc: '', clip_filename: '', clip_duration_tc: '', status: 'closed', origin: 'online', created_at: 1, updated_at: 2, deleted: 0 }],
    ['markers', { id: 'm', session_id: 'a', ts_ms: 1764583200123, button_id: 'b7k2', name: 'x', color: 'red', note: '', source: 'web', delayed: 1, client_ts_ms: null, created_at: 1, updated_at: 2, deleted: 0 }],
  ];
  for (const [kind, rec] of recs) {
    const php = execFileSync('php', ['-r', `require 'online/lib/store.php'; echo Store::canon($argv[1], Store::normalize($argv[1], json_decode($argv[2], true)));`, kind, JSON.stringify(rec)]).toString();
    assert.equal(php, canon(kind, rec));
  }
});

test('download page requires login; bearer sync token is accepted', { skip }, async () => {
  const c = client(php.base);
  let r = await c.get('/download/');
  assert.equal(r.status, 200);
  assert.match(r.text, /name="password"/);
  r = await c.get('/download/?f=nope.zip');
  assert.match(r.text, /name="password"/);
  r = await c.get('/download/?f=nope.zip', { authorization: 'Bearer synctoken-abcdef-123456' });
  assert.equal(r.status, 404);
  r = await c.get('/download/?f=../config.php', { authorization: 'Bearer synctoken-abcdef-123456' });
  assert.equal(r.status, 404);
  r = await c.get('/check.php');
  assert.match(r.text, /pdo_sqlite/);
});

test('PHP changesSince caps cursor at truncated kind (review I1)', { skip }, () => {
  const out = execSync(`php -r '
    require "online/lib/store.php";
    $f = tempnam(sys_get_temp_dir(), "bm"); $s = new Store($f);
    $sess = $s->createSession(["name" => "P"]);
    for ($i = 0; $i < 5; $i++) { $s->addMarker(["sessionId" => $sess["id"], "name" => "m$i", "color" => "red"]); }
    $s->createButton(["name" => "later", "color" => "blue"]);
    $since = 0; $ids = [];
    for ($r = 0; $r < 20; $r++) { $c = $s->changesSince($since, 3);
      foreach (["sessions","buttons","markers"] as $k) foreach ($c[$k] as $x) $ids[$x["id"]] = 1;
      if ($c["maxSeq"] === $since) break; $since = $c["maxSeq"]; }
    echo count($ids);'`).toString();
  assert.equal(Number(out), 7);
});

test('PHP seq numbers stay unique under concurrent writers (review I2)', { skip, timeout: 60000 }, async () => {
  const { spawn } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const db = join(mkdtempSync(join(tmpdir(), 'bm-conc-')), 'c.sqlite');
  execSync(`php -r 'require "online/lib/store.php"; $s = new Store($argv[1]); $s->createSession(["name"=>"x"]);' ${db}`);
  const worker = () => new Promise((res) => {
    const p = spawn('php', ['-r', 'require "online/lib/store.php"; $s = new Store($argv[1]); $id = $s->listSessions()[0]["id"]; for ($i=0;$i<150;$i++) { $s->addMarker(["sessionId"=>$id,"name"=>"m","color"=>"red"]); }', db]);
    p.on('close', res);
  });
  await Promise.all([worker(), worker(), worker()]);
  const out = execSync(`php -r '$d = new PDO("sqlite:".$argv[1]); echo $d->query("SELECT COUNT(*) - COUNT(DISTINCT seq) FROM markers")->fetchColumn(), " ", $d->query("SELECT COUNT(*) FROM markers")->fetchColumn();' ${db}`).toString();
  const [dups, total] = out.split(' ').map(Number);
  assert.equal(total, 450);
  assert.equal(dups, 0);
});
