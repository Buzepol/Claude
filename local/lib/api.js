// REST-API van de lokale server. Het contract staat in docs/API.md; de PHP-backend implementeert hetzelfde.
import { networkInterfaces, hostname } from 'node:os';
import { json, readBody, parseCookies, createRouter } from './http.js';
import { safeEqual, hashPassword, verifyPassword } from './auth.js';
import { RateLimiter } from './ratelimit.js';
import { randomToken, randomPin } from './ids.js';
import { fail } from './model.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const COOKIE = 'bm_sess';

export function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

// Alleen eigen hostnamen accepteren: blokkeert DNS-rebinding vanaf willekeurige websites.
export function hostAllowed(hostHeader) {
  if (!hostHeader) return true; // HTTP/1.0 zonder Host
  let h = String(hostHeader).toLowerCase();
  h = h.startsWith('[') ? h.slice(1, h.indexOf(']')) : h.replace(/:\d+$/, '');
  if (['127.0.0.1', 'localhost', '::1'].includes(h)) return true;
  if (h.endsWith('.local')) return true;
  if (h === hostname().toLowerCase()) return true;
  return lanAddresses().includes(h);
}

function originMatches(origin, hostHeader) {
  try { return new URL(origin).host.toLowerCase() === String(hostHeader || '').toLowerCase(); } catch { return false; }
}

