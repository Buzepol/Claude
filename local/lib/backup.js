// Dagelijkse database-backup (VACUUM INTO), oudste weg boven `keep`.
import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const pad = (n) => String(n).padStart(2, '0');
export const backupName = (d) => `markers-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.sqlite`;
const RE = /^markers-\d{4}-\d{2}-\d{2}\.sqlite$/;

export function runBackupIfDue(store, dir, keep = 14, now = new Date()) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupName(now));
  let made = false;
  if (!existsSync(file)) {
    store.backupTo(file);
    made = true;
  }
  const all = readdirSync(dir).filter((f) => RE.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) unlinkSync(join(dir, f));
  return made;
}

export function scheduleBackups({ store, dir, keep, log }) {
  const run = () => {
    try {
      if (runBackupIfDue(store, dir, typeof keep === 'function' ? keep() : keep)) log?.info('Dagelijkse backup gemaakt in', dir);
    } catch (e) {
      log?.error('Backup mislukt:', e.message);
    }
  };
  run();
  const t = setInterval(run, 3600 * 1000);
  t.unref();
  return { stop: () => clearInterval(t), run };
}
