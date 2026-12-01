// Eenvoudige logger: console + logs/server.log (geroteerd boven 5 MB).
import { appendFileSync, statSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const MAX = 5 * 1024 * 1024;

export function createLog(dir, { quiet = false } = {}) {
  const file = dir ? join(dir, 'server.log') : null;
  if (dir) mkdirSync(dir, { recursive: true });
  function write(level, args) {
    const line = `${new Date().toISOString()} ${level} ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`;
    if (!quiet) (level === 'ERROR' ? console.error : console.log)(line);
    if (!file) return;
    try {
      try { if (statSync(file).size > MAX) renameSync(file, file + '.1'); } catch { /* bestaat nog niet */ }
      appendFileSync(file, line + '\n');
    } catch { /* loggen mag nooit de server stoppen */ }
  }
  return {
    file,
    info: (...a) => write('INFO', a),
    warn: (...a) => write('WARN', a),
    error: (...a) => write('ERROR', a),
  };
}
