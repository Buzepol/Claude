import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../local/server.js';
import { client, tmpHome } from './helpers.js';
import { hasPhp, startPhp } from './phpserver.js';

const skip = !hasPhp() && 'php met pdo_sqlite niet beschikbaar';
const TOKEN = 'synctoken-abcdef-123456';
let php; let srv; let key; let local; let admin;

before(async () => {
  if (skip) return;
  php = await startPhp({ sync_token: TOKEN });
  srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: tmpHome() }, port: 0, bind: '127.0.0.1', quiet: true, backups: false, testHooks: true });
  key = srv.config.apiKey;
  local = client(`http://127.0.0.1:${srv.port}`);
  admin = client(php.base);
  await admin.post('/api/login', { password: 'onlinegeheim' });
  Object.assign(srv.config.sync, { enabled: true, url: 'http://127.0.0.1:1', token: TOKEN, intervalSec: 3600 });
});
after(async () => { await srv?.close(); await php?.stop(); });

const onlineMarkers = async (sid) => (await admin.get(`/api/sessions/${sid}/markers`)).json.markers || [];

test('offline: markers keep working, status offline, unsynced counted', { skip }, async () => {
  const s = (await local.get(`/api/session/start?key=${key}&name=Offline%20show`)).json.session;
  const [b] = srv.store.listButtons();
  for (let i = 0; i < 3; i++) assert.equal((await local.get(`/api/m/${b.id}?key=${key}`)).json.ok, true);
  const res = await srv.ctx.sync.syncNow();
  assert.equal(res.ok, false);
  const st = (await local.get(`/api/status?key=${key}`)).json;
  assert.equal(st.sync.online, false);
  assert.ok(st.sync.unsynced >= 4);
  assert.equal(st.count, 3);
  srv.sessionId = s.id;
});

test('online: push sessions, buttons, markers; idempotent', { skip }, async () => {
  srv.config.sync.url = php.base;
  const res = await srv.ctx.sync.syncNow();
  assert.equal(res.ok, true, JSON.stringify(res));
  const st = srv.ctx.sync.status();
  assert.equal(st.online, true);
  assert.equal(st.unsynced, 0);
  assert.ok(st.lastSyncAt > 0);
  assert.equal((await onlineMarkers(srv.sessionId)).length, 3);
  const btns = (await admin.get('/api/buttons')).json.buttons;
  assert.deepEqual(btns.map((x) => x.id).sort(), srv.store.listButtons({ includeInactive: true }).map((x) => x.id).sort());
  assert.equal((await srv.ctx.sync.syncNow()).ok, true);
  assert.equal((await onlineMarkers(srv.sessionId)).length, 3);
});

test('half-failed push is idempotent (Review Focus 4)', { skip }, async () => {
  const [b] = srv.store.listButtons();
  await local.get(`/api/m/${b.id}?key=${key}`);
  const dirty = srv.store.dirtyChanges();
  const { maxSeq, ...changes } = dirty;
  // online heeft de push verwerkt, maar het antwoord is "verloren"
  const r = await fetch(`${php.base}/api/sync`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ since: 0, changes }) });
  assert.equal((await r.json()).ok, true);
  assert.ok(srv.store.unsyncedCount() > 0);
  assert.equal((await srv.ctx.sync.syncNow()).ok, true);
  assert.equal(srv.store.unsyncedCount(), 0);
  assert.equal((await onlineMarkers(srv.sessionId)).length, 4);
});

test('pull: online button rename and online marker arrive locally', { skip }, async () => {
  const [b] = srv.store.listButtons();
  await admin.patch(`/api/buttons/${b.id}`, { name: 'Online naam' });
  const dev = client(php.base);
  await dev.post('/api/login', { pin: '4321', deviceName: 'Telefoon online' });
  const m = (await dev.post('/api/markers', { buttonId: b.id, sessionId: srv.sessionId })).json.marker;
  assert.equal((await srv.ctx.sync.syncNow()).ok, true);
  assert.equal(srv.store.getButton(b.id).name, 'Online naam');
  assert.ok(srv.store.listMarkers(srv.sessionId).some((x) => x.id === m.id && x.source === 'Telefoon online'));
  assert.equal(srv.store.unsyncedCount(), 0);
});

test('LWW: newer local edit beats older online edit', { skip }, async () => {
  const [b] = srv.store.listButtons();
  await admin.patch(`/api/buttons/${b.id}`, { color: 'cyan' });
  await new Promise((r) => setTimeout(r, 5));
  srv.store.updateButton(b.id, { color: 'purple' });
  assert.equal((await srv.ctx.sync.syncNow()).ok, true);
  assert.equal(srv.store.getButton(b.id).color, 'purple');
  assert.equal((await admin.get('/api/buttons')).json.buttons.find((x) => x.id === b.id).color, 'purple');
});

test('tombstones propagate both ways', { skip }, async () => {
  const ms = srv.store.listMarkers(srv.sessionId);
  srv.store.deleteMarker(ms[0].id);
  await srv.ctx.sync.syncNow();
  assert.equal((await onlineMarkers(srv.sessionId)).some((x) => x.id === ms[0].id), false);
  await admin.del(`/api/markers/${ms[1].id}`);
  await srv.ctx.sync.syncNow();
  assert.equal(srv.store.listMarkers(srv.sessionId).some((x) => x.id === ms[1].id), false);
});

test('closing the session online does not stop local marker placement', { skip }, async () => {
  const sid = srv.sessionId;
  // online activeren en stoppen → status 'closed' komt lokaal binnen
  await admin.post(`/api/sessions/${sid}/activate`);
  await admin.post('/api/sessions/stop');
  await srv.ctx.sync.syncNow();
  const [b] = srv.store.listButtons();
  const r = await local.get(`/api/m/${b.id}?key=${key}`);
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.equal((await local.get(`/api/status?key=${key}`)).json.session.id, sid);
});

test('sync/now endpoint and status in /api/live', { skip }, async () => {
  const r = await local.post('/api/sync/now');
  assert.equal(r.json.ok, true);
  assert.equal(r.json.sync.online, true);
  const live = (await local.get('/api/live')).json;
  assert.equal(live.sync.enabled, true);
  assert.equal(live.sync.unsynced, 0);
});

test('wrong token → error, not online', { skip }, async () => {
  srv.config.sync.token = 'verkeerd-token-xxxxxxxxxx';
  const res = await srv.ctx.sync.syncNow();
  assert.equal(res.ok, false);
  assert.match(res.error, /bad_token|401/);
  srv.config.sync.token = TOKEN;
});
