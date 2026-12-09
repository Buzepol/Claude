import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../local/server.js';
import { tmpHome, client } from './helpers.js';

test('POST /api/shutdown: admin on localhost only, then the server stops', async () => {
  let stopped = false;
  const srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: tmpHome() }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false, testHooks: true, onShutdown: () => { stopped = true; } });
  const c = client(`http://127.0.0.1:${srv.port}`);
  assert.equal((await c.post('/api/shutdown')).status, 403); // impliciet apparaat, geen admin
  await c.post('/api/setup', { password: 'supergeheim1' });
  assert.equal((await c.post('/api/shutdown', {}, { 'x-test-remote': '192.168.1.9' })).status, 403);
  const r = await c.post('/api/shutdown');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  for (let i = 0; i < 50 && !stopped; i++) await new Promise((res) => setTimeout(res, 20));
  assert.equal(stopped, true);
  await assert.rejects(fetch(`http://127.0.0.1:${srv.port}/api/time`));
});
