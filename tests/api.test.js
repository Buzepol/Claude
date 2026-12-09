import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../local/server.js';
import { request as httpRequest } from 'node:http';
import { tmpHome, client } from './helpers.js';

let srv; let base; let key; let home;

before(async () => {
  home = tmpHome();
  srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: home }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false, testHooks: true });
  base = `http://127.0.0.1:${srv.port}`;
  key = srv.config.apiKey;
});
after(async () => { await srv.close(); });

test('info and time are public', async () => {
  const c = client(base);
  const i = await c.get('/api/info');
  assert.equal(i.status, 200);
  assert.equal(i.json.instance, 'local');
  assert.equal(i.json.needsSetup, true);
  assert.equal(i.json.localhost, true);
  assert.ok(Math.abs((await c.get('/api/time')).json.now - Date.now()) < 2000);
});

test('companion: bad key, no session, unknown, inactive', async () => {
  const c = client(base);
  const [b] = (await c.get(`/api/status?key=${key}`)).json && srv.store.listButtons();
  let r = await c.get(`/api/m/${b.id}?key=wrong`);
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { ok: false, error: 'bad_key' });
  r = await c.get(`/api/m/${b.id}?key=${key}`);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'no_active_session');
  r = await c.get(`/api/session/start?key=${key}&name=${encodeURIComponent('Show 1')}`);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.session.name, 'Show 1');
  r = await c.get(`/api/m/zzzz?key=${key}`);
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'unknown_button');
  const extra = srv.store.createButton({ name: 'Uit', color: 'white', active: 0 });
  r = await c.get(`/api/m/${extra.id}?key=${key}`);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'inactive_button');
});

test('companion: place, status, undo, stop; fast', async () => {
  const c = client(base);
  await c.get(`/api/session/start?key=${key}&name=Snel`);
  const [b] = srv.store.listButtons();
  const times = [];
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    const r = await c.get(`/api/m/${b.id}?key=${key}`);
    times.push(performance.now() - t);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.name, b.name);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[25] < 50, `p50 ${times[25]}ms`);
  let s = (await c.get(`/api/status?key=${key}`)).json;
  assert.equal(s.count, 50);
  assert.equal(s.session.name, 'Snel');
  assert.equal(s.last.name, b.name);
  assert.match(s.last.tod, /^\d{2}:\d{2}:\d{2}$/);
  assert.equal(typeof s.sync.unsynced, 'number');
  const u = (await c.get(`/api/undo?key=${key}`)).json;
  assert.equal(u.ok, true);
  s = (await c.get(`/api/status?key=${key}`)).json;
  assert.equal(s.count, 49);
  await c.get(`/api/session/stop?key=${key}`);
  s = (await c.get(`/api/status?key=${key}`)).json;
  assert.equal(s.session, null);
});

test('api key also accepted as header', async () => {
  const r = await client(base).get('/api/status', { 'x-api-key': key });
  assert.equal(r.status, 200);
});

test('setup, login, admin-only routes', async () => {
  const c = client(base);
  // localhost zonder login = apparaat-niveau
  let r = await c.get('/api/buttons');
  assert.equal(r.status, 200);
  r = await c.post('/api/buttons', { name: 'X', color: 'red' });
  assert.equal(r.status, 403);
  r = await c.post('/api/setup', { password: 'kort' });
  assert.equal(r.status, 400);
  r = await c.post('/api/setup', { password: 'supergeheim1' });
  assert.equal(r.json.ok, true);
  r = await c.post('/api/setup', { password: 'nogmaals123' });
  assert.equal(r.status, 409);
  r = await c.post('/api/buttons', { name: 'Applaus', color: 'purple' });
  assert.equal(r.status, 200);
  assert.match(r.json.button.id, /^[a-z0-9]{4}$/);
  const id = r.json.button.id;
  r = await c.patch(`/api/buttons/${id}`, { name: 'Applaus!' });
  assert.equal(r.json.button.name, 'Applaus!');
  const all = (await c.get('/api/buttons')).json.buttons.map((b) => b.id);
  r = await c.post('/api/buttons/reorder', { ids: [id] });
  assert.equal(r.json.buttons[0].id, id);
  assert.equal(r.json.buttons.length, all.length);
  r = await c.get('/api/settings');
  assert.equal(r.json.settings.apiKey, key);
  const c2 = client(base);
  r = await c2.post('/api/login', { password: 'fout' });
  assert.equal(r.status, 401);
  r = await c2.post('/api/login', { password: 'supergeheim1' });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.auth.kind, 'admin');
});

