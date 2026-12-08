// Veldbeschrijving per tabel: gebruikt voor validatie, sync en de LWW-tie-break.
export const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
export const COLORS = ['green', 'red', 'purple', 'orange', 'yellow', 'white', 'blue', 'cyan'];

export const FIELDS = {
  sessions: ['id', 'name', 'date', 'fps', 'drop_frame', 'offset_ms', 'clip_start_tc', 'clip_filename', 'clip_path', 'clip_duration_tc', 'status', 'origin', 'created_at', 'updated_at', 'deleted'],
  buttons: ['id', 'name', 'color', 'default_note', 'sort_order', 'active', 'created_at', 'updated_at', 'deleted'],
  markers: ['id', 'session_id', 'ts_ms', 'button_id', 'name', 'color', 'note', 'source', 'delayed', 'client_ts_ms', 'created_at', 'updated_at', 'deleted'],
};

const INT = new Set(['drop_frame', 'offset_ms', 'created_at', 'updated_at', 'deleted', 'sort_order', 'active', 'ts_ms', 'delayed']);

export function fail(code, status = 400) {
  const e = new Error(code);
  e.code = code;
  e.status = status;
  return e;
}

// Normaliseer een record naar exact de kolommen en types van de tabel.
export function normalize(kind, rec) {
  const f = FIELDS[kind];
  if (!f) throw fail('bad_kind');
  const out = {};
  for (const k of f) {
    let v = rec[k];
    if (k === 'client_ts_ms') v = v === null || v === undefined || v === '' ? null : Math.trunc(Number(v));
    else if (k === 'fps') v = Number(v);
    else if (INT.has(k)) v = Math.trunc(Number(v) || 0);
    else v = v === null || v === undefined ? '' : String(v);
    out[k] = v;
  }
  if (!out.id) throw fail('bad_id');
  return out;
}

// Deterministische vergelijkingsstring (identiek in PHP: zie online/lib/db.php canon()).
export function canon(kind, rec) {
  return FIELDS[kind].map((k) => (rec[k] === null || rec[k] === undefined ? '' : String(rec[k]))).join('\u0001');
}

const TC_RE = /^\d{2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2}$/;

export function validateSession(s) {
  if (!FPS.includes(Number(s.fps))) throw fail('bad_fps');
  if (Number(s.drop_frame) && ![29.97, 59.94].includes(Number(s.fps))) throw fail('bad_drop_frame');
  if (s.clip_start_tc && !TC_RE.test(s.clip_start_tc)) throw fail('bad_tc');
  if (s.clip_duration_tc && !TC_RE.test(s.clip_duration_tc)) throw fail('bad_tc');
  if (!['active', 'closed'].includes(s.status)) throw fail('bad_status');
  if (String(s.name).length > 200) throw fail('too_long');
}

export function validateColor(c) {
  if (!COLORS.includes(c)) throw fail('bad_color');
}
