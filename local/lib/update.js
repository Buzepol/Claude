// Updater: haalt version.json op, downloadt een nieuwere app-zip, maakt eerst een backup en
// vervangt de app-code. Data, config en runtime blijven onaangeroerd.
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, readdirSync, rmSync, cpSync, existsSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from './paths.js';
import { loadConfig } from './config.js';

const APP_DIR = process.env.APP_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');
const KEEP_BACKUPS = 5;

export function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return true;
    if ((pa[i] || 0) < (pb[i] || 0)) return false;
  }
  return false;
}

async function fetchOk(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${url} gaf HTTP ${res.status}`);
  return res;
}

export async function runUpdate({ appDir = APP_DIR, env = process.env, log = console.log, checkOnly = false } = {}) {
  const p = paths(env);
  const cfg = loadConfig(p);
  const base = String(env.BM_UPDATE_BASE || cfg.sync.url || 'https://tools.buzepol.nl/markers').replace(/\/+$/, '');
  const current = readFileSync(join(appDir, 'VERSION'), 'utf8').trim();
  log(`Huidige versie: ${current}`);
  log(`Controleren op ${base}/version.json …`);
  const info = await (await fetchOk(`${base}/version.json`, { cache: 'no-store' })).json();
  if (!info.version || !info.file) throw new Error('version.json is onvolledig');
  if (!newer(info.version, current)) {
    log(`Je hebt de nieuwste versie (${current}).`);
    return { updated: false, current, latest: info.version };
  }
  log(`Nieuwe versie beschikbaar: ${info.version}${info.notes ? ` — ${info.notes}` : ''}`);
  if (checkOnly) return { updated: false, current, latest: info.version };
  if (!cfg.sync.token) throw new Error('Geen sync-token ingesteld. Vul dit in onder Instellingen → Synchronisatie (nodig om te downloaden).');

  const tmp = mkdtempSync(join(tmpdir(), 'bm-update-'));
  try {
    log('Downloaden…');
    const res = await fetchOk(`${base}/download/?f=${encodeURIComponent(info.file)}`, { headers: { authorization: `Bearer ${cfg.sync.token}` } });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 2).toString() !== 'PK') throw new Error('Download is geen zip (klopt het sync-token?)');
    const sha = createHash('sha256').update(buf).digest('hex');
    if (info.sha256 && info.sha256 !== sha) throw new Error(`Controlegetal klopt niet (verwacht ${info.sha256}, kreeg ${sha})`);
    const zip = join(tmp, 'new.zip');
    writeFileSync(zip, buf);

    // Backup van de huidige app-code (zonder runtime).
    const bdir = join(p.home, 'app-backups');
    mkdirSync(bdir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = join(bdir, `app-${current}-${stamp}.zip`);
    execFileSync('zip', ['-qr', backup, '.', '-x', 'runtime/*'], { cwd: appDir });
    log(`Backup: ${backup}`);
    const old = readdirSync(bdir).filter((f) => /^app-.*\.zip$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) unlinkSync(join(bdir, f));

    const out = join(tmp, 'x');
    execFileSync('unzip', ['-q', zip, '-d', out]);
    const root = existsSync(join(out, 'BuzepolMarkers')) ? join(out, 'BuzepolMarkers') : out;
    if (!existsSync(join(root, 'server.js')) || !existsSync(join(root, 'VERSION'))) throw new Error('Zip heeft een onverwachte inhoud');
    for (const entry of readdirSync(root)) {
      if (entry === 'runtime') continue;
      rmSync(join(appDir, entry), { recursive: true, force: true });
      cpSync(join(root, entry), join(appDir, entry), { recursive: true });
    }
    log(`Bijgewerkt naar ${info.version}.`);
    return { updated: true, current, latest: info.version, backup };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  runUpdate({ checkOnly: process.argv.includes('--check-only') })
    .then((r) => process.exit(r.updated ? 10 : 0))
    .catch((e) => { console.error(`\nUpdate mislukt: ${e.message}\nEr is niets gewijzigd aan je data.`); process.exit(1); });
}
