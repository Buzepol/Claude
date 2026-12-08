import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../local/lib/store.js';
import { uuid, shortId, randomToken } from '../local/lib/ids.js';

let dir; let store;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bm-store-')); store = openStore(join(dir, 'm.sqlite')); });
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

test('ids', () => {
  assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const s = shortId(new Set());
  assert.match(s, /^[a-z0-9]{4}$/);
  assert.match(randomToken(), /^[A-Za-z0-9_-]{32}$/);
});

test('empty db gets four default buttons in order', () => {
  const b = store.listButtons();
  assert.deepEqual(b.map((x) => [x.name, x.color]), [['Goed', 'green'], ['Fout', 'red'], ['Highlight', 'yellow'], ['Notitie', 'blue']]);
  assert.ok(b.every((x) => /^[a-z0-9]{4}$/.test(x.id)));
});

test('button CRUD, reorder, deactivate, soft delete', () => {
  const b = store.createButton({ name: 'Applaus', color: 'purple', default_note: 'zaal' });
  assert.equal(store.listButtons().at(-1).id, b.id);
  store.reorderButtons([b.id]);
  assert.equal(store.listButtons()[0].id, b.id);
  store.updateButton(b.id, { active: 0 });
  assert.equal(store.listButtons().some((x) => x.id === b.id), false);
  assert.equal(store.listButtons({ includeInactive: true }).some((x) => x.id === b.id), true);
  store.deleteButton(b.id);
  assert.equal(store.listButtons({ includeInactive: true }).some((x) => x.id === b.id), false);
  assert.throws(() => store.createButton({ name: 'x', color: 'pink' }), /bad_color/);
});

test('session start/stop keeps one active session', () => {
  const a = store.startSession({ name: 'A' });
  assert.equal(store.activeSession().id, a.id);
  const b = store.startSession({ name: 'B', fps: 29.97, drop_frame: 1 });
  assert.equal(store.getSession(a.id).status, 'closed');
  assert.equal(store.activeSession().id, b.id);
  assert.equal(store.activeSession().fps, 29.97);
  store.stopSession();
  assert.equal(store.activeSession(), null);
  assert.equal(store.getSession(b.id).status, 'closed');
  assert.throws(() => store.createSession({ name: 'x', fps: 26 }), /bad_fps/);
  assert.throws(() => store.createSession({ name: 'x', fps: 25, drop_frame: 1 }), /bad_drop_frame/);
});

test('placeFromButton errors', () => {
  const [b] = store.listButtons();
  assert.throws(() => store.placeFromButton(b.id, { source: 'companion' }), /no_active_session/);
  store.startSession({ name: 'S' });
  assert.throws(() => store.placeFromButton('zzzz', {}), /unknown_button/);
  store.updateButton(b.id, { active: 0 });
  assert.throws(() => store.placeFromButton(b.id, {}), /inactive_button/);
});

test('two markers in the same ms get distinct ids and stable order (Review Focus 1)', () => {
  const s = store.startSession({ name: 'S' });
  const [b1, b2] = store.listButtons();
  const m1 = store.placeFromButton(b1.id, { source: 'companion', tsMs: 1000 });
  const m2 = store.placeFromButton(b2.id, { source: 'companion', tsMs: 1000 });
  assert.notEqual(m1.id, m2.id);
  assert.deepEqual(store.listMarkers(s.id).map((m) => m.id), [m1.id, m2.id]);
});

test('renaming a button keeps old marker name/color (Review Focus 5)', () => {
  const s = store.startSession({ name: 'S' });
  const [b] = store.listButtons();
  const m1 = store.placeFromButton(b.id, { source: 'web' });
  store.updateButton(b.id, { name: 'Top', color: 'cyan' });
  const m2 = store.placeFromButton(b.id, { source: 'web' });
  const list = store.listMarkers(s.id);
  assert.equal(list.find((m) => m.id === m1.id).name, 'Goed');
  assert.equal(list.find((m) => m.id === m1.id).color, 'green');
  assert.equal(list.find((m) => m.id === m2.id).name, 'Top');
  assert.equal(m2.button_id, b.id);
});

test('default note is copied', () => {
  store.startSession({ name: 'S' });
  const b = store.createButton({ name: 'N', color: 'white', default_note: 'standaard' });
  assert.equal(store.placeFromButton(b.id, {}).note, 'standaard');
});

test('undo soft-deletes last marker', () => {
  const s = store.startSession({ name: 'S' });
  const [b] = store.listButtons();
  const m1 = store.placeFromButton(b.id, {});
  const m2 = store.placeFromButton(b.id, {});
  assert.equal(store.undoLast(s.id).id, m2.id);
  assert.deepEqual(store.listMarkers(s.id).map((m) => m.id), [m1.id]);
  assert.equal(store.listMarkers(s.id, { includeDeleted: true }).length, 2);
  store.undoLast(s.id);
  assert.equal(store.undoLast(s.id), null);
});

test('updated_at is monotonic per record', () => {
  const s = store.createSession({ name: 'S' });
  let prev = s.updated_at;
  for (let i = 0; i < 5; i++) {
    const u = store.updateSession(s.id, { name: 'S' + i });
    assert.ok(u.updated_at > prev);
    prev = u.updated_at;
  }
});

test('dirty tracking and changesSince', () => {
  store.markPushed(store.currentSeq());
  const base = store.currentSeq();
  const s = store.createSession({ name: 'S' });
  const ch = store.changesSince(base);
  assert.equal(ch.sessions.length, 1);
  assert.equal(ch.sessions[0].id, s.id);
  assert.ok(ch.maxSeq > base);
  const dirty = store.dirtyChanges();
  assert.ok(dirty.sessions.some((x) => x.id === s.id));
  assert.ok(store.unsyncedCount() >= 1);
  store.markPushed(dirty.maxSeq);
  assert.equal(store.unsyncedCount(), 0);
});

