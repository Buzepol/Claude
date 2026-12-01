// API-client: werkt onder / (lokaal) en /markers/ (online), met of zonder mod_rewrite.
export class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export class OfflineError extends Error {
  constructor() { super('offline'); this.code = 'offline'; }
}

let mode = 'rewrite'; // of 'php' → api.php?__path=/api/...

function url(path) {
  if (mode === 'php') {
    const [p, q] = path.split('?');
    return `api.php?__path=/api/${p}${q ? '&' + q : ''}`;
  }
  return `api/${path}`;
}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(url(path), {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new OfflineError();
  }
  let j = null;
  try { j = await res.json(); } catch { /* geen JSON */ }
  if (!j) {
    if (res.status >= 500 || res.status === 0) throw new OfflineError();
    throw new ApiError(res.status, `http_${res.status}`);
  }
  if (!j.ok) throw new ApiError(res.status, j.error || 'error');
  return j;
}

// Detecteer de API-vorm bij het opstarten.
export async function detect() {
  try {
    return await api('GET', 'info');
  } catch (e) {
    if (e instanceof ApiError && e.code.startsWith('http_')) {
      mode = 'php';
      return api('GET', 'info');
    }
    throw e;
  }
}

export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const patch = (p, b = {}) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);

const MESSAGES = {
  bad_key: 'Ongeldige API-key.',
  unknown_button: 'Deze knop bestaat niet (meer).',
  inactive_button: 'Deze knop staat uit.',
  no_active_session: 'Er is geen actieve sessie. Start eerst een sessie.',
  login_required: 'Log eerst in.',
  admin_required: 'Hiervoor heb je het admin-wachtwoord nodig.',
  bad_credentials: 'Onjuist wachtwoord of PIN.',
  rate_limited: 'Te veel pogingen. Wacht even.',
  bad_fps: 'Kies een geldige framerate.',
  bad_drop_frame: 'Drop-frame kan alleen bij 29,97 of 59,94 fps.',
  bad_tc: 'Timecode moet de vorm UU:MM:SS:FF hebben.',
  bad_color: 'Ongeldige kleur.',
  password_too_short: 'Het wachtwoord moet minstens 8 tekens hebben.',
  bad_pin: 'De PIN moet uit 4 tot 8 cijfers bestaan.',
  bad_url: 'Ongeldige URL.',
  read_only_online: 'Online pas je dit aan in config.php.',
  sync_disabled: 'Sync staat uit of is niet ingesteld.',
  not_found: 'Niet gevonden.',
  offline: 'Geen verbinding met de server.',
};
export const message = (e) => MESSAGES[e?.code] || `Fout: ${e?.code || e?.message || e}`;