test('web markers: create, delayed, edit, delete, list, live', async () => {
  const c = client(base);
  const s = (await c.post('/api/sessions', { name: 'Web', fps: 29.97, drop_frame: 1, clip_start_tc: '10:00:00;00', start: true })).json.session;
  assert.equal(s.status, 'active');
  const [b] = srv.store.listButtons();
  let r = await c.post('/api/markers', { buttonId: b.id });
  assert.equal(r.status, 200);
  assert.equal(r.json.marker.source, 'Mac');
  const est = Date.now() - 5000;
  r = await c.post('/api/markers', { buttonId: b.id, delayed: true, clientTs: est - 100, tsEstimate: est });
  assert.equal(r.json.marker.delayed, 1);
  assert.equal(r.json.marker.ts_ms, est);
  const mid = r.json.marker.id;
  r = await c.patch(`/api/markers/${mid}`, { note: 'later', color: 'cyan' });
  assert.equal(r.json.marker.note, 'later');
  r = await c.patch(`/api/markers/${mid}`, { color: 'pink' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'bad_color');
  const live = (await c.get('/api/live')).json;
  assert.equal(live.session.id, s.id);
  assert.equal(live.markers.length, 2);
  assert.equal(live.markers[0].id, mid); // gesorteerd op tijd
  assert.ok(Array.isArray(live.buttons));
  r = await c.del(`/api/markers/${mid}`);
  assert.equal(r.json.ok, true);
  assert.equal((await c.get(`/api/sessions/${s.id}/markers`)).json.markers.length, 1);
  r = await c.patch(`/api/sessions/${s.id}`, { offset_ms: 1200, clip_filename: 'A.mov' });
  assert.equal(r.json.session.offset_ms, 1200);
  r = await c.patch(`/api/sessions/${s.id}`, { fps: 26 });
  assert.equal(r.json.error, 'bad_fps');
  const list = (await c.get('/api/sessions')).json.sessions;
  assert.ok(list.find((x) => x.id === s.id).marker_count === 1);
});

test('LAN device needs PIN (non-localhost simulated)', async () => {
  const c = client(base);
  const h = { 'x-test-remote': '192.168.1.50' };
  let r = await c.get('/api/live', h);
  assert.equal(r.status, 401);
  assert.equal(r.json.error, 'login_required');
  r = await c.post('/api/login', { pin: '000000x', deviceName: 'iPad' }, h);
  assert.equal(r.status, 401);
  r = await c.post('/api/login', { pin: srv.config.pin, deviceName: 'iPad' }, h);
  assert.equal(r.json.ok, true);
  r = await c.get('/api/live', h);
  assert.equal(r.status, 200);
  const info = (await c.get('/api/info', h)).json;
  assert.equal(info.auth.deviceName, 'iPad');
  assert.equal(info.localhost, false);
});

test('login rate limited', async () => {
  const c = client(base);
  const h = { 'x-test-remote': '10.9.9.9' };
  let last;
  for (let i = 0; i < 15; i++) last = await c.post('/api/login', { pin: 'nope' }, h);
  assert.equal(last.status, 429);
  assert.equal(last.json.error, 'rate_limited');
});

test('static frontend is served with security headers, no traversal', async () => {
  const c = client(base);
  const r = await c.get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await c.get('/js/lib/tc.js')).headers.get('content-type').startsWith('text/javascript'), true);
  assert.equal((await c.get('/../package.json')).status, 404);
  assert.equal((await c.get('/%2e%2e/package.json')).status, 404);
  assert.equal((await c.get('/api/nope')).status, 404);
});

test('data survives server restart', async () => {
  const before = srv.store.listSessions().length;
  await srv.close();
  srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: home }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false, testHooks: true });
  base = `http://127.0.0.1:${srv.port}`;
  assert.equal(srv.store.listSessions().length, before);
  assert.equal(srv.config.apiKey, key);
});

test('malformed URI or cookie never crashes the server (review C1)', async () => {
  const c = client(base);
  const r1 = await c.get('/api/m/%E0?key=x');
  assert.equal(r1.status, 400);
  const r2 = await c.get(`/api/status?key=${key}`, { cookie: 'other=50%; bm_sess=%' });
  assert.equal(r2.status, 200);
  assert.equal((await c.get('/api/time')).status, 200);
});

function raw(method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const r = httpRequest({ host: '127.0.0.1', port: srv.port, method, path, headers }, (res) => {
      let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('cross-site requests are rejected (review I5)', async () => {
  const body = JSON.stringify({ name: 'evil', start: true });
  let r = await raw('POST', '/api/sessions', { origin: 'https://evil.example', 'content-type': 'application/json' }, body);
  assert.equal(r.status, 403);
  r = await raw('POST', '/api/sessions', { 'content-type': 'text/plain' }, body);
  assert.equal(r.status, 415);
  r = await raw('GET', '/api/live', { host: 'evil.example:8787' });
  assert.equal(r.status, 403);
  r = await raw('POST', '/api/setup', { host: 'rebind.attacker.test', 'content-type': 'application/json' }, JSON.stringify({ password: 'aaaaaaaaaa' }));
  assert.equal(r.status, 403);
  // legitiem: zelfde origin, localhost en .local-naam
  r = await raw('GET', '/api/time', { host: `localhost:${srv.port}` });
  assert.equal(r.status, 200);
  r = await raw('GET', '/api/time', { host: 'robins-mac.local:8787' });
  assert.equal(r.status, 200);
  r = await raw('POST', '/api/undo', { origin: `http://127.0.0.1:${srv.port}`, 'content-type': 'application/json' }, '{}');
  assert.notEqual(r.status, 403);
});

test('companion rate limit never blocks localhost, but does limit LAN clients', async () => {
  const c = client(base);
  for (let i = 0; i < 150; i++) {
    const r = await c.get(`/api/status?key=${key}`);
    assert.equal(r.status, 200, `localhost call ${i} gaf ${r.status}`);
  }
  let limited = false;
  for (let i = 0; i < 150 && !limited; i++) {
    const r = await c.get(`/api/status?key=${key}`, { 'x-test-remote': '192.168.1.77' });
    if (r.status === 429) limited = true;
  }
  assert.ok(limited, 'LAN-client wordt begrensd');
});
