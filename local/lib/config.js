import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomToken, randomPin } from './ids.js';

// JSON met // en /* */ commentaar en trailing commas.
export function parseJsonc(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === '"') inStr = false;
    } else if (c === '"') { inStr = true; out += c; } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

export function defaults() {
  return {
    port: 8787,
    bind: '0.0.0.0',
    apiKey: randomToken(18),
    pin: randomPin(6),
    localhostSkipsPin: true,
    adminPasswordHash: null,
    timezone: 'Europe/Amsterdam',
    backupKeep: 14,
    sync: { enabled: false, url: 'https://tools.buzepol.nl/markers', token: '', intervalSec: 10 },
  };
}

const j = (v) => JSON.stringify(v);

export function renderConfig(c) {
  return `// Buzepol Marker Logger — lokale configuratie
// Dit bestand mag je met een teksteditor aanpassen (commentaar is toegestaan).
// Herstart de server na een wijziging. Geheimen (apiKey, pin, sync.token) kun je
// ook in de web-UI onder Instellingen opnieuw genereren.
{
  // Poort en netwerk-interface. 0.0.0.0 = bereikbaar voor telefoons/tablets op hetzelfde netwerk.
  "port": ${j(c.port)},
  "bind": ${j(c.bind)},

  // API-key voor Companion-URL's (/api/m/...?key=...). Na wijzigen alle Companion-knoppen opnieuw kopiëren!
  "apiKey": ${j(c.apiKey)},

  // PIN voor apparaten op het LAN (telefoon/tablet).
  "pin": ${j(c.pin)},
  // true = de Mac zelf (localhost) hoeft geen PIN in te voeren.
  "localhostSkipsPin": ${j(c.localhostSkipsPin)},

  // Gehasht admin-wachtwoord (scrypt). null = bij eerste login vanaf deze Mac instellen.
  "adminPasswordHash": ${j(c.adminPasswordHash)},

  // Tijdzone voor TOD-weergave en exports.
  "timezone": ${j(c.timezone)},

  // Aantal dagelijkse database-backups dat bewaard blijft.
  "backupKeep": ${j(c.backupKeep)},

  // Synchronisatie met de online instance.
  "sync": {
    "enabled": ${j(c.sync.enabled)},
    // Basis-URL van de online instance (zonder /api).
    "url": ${j(c.sync.url)},
    // Sync-token: moet gelijk zijn aan sync_token in online/config.php.
    "token": ${j(c.sync.token)},
    // Interval in seconden.
    "intervalSec": ${j(c.sync.intervalSec)}
  }
}
`;
}

export function saveConfig(p, c) {
  mkdirSync(dirname(p.config), { recursive: true });
  const tmp = p.config + '.tmp';
  writeFileSync(tmp, renderConfig(c), { mode: 0o600 });
  renameSync(tmp, p.config);
  try { chmodSync(p.config, 0o600); } catch { /* niet kritisch */ }
}

export function loadConfig(p) {
  const d = defaults();
  if (!existsSync(p.config)) {
    saveConfig(p, d);
    return d;
  }
  const user = parseJsonc(readFileSync(p.config, 'utf8'));
  const c = { ...d, ...user, sync: { ...d.sync, ...(user.sync || {}) } };
  let changed = false;
  if (!c.apiKey) { c.apiKey = d.apiKey; changed = true; }
  if (!c.pin) { c.pin = d.pin; changed = true; }
  if (changed) saveConfig(p, c);
  return c;
}
