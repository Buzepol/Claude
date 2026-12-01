// App-shell: router, login-status, sync-indicator, verbindingsbanner.
import { detect, get, OfflineError } from './api.js';
import { h, $ } from './ui.js';
import { syncClock } from './clock.js';
import * as queue from './queue.js';

export const state = { info: null, auth: null, online: true, lastSync: null };

const PAGES = {
  live: () => import('./pages/live.js'),
  sessies: () => import('./pages/sessions.js'),
  knoppen: () => import('./pages/buttons.js'),
  export: () => import('./pages/export.js'),
  instellingen: () => import('./pages/settings.js'),
  test: () => import('./pages/test.js'),
  login: () => import('./pages/login.js'),
};

let current = null;

export function go(hash) { location.hash = hash; }

function parseHash() {
  const [, page = 'live', ...rest] = (location.hash || '#/live').split('/');
  return { page: PAGES[page] ? page : 'live', args: rest.map(decodeURIComponent) };
}

async function route() {
  const { page, args } = parseHash();
  if (!state.auth && page !== 'login') return go('#/login');
  current?.destroy?.();
  current = null;
  document.querySelectorAll('#nav a').forEach((a) => a.setAttribute('aria-current', a.getAttribute('href') === `#/${page}` ? 'page' : 'false'));
  const view = $('#view');
  view.replaceChildren();
  try {
    const mod = await PAGES[page]();
    current = (await mod.render(view, { args, state })) || null;
  } catch (e) {
    view.append(h('div', { class: 'panel' }, h('h2', {}, 'Deze pagina kon niet laden'), h('p', { class: 'muted' }, String(e.message || e))));
  }
}

export async function refreshInfo() {
  state.info = await detect();
  state.auth = state.info.auth;
  $('#instance').textContent = state.info.instance === 'online' ? 'online' : 'lokaal';
  return state.info;
}

export function setConnection(ok) {
  if (state.online === ok) return;
  state.online = ok;
  renderBanner();
  if (ok) queue.flush().then(renderBanner);
}

export async function renderBanner() {
  const n = await queue.count();
  const b = $('#banners');
  b.replaceChildren();
  if (!state.online) {
    b.append(h('div', { class: 'banner', role: 'alert' },
      h('strong', {}, 'Geen verbinding met de server. '),
      'Tikken op knoppen worden in deze browser bewaard met de tijd van dit apparaat en later verstuurd (gemarkeerd als "vertraagd").',
      n ? ` In de wachtrij: ${n}.` : ''));
  } else if (n) {
    b.append(h('div', { class: 'banner warn' }, `${n} marker(s) wachten nog op verzending…`));
  }
}

export function setSync(sync) {
  const el = $('#sync');
  const dot = el.querySelector('.dot');
  const txt = el.querySelector('span:last-child');
  if (state.info?.instance === 'online') {
    dot.className = 'dot ok';
    txt.textContent = 'online';
    return;
  }
  if (!sync || !sync.enabled) {
    dot.className = 'dot';
    txt.textContent = 'sync uit';
  } else if (sync.online) {
    dot.className = sync.unsynced ? 'dot warn' : 'dot ok';
    txt.textContent = sync.unsynced ? `${sync.unsynced} te syncen` : 'gesynct';
  } else {
    dot.className = 'dot bad';
    txt.textContent = `offline${sync.unsynced ? ` · ${sync.unsynced} wachtend` : ''}`;
  }
  el.title = sync?.lastSyncAt ? `Laatste sync: ${new Date(sync.lastSyncAt).toLocaleTimeString('nl-NL')}${sync.lastError ? ` — fout: ${sync.lastError}` : ''}` : (sync?.lastError ? `Fout: ${sync.lastError}` : 'Nog niet gesynct');
}

// Achtergrond: verbinding en sync-status bijhouden als de live-pagina dat niet al doet.
let bgTimer;
function background() {
  clearInterval(bgTimer);
  bgTimer = setInterval(async () => {
    if (parseHash().page === 'live' || !state.auth) return;
    try {
      const { sync } = await get('sync/status');
      setConnection(true);
      setSync(sync);
    } catch (e) {
      if (e instanceof OfflineError) setConnection(false);
    }
  }, 5000);
}

async function boot() {
  try {
    await refreshInfo();
  } catch {
    $('#view').append(h('div', { class: 'panel' }, h('h2', {}, 'Server niet bereikbaar'),
      h('p', {}, 'Controleer of de Marker Logger draait (start.command) en herlaad deze pagina.')));
    return;
  }
  syncClock();
  setInterval(syncClock, 60000);
  window.addEventListener('hashchange', route);
  window.addEventListener('online', () => queue.flush().then(renderBanner));
  background();
  renderBanner();
  route();
}

boot();