test('markPushed keeps records edited after the push snapshot dirty', () => {
  const s = store.createSession({ name: 'S' });
  const snap = store.dirtyChanges();
  store.updateSession(s.id, { name: 'later' });
  store.markPushed(snap.maxSeq);
  assert.equal(store.unsyncedCount(), 1);
});

test('applyRemote last-write-wins and tombstones', () => {
  const s = store.createSession({ name: 'local' });
  const newer = { ...store.getSession(s.id), name: 'remote', updated_at: s.updated_at + 10 };
  assert.equal(store.applyRemote('sessions', newer), 'applied');
  assert.equal(store.getSession(s.id).name, 'remote');
  assert.equal(store.dirtyChanges().sessions.length, 0); // remote writes are not dirty
  const older = { ...newer, name: 'old', updated_at: s.updated_at - 10 };
  assert.equal(store.applyRemote('sessions', older), 'skipped');
  assert.equal(store.applyRemote('sessions', newer), 'skipped'); // idempotent
  const tomb = { ...newer, deleted: 1, updated_at: newer.updated_at + 1 };
  assert.equal(store.applyRemote('sessions', tomb), 'applied');
  assert.equal(store.listSessions().some((x) => x.id === s.id), false);
});

test('applyRemote tie-break is deterministic', () => {
  const s = store.createSession({ name: 'a' });
  const other = { ...store.getSession(s.id), name: 'b' };
  assert.equal(store.applyRemote('sessions', other), 'applied');
  assert.equal(store.applyRemote('sessions', { ...other, name: 'a' }), 'skipped');
});

test('applyRemote inserts new marker and button', () => {
  const s = store.createSession({ name: 'S' });
  const r = store.applyRemote('markers', {
    id: uuid(), session_id: s.id, ts_ms: 5, button_id: 'abcd', name: 'x', color: 'red', note: '', source: 'online',
    delayed: 0, client_ts_ms: null, created_at: 5, updated_at: 5, deleted: 0,
  });
  assert.equal(r, 'applied');
  assert.equal(store.listMarkers(s.id).length, 1);
  assert.equal(store.applyRemote('buttons', { id: 'zz99', name: 'R', color: 'cyan', default_note: '', sort_order: 99, active: 1, created_at: 1, updated_at: 1, deleted: 0 }), 'applied');
  assert.ok(store.listButtons().some((b) => b.id === 'zz99'));
  assert.throws(() => store.applyRemote('nope', {}), /bad_kind/);
});

test('data survives reopen', () => {
  const s = store.startSession({ name: 'Persist' });
  store.placeFromButton(store.listButtons()[0].id, {});
  store.close();
  store = openStore(join(dir, 'm.sqlite'));
  assert.equal(store.activeSession().id, s.id);
  assert.equal(store.listMarkers(s.id).length, 1);
});

test('paging never skips records of a truncated kind (review I1)', () => {
  store.markPushed(store.currentSeq());
  const s = store.createSession({ name: 'P' });
  for (let i = 0; i < 5; i++) store.addMarker({ sessionId: s.id, name: 'm' + i, color: 'red' });
  store.createButton({ name: 'later', color: 'blue' });
  const seen = new Set();
  for (let round = 0; round < 10 && store.unsyncedCount(); round++) {
    const d = store.dirtyChanges(3);
    for (const k of ['sessions', 'buttons', 'markers']) for (const r of d[k]) seen.add(r.id);
    store.markPushed(d.maxSeq);
  }
  assert.equal(seen.size, 7);
  // pull-kant: cursor mag niet voorbij afgekapte rijen springen
  let since = 0; const got = new Set();
  for (let round = 0; round < 20; round++) {
    const c = store.changesSince(since, 3);
    for (const k of ['sessions', 'buttons', 'markers']) for (const r of c[k]) got.add(r.id);
    if (c.maxSeq === since) break;
    since = c.maxSeq;
  }
  assert.ok(got.size >= 7 + 4);
});

test('database uses synchronous=FULL so acknowledged markers survive power loss (review M4)', () => {
  assert.equal(store.db.prepare('PRAGMA synchronous').get().synchronous, 2);
});

test('sessions store clip_path', () => {
  const s = store.createSession({ name: 'P', clip_path: '/Volumes/SSD/a.mov' });
  assert.equal(store.getSession(s.id).clip_path, '/Volumes/SSD/a.mov');
  assert.equal(store.updateSession(s.id, { clip_path: '/x/b.mov' }).clip_path, '/x/b.mov');
});

test('old database without clip_path column is migrated', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const f = join(dir, 'old.sqlite');
  const old = new DatabaseSync(f);
  old.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', fps REAL NOT NULL DEFAULT 25,
    drop_frame INTEGER NOT NULL DEFAULT 0, offset_ms INTEGER NOT NULL DEFAULT 0, clip_start_tc TEXT NOT NULL DEFAULT '', clip_filename TEXT NOT NULL DEFAULT '',
    clip_duration_tc TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'closed', origin TEXT NOT NULL DEFAULT 'local', created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 1);
    INSERT INTO sessions(id, name) VALUES('old1', 'Oud');`);
  old.close();
  const s2 = openStore(f);
  assert.equal(s2.getSession('old1').clip_path, '');
  assert.equal(s2.updateSession('old1', { clip_path: '/a.mov' }).clip_path, '/a.mov');
  s2.close();
});
