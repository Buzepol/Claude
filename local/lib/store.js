// SQLite-opslag (node:sqlite). Alle writes lokaal en synchroon: niets blokkeert marker-plaatsing.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { uuid, shortId } from './ids.js';
import { FIELDS, normalize, canon, validateSession, validateColor, fail } from './model.js';

const SCHEMA = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');

const DEFAULT_BUTTONS = [['Goed', 'green'], ['Fout', 'red'], ['Highlight', 'yellow'], ['Notitie', 'blue']];

export function openStore(dbPath, { origin = 'local' } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=OFF;');
  // Migraties voor databases van oudere versies (CREATE TABLE IF NOT EXISTS voegt geen kolommen toe).
  const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  if (cols.size && !cols.has('clip_path')) db.exec("ALTER TABLE sessions ADD COLUMN clip_path TEXT NOT NULL DEFAULT ''");
  db.exec(SCHEMA);

  const stmts = new Map();
  const q = (sql) => {
    let s = stmts.get(sql);
    if (!s) { s = db.prepare(sql); stmts.set(sql, s); }
    return s;
  };
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const getKv = (key) => q('SELECT value FROM kv WHERE key = ?').get(key)?.value ?? null;
  const setKv = (key, value) => q('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value === null ? null : String(value));
  const nextSeq = () => {
    const n = Number(getKv('seq') || 0) + 1;
    setKv('seq', n);
    return n;
  };
  const currentSeq = () => Number(getKv('seq') || 0);

  const get = (kind, id) => q(`SELECT * FROM ${kind} WHERE id = ?`).get(id) ?? null;
  const clean = (row) => {
    if (!row) return null;
    const { seq, dirty, ...rest } = row;
    return rest;
  };

  // Schrijf een volledig record (insert of replace), met nieuwe seq.
  function write(kind, rec, dirty) {
    const f = FIELDS[kind];
    const cols = [...f, 'seq', 'dirty'];
    const vals = [...f.map((k) => rec[k]), nextSeq(), dirty ? 1 : 0];
    q(`INSERT OR REPLACE INTO ${kind}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...vals);
    return clean(get(kind, rec.id));
  }

  function touch(kind, id, patch, allowed) {
    const cur = get(kind, id);
    if (!cur || cur.deleted) throw fail('not_found', 404);
    const next = { ...cur };
    for (const k of allowed) if (patch[k] !== undefined) next[k] = patch[k];
    const rec = normalize(kind, next);
    rec.updated_at = Math.max(Date.now(), cur.updated_at + 1);
    return rec;
  }

  // ---------- knoppen ----------
  function allButtonIds() {
    return new Set(q('SELECT id FROM buttons').all().map((r) => r.id));
  }
  function createButton({ name, color, default_note = '', active = 1 }) {
    validateColor(color);
    const now = Date.now();
    const max = q('SELECT COALESCE(MAX(sort_order), -1) AS m FROM buttons WHERE deleted = 0').get().m;
    const rec = normalize('buttons', {
      id: shortId(allButtonIds()), name: String(name || 'Marker').slice(0, 60), color, default_note, sort_order: max + 1,
      active, created_at: now, updated_at: now, deleted: 0,
    });
    return write('buttons', rec, true);
  }
  function listButtons({ includeInactive = false } = {}) {
    return q(`SELECT * FROM buttons WHERE deleted = 0 ${includeInactive ? '' : 'AND active = 1'} ORDER BY sort_order, created_at, id`).all().map(clean);
  }
  function updateButton(id, patch) {
    if (patch.color !== undefined) validateColor(patch.color);
    const rec = touch('buttons', id, patch, ['name', 'color', 'default_note', 'active', 'sort_order']);
    rec.name = rec.name.slice(0, 60);
    return write('buttons', rec, true);
  }
  function reorderButtons(ids) {
    return tx(() => {
      const rest = listButtons({ includeInactive: true }).map((b) => b.id).filter((id) => !ids.includes(id));
      [...ids, ...rest].forEach((id, i) => {
        const cur = get('buttons', id);
        if (cur && !cur.deleted && cur.sort_order !== i) updateButton(id, { sort_order: i });
      });
      return listButtons({ includeInactive: true });
    });
  }
  function deleteButton(id) {
    const rec = touch('buttons', id, {}, []);
    rec.deleted = 1;
    return write('buttons', rec, true);
  }

  // ---------- sessies ----------
  const SESSION_EDIT = ['name', 'date', 'fps', 'drop_frame', 'offset_ms', 'clip_start_tc', 'clip_filename', 'clip_path', 'clip_duration_tc', 'status'];
  function createSession(fields = {}) {
    const now = Date.now();
    const rec = normalize('sessions', {
      id: uuid(), name: '', date: new Date(now).toISOString().slice(0, 10), fps: 25, drop_frame: 0, offset_ms: 0,
      clip_start_tc: '', clip_filename: '', clip_path: '', clip_duration_tc: '', status: 'closed', origin,
      ...Object.fromEntries(SESSION_EDIT.filter((k) => fields[k] !== undefined).map((k) => [k, fields[k]])),
      created_at: now, updated_at: now, deleted: 0,
    });
    if (!rec.name) rec.name = `Sessie ${rec.date}`;
    validateSession(rec);
    return write('sessions', rec, true);
  }
  function updateSession(id, patch) {
    const rec = touch('sessions', id, patch, SESSION_EDIT);
    validateSession(rec);
    const out = write('sessions', rec, true);
    if (patch.status === 'closed' && getKv('active_session_id') === id) setKv('active_session_id', null);
    return out;
  }
  function deleteSession(id) {
    const rec = touch('sessions', id, {}, []);
    rec.deleted = 1;
    rec.status = 'closed';
    if (getKv('active_session_id') === id) setKv('active_session_id', null);
    return write('sessions', rec, true);
  }
  function getSession(id) {
    const s = clean(get('sessions', id));
    return s && !s.deleted ? s : null;
  }
  function listSessions() {
    return q(`SELECT s.*, (SELECT COUNT(*) FROM markers m WHERE m.session_id = s.id AND m.deleted = 0) AS marker_count
              FROM sessions s WHERE s.deleted = 0 ORDER BY s.created_at DESC`).all().map(clean);
  }
  function activeSession() {
    const id = getKv('active_session_id');
    if (!id) return null;
    // Alleen de instance-lokale pointer telt: een sessie die elders (online) gesloten wordt,
    // mag het loggen hier nooit stoppen.
    return getSession(id);
  }
  function activateSession(id) {
    return tx(() => {
      const cur = activeSession();
      if (cur && cur.id !== id) updateSession(cur.id, { status: 'closed' });
      const s = updateSession(id, { status: 'active' });
      setKv('active_session_id', id);
      return s;
    });
  }
  function startSession(fields = {}) {
    return tx(() => {
      const cur = activeSession();
      if (cur) updateSession(cur.id, { status: 'closed' });
      const s = createSession({ ...fields, status: 'active' });
      setKv('active_session_id', s.id);
      return s;
    });
  }
  function stopSession() {
    const cur = activeSession();
    if (!cur) return null;
    return updateSession(cur.id, { status: 'closed' });
  }

  // ---------- markers ----------
  function addMarker({ sessionId, buttonId = '', name = '', color = 'blue', note = '', source = '', tsMs, delayed = 0, clientTsMs = null }) {
    if (!getSession(sessionId)) throw fail('no_session', 404);
    validateColor(color);
    const now = Date.now();
    const rec = normalize('markers', {
      id: uuid(), session_id: sessionId, ts_ms: tsMs ?? now, button_id: buttonId, name: String(name).slice(0, 120),
      color, note: String(note).slice(0, 2000), source: String(source).slice(0, 60), delayed: delayed ? 1 : 0,
      client_ts_ms: clientTsMs, created_at: now, updated_at: now, deleted: 0,
    });
    return write('markers', rec, true);
  }
  function placeFromButton(buttonId, { source = '', tsMs, delayed = 0, clientTsMs = null, note, sessionId } = {}) {
    const ts = tsMs ?? Date.now(); // tijdstip vastleggen vóór alle andere werk
    const b = get('buttons', buttonId);
    if (!b || b.deleted) throw fail('unknown_button', 404);
    if (!b.active) throw fail('inactive_button', 409);
    const s = sessionId ? getSession(sessionId) : activeSession();
    if (!s) throw fail('no_active_session', 409);
    return addMarker({
      sessionId: s.id, buttonId: b.id, name: b.name, color: b.color, note: note ?? b.default_note, source, tsMs: ts, delayed, clientTsMs,
    });
  }
  function listMarkers(sessionId, { includeDeleted = false } = {}) {
    return q(`SELECT * FROM markers WHERE session_id = ? ${includeDeleted ? '' : 'AND deleted = 0'} ORDER BY ts_ms, rowid`).all(sessionId).map(clean);
  }
  function getMarker(id) {
    const m = clean(get('markers', id));
    return m && !m.deleted ? m : null;
  }
  function updateMarker(id, patch) {
    if (patch.color !== undefined) validateColor(patch.color);
    return write('markers', touch('markers', id, patch, ['name', 'note', 'color', 'ts_ms']), true);
  }
  function deleteMarker(id) {
    const rec = touch('markers', id, {}, []);
    rec.deleted = 1;
    return write('markers', rec, true);
  }
  function undoLast(sessionId) {
    const m = q('SELECT id FROM markers WHERE session_id = ? AND deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1').get(sessionId);
    return m ? deleteMarker(m.id) : null;
  }
  function lastMarker(sessionId) {
    return clean(q('SELECT * FROM markers WHERE session_id = ? AND deleted = 0 ORDER BY ts_ms DESC, rowid DESC LIMIT 1').get(sessionId) ?? null);
  }
  function markerCount(sessionId) {
    return q('SELECT COUNT(*) AS c FROM markers WHERE session_id = ? AND deleted = 0').get(sessionId).c;
  }

  // ---------- sync ----------
  const KINDS = ['sessions', 'buttons', 'markers'];
  // Pagineer per soort, maar houd de seq-grens consistent: als een soort is afgekapt, mag de
  // cursor niet voorbij de laatst meegestuurde rij van die soort springen.
  function page(where, args, limit) {
    const out = {};
    let cap = Infinity;
    for (const k of KINDS) {
      out[k] = q(`SELECT * FROM ${k} WHERE ${where} ORDER BY seq LIMIT ?`).all(...args, limit);
      if (out[k].length >= limit) cap = Math.min(cap, out[k][out[k].length - 1].seq);
    }
    let maxSeq = 0;
    for (const k of KINDS) {
      out[k] = out[k].filter((r) => r.seq <= cap);
      for (const r of out[k]) maxSeq = Math.max(maxSeq, r.seq);
      out[k] = out[k].map(clean);
    }
    out.maxSeq = maxSeq;
    return out;
  }
  function changesSince(since, limit = 2000) {
    const out = page('seq > ?', [since], limit);
    out.maxSeq = Math.max(out.maxSeq, since);
    return out;
  }
  function dirtyChanges(limit = 2000) {
    return page('dirty = 1', [], limit);
  }
  function markPushed(maxSeq) {
    for (const k of KINDS) q(`UPDATE ${k} SET dirty = 0 WHERE dirty = 1 AND seq <= ?`).run(maxSeq);
  }
  function unsyncedCount() {
    return KINDS.reduce((n, k) => n + q(`SELECT COUNT(*) AS c FROM ${k} WHERE dirty = 1`).get().c, 0);
  }
  function applyRemote(kind, raw) {
    if (!KINDS.includes(kind)) throw fail('bad_kind');
    const rec = normalize(kind, raw);
    const cur = get(kind, rec.id);
    if (cur) {
      if (rec.updated_at < cur.updated_at) return 'skipped';
      if (rec.updated_at === cur.updated_at && canon(kind, rec) <= canon(kind, cur)) return 'skipped';
    }
    write(kind, rec, false);
    return 'applied';
  }
  function applyRemoteBatch(changes) {
    return tx(() => {
      const res = { applied: 0, skipped: 0 };
      for (const k of KINDS) for (const r of changes[k] || []) res[applyRemote(k, r)] += 1;
      return res;
    });
  }

  if (q('SELECT COUNT(*) AS c FROM buttons').get().c === 0 && origin === 'local' && !getKv('seeded')) {
    tx(() => { for (const [n, c] of DEFAULT_BUTTONS) createButton({ name: n, color: c }); setKv('seeded', 1); });
  }

  return {
    db, getKv, setKv, currentSeq, close: () => db.close(),
    createButton, listButtons, updateButton, reorderButtons, deleteButton, getButton: (id) => { const b = clean(get('buttons', id)); return b && !b.deleted ? b : null; },
    createSession, updateSession, deleteSession, getSession, listSessions, activeSession, activateSession, startSession, stopSession,
    addMarker, placeFromButton, listMarkers, getMarker, updateMarker, deleteMarker, undoLast, lastMarker, markerCount,
    changesSince, dirtyChanges, markPushed, unsyncedCount, applyRemote, applyRemoteBatch,
    backupTo: (file) => db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`),
  };
}
