import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paths } from '../local/lib/paths.js';
import { loadConfig, saveConfig, parseJsonc } from '../local/lib/config.js';
import { hashPassword, verifyPassword, createAuth, safeEqual } from '../local/lib/auth.js';
import { RateLimiter } from '../local/lib/ratelimit.js';
import { openStore } from '../local/lib/store.js';

const home = () => mkdtempSync(join(tmpdir(), 'bm-home-'));

test('paths honour BUZEPOL_MARKERS_HOME', () => {
  const h = home();
  const p = paths({ BUZEPOL_MARKERS_HOME: h });
  assert.equal(p.home, h);
  assert.equal(p.db, join(h, 'markers.sqlite'));
  assert.equal(p.config, join(h, 'config.jsonc'));
  assert.equal(p.backups, join(h, 'backups'));
  assert.equal(p.logs, join(h, 'logs'));
  assert.match(paths({ HOME: '/Users/x' }).home, /^\/Users\/x\/Library\/Application Support\/BuzepolMarkers$/);
});

test('parseJsonc strips comments but not inside strings', () => {
  assert.deepEqual(parseJsonc('{\n // c\n "a": "http://x", /* b */ "b": 1,\n}'), { a: 'http://x', b: 1 });
});

test('loadConfig generates secrets once and persists', () => {
  const p = paths({ BUZEPOL_MARKERS_HOME: home() });
  const c = loadConfig(p);
  assert.equal(c.port, 8787);
  assert.equal(c.bind, '0.0.0.0');
  assert.match(c.apiKey, /^[A-Za-z0-9_-]{20,}$/);
  assert.match(c.pin, /^\d{6}$/);
  assert.equal(c.localhostSkipsPin, true);
  assert.equal(c.adminPasswordHash, null);
  assert.equal(c.sync.intervalSec, 10);
  assert.equal(c.backupKeep, 14);
  assert.ok(existsSync(p.config));
  assert.match(readFileSync(p.config, 'utf8'), /^\/\/ /m); // commented file
  assert.equal(loadConfig(p).apiKey, c.apiKey);
});

test('saveConfig is atomic and keeps user values', () => {
  const p = paths({ BUZEPOL_MARKERS_HOME: home() });
  const c = loadConfig(p);
  c.port = 9000;
  saveConfig(p, c);
  assert.equal(loadConfig(p).port, 9000);
  assert.equal(existsSync(p.config + '.tmp'), false);
});

test('loadConfig survives a user-edited file with comments', () => {
  const p = paths({ BUZEPOL_MARKERS_HOME: home() });
  loadConfig(p);
  writeFileSync(p.config, readFileSync(p.config, 'utf8').replace('"port": 8787,', '"port": 8788, // eigen poort'));
  assert.equal(loadConfig(p).port, 8788);
});

test('password hash/verify', () => {
  const h = hashPassword('geheim');
  assert.match(h, /^scrypt\$/);
  assert.equal(verifyPassword('geheim', h), true);
  assert.equal(verifyPassword('fout', h), false);
  assert.equal(verifyPassword('x', null), false);
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', ''), false);
});

test('auth sessions persist across instances', () => {
  const h = home();
  const store = openStore(join(h, 'a.sqlite'));
  const a = createAuth(store);
  const tok = a.createSession('device', 'iPhone Robin');
  assert.deepEqual(a.getSession(tok), { kind: 'device', deviceName: 'iPhone Robin' });
  assert.deepEqual(createAuth(store).getSession(tok), { kind: 'device', deviceName: 'iPhone Robin' });
  a.destroySession(tok);
  assert.equal(a.getSession(tok), null);
  assert.equal(a.getSession('nope'), null);
  store.close();
});

test('RateLimiter blocks after capacity and refills', () => {
  let now = 0;
  const rl = new RateLimiter({ capacity: 3, refillPerSec: 1, now: () => now });
  assert.equal(rl.take('ip'), true);
  assert.equal(rl.take('ip'), true);
  assert.equal(rl.take('ip'), true);
  assert.equal(rl.take('ip'), false);
  assert.equal(rl.take('other'), true);
  now = 1500;
  assert.equal(rl.take('ip'), true);
  assert.equal(rl.take('ip'), false);
});
