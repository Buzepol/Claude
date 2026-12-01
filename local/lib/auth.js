import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { randomToken } from './ids.js';

const N = 16384; const R = 8; const P = 1; const LEN = 32;

export function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = scryptSync(String(pw), salt, LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${h.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: +n, r: +r, p: +p });
  return timingSafeEqual(want, got);
}

// Constant-time vergelijking van strings van willekeurige lengte.
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

const TTL = 30 * 24 * 3600 * 1000;

// Login-sessies in de kv-tabel, zodat een herstart niemand uitlogt.
export function createAuth(store) {
  const key = (t) => 'auth:' + createHash('sha256').update(String(t)).digest('hex');
  const read = (t) => {
    const raw = store.getKv(key(t));
    return raw ? JSON.parse(raw) : null;
  };
  return {
    createSession(kind, deviceName = '') {
      const t = randomToken(24);
      store.setKv(key(t), JSON.stringify({ kind, deviceName: String(deviceName).slice(0, 40), exp: Date.now() + TTL }));
      return t;
    },
    getSession(t) {
      if (!t) return null;
      const s = read(t);
      if (!s) return null;
      if (s.exp < Date.now()) { store.setKv(key(t), null); return null; }
      return { kind: s.kind, deviceName: s.deviceName };
    },
    updateDeviceName(t, name) {
      const s = read(t);
      if (!s) return;
      s.deviceName = String(name).slice(0, 40);
      store.setKv(key(t), JSON.stringify(s));
    },
    destroySession(t) { if (t) store.setKv(key(t), null); },
    // Na wachtwoord-/PIN-wijziging: iedereen opnieuw laten inloggen.
    revokeAll() { store.db.prepare("UPDATE kv SET value = NULL WHERE key LIKE 'auth:%'").run(); },
  };
}
