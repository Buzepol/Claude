import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../local/lib/store.js';
import { runBackupIfDue, backupName } from '../local/lib/backup.js';
import { tmpHome } from './helpers.js';

test('backupName uses local date', () => {
  assert.equal(backupName(new Date(2026, 11, 1, 23, 59)), 'markers-2026-12-01.sqlite');
});

test('creates one backup per day and prunes to keep', () => {
  const h = tmpHome();
  const dir = join(h, 'backups');
  mkdirSync(dir);
  for (let d = 1; d <= 16; d++) writeFileSync(join(dir, `markers-2026-10-${String(d).padStart(2, '0')}.sqlite`), 'x');
  writeFileSync(join(dir, 'other.txt'), 'keep me');
  const store = openStore(join(h, 'm.sqlite'));
  store.startSession({ name: 'B' });
  const now = new Date(2026, 11, 1, 12);
  assert.equal(runBackupIfDue(store, dir, 14, now), true);
  assert.equal(runBackupIfDue(store, dir, 14, now), false); // vandaag al gedaan
  const files = readdirSync(dir).filter((f) => f.startsWith('markers-'));
  assert.equal(files.length, 14);
  assert.ok(files.includes('markers-2026-12-01.sqlite'));
  assert.ok(!files.includes('markers-2026-10-01.sqlite'));
  assert.ok(existsSync(join(dir, 'other.txt')));
  const db = new DatabaseSync(join(dir, 'markers-2026-12-01.sqlite'));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 1);
  db.close();
  store.close();
});