export function todString(ms, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

export function createApi(ctx) {
  const { store, auth } = ctx;
  const limits = {
    login: new RateLimiter({ capacity: 10, refillPerSec: 10 / 60 }),
    companion: new RateLimiter({ capacity: 60, refillPerSec: 30 }),
    general: new RateLimiter({ capacity: 300, refillPerSec: 100 }),
  };

  const syncStatus = () => (ctx.sync ? ctx.sync.status() : { enabled: false, online: false, lastSyncAt: null, lastError: null, unsynced: store.unsyncedCount() });

  const cookieHeader = (t, maxAge = 2592000) => `${COOKIE}=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

  function needUser(r) { if (!r.auth) throw fail('login_required', 401); }
  function needAdmin(r) { needUser(r); if (r.auth.kind !== 'admin') throw fail('admin_required', 403); }
  function needKey(r) {
    const k = r.query.get('key') || r.req.headers['x-api-key'] || '';
    if (!safeEqual(String(k), ctx.config.apiKey)) throw fail('bad_key', 401);
  }
  const source = (r) => (r.auth && r.auth.deviceName) || 'web';

  const pubSession = (s) => (s ? { id: s.id, name: s.name } : null);
  function companionStatus() {
    const s = store.activeSession();
    const last = s ? store.lastMarker(s.id) : null;
    const sy = syncStatus();
    return {
      ok: true,
      session: pubSession(s),
      count: s ? store.markerCount(s.id) : 0,
      last: last ? { name: last.name, color: last.color, tod: todString(last.ts_ms + (s.offset_ms || 0), ctx.config.timezone) } : null,
      sync: { enabled: !!sy.enabled, online: !!sy.online, lastSyncAt: sy.lastSyncAt, unsynced: sy.unsynced },
    };
  }

  function settingsView() {
    const c = ctx.config;
    return {
      apiKey: c.apiKey, pin: c.pin, localhostSkipsPin: c.localhostSkipsPin, timezone: c.timezone, port: ctx.port,
      sync: { enabled: c.sync.enabled, url: c.sync.url, token: c.sync.token, intervalSec: c.sync.intervalSec },
      hasPassword: !!c.adminPasswordHash,
    };
  }

  const routes = [
    // ---------- publiek ----------
    ['GET', '/api/info', (r) => ({
      ok: true, instance: 'local', version: ctx.version, port: ctx.port,
      lan: lanAddresses().map((ip) => `http://${ip}:${ctx.port}/`),
      syncEnabled: !!ctx.config.sync.enabled, needsSetup: !ctx.config.adminPasswordHash,
      localhost: r.localhost, auth: r.auth ? { kind: r.auth.kind, deviceName: r.auth.deviceName, implicit: !!r.auth.implicit } : null,
      timezone: ctx.config.timezone,
    })],
    ['GET', '/api/time', () => ({ ok: true, now: Date.now() })],
    ['POST', '/api/setup', (r) => {
      if (ctx.config.adminPasswordHash) throw fail('already_setup', 409);
      if (!r.localhost) throw fail('localhost_only', 403);
      const pw = String(r.body.password || '');
      if (pw.length < 8) throw fail('password_too_short', 400);
      ctx.config.adminPasswordHash = hashPassword(pw);
      ctx.saveConfig();
      const t = auth.createSession('admin', 'Mac');
      r.setCookie = cookieHeader(t);
      return { ok: true, auth: { kind: 'admin', deviceName: 'Mac' } };
    }, { limit: 'login' }],
    ['POST', '/api/login', (r) => {
      const { password, pin, deviceName } = r.body;
      let kind = null;
      if (password !== undefined && verifyPassword(String(password), ctx.config.adminPasswordHash)) kind = 'admin';
      else if (pin !== undefined && safeEqual(String(pin), ctx.config.pin)) kind = 'device';
      if (!kind) throw fail('bad_credentials', 401);
      const name = String(deviceName || (r.localhost ? 'Mac' : (kind === 'admin' ? 'admin' : 'apparaat'))).slice(0, 40);
      const t = auth.createSession(kind, name);
      r.setCookie = cookieHeader(t);
      return { ok: true, auth: { kind, deviceName: name } };
    }, { limit: 'login' }],
    ['POST', '/api/logout', (r) => {
      auth.destroySession(r.cookieToken);
      r.setCookie = cookieHeader('', 0);
      return { ok: true };
    }],
    ['PATCH', '/api/device', (r) => {
      needUser(r);
      const name = String(r.body.deviceName || '').trim().slice(0, 40);
      if (!name) throw fail('bad_name');
      if (r.cookieToken && !r.auth.implicit) auth.updateDeviceName(r.cookieToken, name);
      else r.setCookie = cookieHeader(auth.createSession(r.auth.kind, name));
      return { ok: true, auth: { kind: r.auth.kind, deviceName: name } };
    }],

    // ---------- Companion (GET + key) ----------
    ['GET', '/api/m/:id', (r) => {
      needKey(r);
      const m = store.placeFromButton(r.params.id, { source: 'companion', tsMs: r.t0, note: r.query.get('note') ?? undefined });
      return { ok: true, id: m.id, name: m.name, color: m.color, tod: todString(m.ts_ms, ctx.config.timezone) };
    }, { limit: 'companion' }],
    ['GET', '/api/undo', (r) => {
      needKey(r);
      const s = store.activeSession();
      if (!s) throw fail('no_active_session', 409);
      const m = store.undoLast(s.id);
      return { ok: true, undone: m ? { id: m.id, name: m.name } : null };
    }, { limit: 'companion' }],
    ['GET', '/api/session/start', (r) => {
      needKey(r);
      const name = r.query.get('name') || undefined;
      const fps = r.query.get('fps');
      const s = store.startSession({ name, ...(fps ? { fps: Number(fps) } : {}) });
      return { ok: true, session: pubSession(s) };
    }, { limit: 'companion' }],
    ['GET', '/api/session/stop', (r) => {
      needKey(r);
      const s = store.stopSession();
      return { ok: true, session: pubSession(s) };
    }, { limit: 'companion' }],
    ['GET', '/api/status', (r) => { needKey(r); return companionStatus(); }, { limit: 'companion' }],

    // ---------- web ----------
    ['GET', '/api/live', (r) => {
      needUser(r);
      const sid = r.query.get('session');
      const s = sid ? store.getSession(sid) : store.activeSession();
      return {
        ok: true, now: Date.now(), session: s, active: pubSession(store.activeSession()),
        markers: s ? store.listMarkers(s.id) : [], buttons: store.listButtons(), sync: syncStatus(),
      };
    }],
    ['GET', '/api/buttons', (r) => { needUser(r); return { ok: true, buttons: store.listButtons({ includeInactive: true }) }; }],
    ['POST', '/api/buttons', (r) => { needAdmin(r); return { ok: true, button: store.createButton(r.body) }; }],
    ['POST', '/api/buttons/reorder', (r) => {
      needAdmin(r);
      if (!Array.isArray(r.body.ids)) throw fail('bad_ids');
      return { ok: true, buttons: store.reorderButtons(r.body.ids.map(String)) };
    }],
    ['PATCH', '/api/buttons/:id', (r) => { needAdmin(r); return { ok: true, button: store.updateButton(r.params.id, r.body) }; }],
    ['DELETE', '/api/buttons/:id', (r) => { needAdmin(r); store.deleteButton(r.params.id); return { ok: true }; }],

    ['GET', '/api/sessions', (r) => { needUser(r); return { ok: true, sessions: store.listSessions(), active: pubSession(store.activeSession()) }; }],
    ['POST', '/api/sessions', (r) => {
      needUser(r);
      const { start, ...fields } = r.body;
      delete fields.status;
      return { ok: true, session: start ? store.startSession(fields) : store.createSession(fields) };
    }],
    ['POST', '/api/sessions/stop', (r) => { needUser(r); return { ok: true, session: store.stopSession() }; }],
    ['GET', '/api/sessions/:id', (r) => {
      needUser(r);
      const s = store.getSession(r.params.id);
      if (!s) throw fail('not_found', 404);
      return { ok: true, session: s };
    }],
    ['PATCH', '/api/sessions/:id', (r) => {
      needUser(r);
      const patch = { ...r.body };
      delete patch.status;
      return { ok: true, session: store.updateSession(r.params.id, patch) };
    }],
    ['DELETE', '/api/sessions/:id', (r) => { needAdmin(r); store.deleteSession(r.params.id); return { ok: true }; }],
    ['POST', '/api/sessions/:id/activate', (r) => { needUser(r); return { ok: true, session: store.activateSession(r.params.id) }; }],
    ['GET', '/api/sessions/:id/markers', (r) => {
      needUser(r);
      const s = store.getSession(r.params.id);
      if (!s) throw fail('not_found', 404);
      return { ok: true, session: s, markers: store.listMarkers(s.id) };
    }],

    ['POST', '/api/markers', (r) => {
      needUser(r);
      const b = r.body;
      const delayed = !!b.delayed;
      const est = Number(b.tsEstimate);
      const tsMs = delayed && Number.isFinite(est) && est > 0 ? Math.trunc(est) : r.t0;
      const clientTsMs = Number.isFinite(Number(b.clientTs)) && b.clientTs !== undefined ? Math.trunc(Number(b.clientTs)) : null;
      const sessionId = b.sessionId ? String(b.sessionId) : undefined;
      let m;
      if (b.buttonId) {
        m = store.placeFromButton(String(b.buttonId), { source: source(r), tsMs, delayed, clientTsMs, sessionId, note: b.note });
      } else {
        const s = sessionId ? store.getSession(sessionId) : store.activeSession();
        if (!s) throw fail('no_active_session', 409);
        m = store.addMarker({ sessionId: s.id, name: b.name || 'Marker', color: b.color || 'blue', note: b.note || '', source: source(r), tsMs, delayed, clientTsMs });
      }
      return { ok: true, marker: m };
    }],
    ['PATCH', '/api/markers/:id', (r) => { needUser(r); return { ok: true, marker: store.updateMarker(r.params.id, r.body) }; }],
    ['DELETE', '/api/markers/:id', (r) => { needUser(r); store.deleteMarker(r.params.id); return { ok: true }; }],
    ['POST', '/api/undo', (r) => {
      needUser(r);
      const s = store.activeSession();
      if (!s) throw fail('no_active_session', 409);
      const m = store.undoLast(s.id);
      return { ok: true, undone: m ? { id: m.id, name: m.name } : null };
    }],

    // ---------- instellingen ----------
    ['GET', '/api/settings', (r) => { needAdmin(r); return { ok: true, settings: settingsView() }; }],
    ['PATCH', '/api/settings', (r) => {
      needAdmin(r);
      const b = r.body; const c = ctx.config;
      if (b.pin !== undefined) {
        if (!/^\d{4,8}$/.test(String(b.pin))) throw fail('bad_pin');
        c.pin = String(b.pin);
      }
      if (b.localhostSkipsPin !== undefined) c.localhostSkipsPin = !!b.localhostSkipsPin;
      if (b.timezone !== undefined) {
        try { new Intl.DateTimeFormat('en', { timeZone: String(b.timezone) }); } catch { throw fail('bad_timezone'); }
        c.timezone = String(b.timezone);
      }
      if (b.sync) {
        if (b.sync.enabled !== undefined) c.sync.enabled = !!b.sync.enabled;
        if (b.sync.url !== undefined) {
          const u = String(b.sync.url).trim().replace(/\/+$/, '');
          if (u && !/^https?:\/\/[^\s]+$/.test(u)) throw fail('bad_url');
          c.sync.url = u;
        }
        if (b.sync.token !== undefined) c.sync.token = String(b.sync.token).trim();
        if (b.sync.intervalSec !== undefined) c.sync.intervalSec = Math.min(3600, Math.max(5, Number(b.sync.intervalSec) || 10));
      }
      ctx.saveConfig();
      if (ctx.sync) ctx.sync.reconfigure?.();
      return { ok: true, settings: settingsView() };
    }],
    ['POST', '/api/settings/regenerate', (r) => {
      needAdmin(r);
      const what = r.body.what;
      if (what === 'apiKey') ctx.config.apiKey = randomToken(18);
      else if (what === 'pin') ctx.config.pin = randomPin(6);
      else if (what === 'syncToken') ctx.config.sync.token = randomToken(24);
      else throw fail('bad_what');
      ctx.saveConfig();
      return { ok: true, settings: settingsView() };
    }],
    ['POST', '/api/settings/password', (r) => {
      needAdmin(r);
      if (!verifyPassword(String(r.body.current || ''), ctx.config.adminPasswordHash)) throw fail('bad_credentials', 401);
      const pw = String(r.body.password || '');
      if (pw.length < 8) throw fail('password_too_short');
      ctx.config.adminPasswordHash = hashPassword(pw);
      ctx.saveConfig();
      auth.revokeAll();
      r.setCookie = cookieHeader(auth.createSession('admin', r.auth.deviceName));
      return { ok: true };
    }],

    // ---------- server stoppen (de .app heeft geen venster om te sluiten) ----------
    ['POST', '/api/shutdown', (r) => {
      needAdmin(r);
      if (!r.localhost) throw fail('localhost_only', 403);
      if (!ctx.shutdown) throw fail('not_supported', 409);
      setTimeout(() => ctx.shutdown(), 100);
      return { ok: true };
    }],

    // ---------- sync ----------
    ['GET', '/api/sync/status', (r) => { needUser(r); return { ok: true, sync: syncStatus() }; }],
    ['POST', '/api/sync/now', async (r) => {
      needUser(r);
      if (!ctx.sync) throw fail('sync_disabled', 409);
      const result = await ctx.sync.syncNow();
      return { ok: true, result, sync: syncStatus() };
    }],
  ];

  const route = createRouter(routes);

  return async function handleApi(req, res, url, t0) {
    const remote = (ctx.testHooks && req.headers['x-test-remote']) || req.socket.remoteAddress || '';
    const localhost = LOOPBACK.has(remote) && !req.headers['x-forwarded-for'];
    if (!hostAllowed(req.headers.host)) return json(res, 403, { ok: false, error: 'bad_host' });
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (mutating && req.headers.origin && !originMatches(req.headers.origin, req.headers.host)) {
      return json(res, 403, { ok: false, error: 'bad_origin' });
    }
    if (mutating && (Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding']) && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      return json(res, 415, { ok: false, error: 'json_required' });
    }
    const found = route(req.method, url.pathname);
    if (!found) return json(res, 404, { ok: false, error: 'not_found' });
    if (found.methodNotAllowed) return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (found.badRequest) return json(res, 400, { ok: false, error: 'bad_request' });
    const limitName = found.opts.limit || 'general';
    // Companion draait op deze Mac: een limiet mag marker-plaatsing vanaf localhost nooit blokkeren.
    const exempt = limitName === 'companion' && localhost;
    if (!exempt && !limits[limitName].take(remote)) return json(res, 429, { ok: false, error: 'rate_limited' });

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[COOKIE] || null;
    let a = auth.getSession(cookieToken);
    if (!a && localhost && ctx.config.localhostSkipsPin) a = { kind: 'device', deviceName: 'Mac', implicit: true };

    const r = { req, query: url.searchParams, params: found.params, auth: a, localhost, cookieToken, body: {}, t0, setCookie: null };
    try {
      if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') r.body = await readBody(req);
      const out = await found.handler(r);
      if (r.setCookie) res.setHeader('set-cookie', r.setCookie);
      json(res, 200, out);
    } catch (e) {
      if (e && e.code && typeof e.code === 'string' && !e.code.startsWith('ERR_')) {
        json(res, e.status || 400, { ok: false, error: e.code });
      } else {
        ctx.log?.error('API-fout', req.method, url.pathname, e && e.stack);
        json(res, 500, { ok: false, error: 'server_error' });
      }
    }
  };
}
