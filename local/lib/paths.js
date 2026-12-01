import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

// Alle app-data buiten de app-map, zodat updates/her-downloads niets raken.
export function paths(env = process.env) {
  const home = env.BUZEPOL_MARKERS_HOME || join(env.HOME || '', 'Library', 'Application Support', 'BuzepolMarkers');
  return {
    home,
    db: join(home, 'markers.sqlite'),
    config: join(home, 'config.jsonc'),
    backups: join(home, 'backups'),
    logs: join(home, 'logs'),
  };
}

export function ensureDirs(p) {
  for (const d of [p.home, p.backups, p.logs]) mkdirSync(d, { recursive: true });
}
