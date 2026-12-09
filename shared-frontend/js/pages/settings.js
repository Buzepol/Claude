import { h, toast, copy } from '../ui.js';
import { get, post, patch, message } from '../api.js';
import { refreshInfo, go, setSync } from '../app.js';

export async function render(view, { state }) {
  const isAdmin = state.auth?.kind === 'admin';
  const online = state.info.instance === 'online';
  view.append(h('h1', {}, 'Instellingen'));

  // ---------- dit apparaat ----------
  const devName = h('input', { value: state.auth?.deviceName || '', maxlength: 40 });
  view.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try { await patch('device', { deviceName: devName.value }); await refreshInfo(); toast('Naam opgeslagen'); } catch (err) { toast(message(err), { error: true }); }
    },
  }, h('h2', {}, 'Dit apparaat'),
  h('p', { class: 'muted' }, `Ingelogd als ${state.auth?.kind === 'admin' ? 'admin' : 'apparaat'}${state.auth?.implicit ? ' (deze Mac, zonder PIN)' : ''}.`),
  h('label', {}, 'Naam (bron van markers)', devName),
  h('div', { class: 'actions' },
    h('button', { class: 'btn', type: 'submit' }, 'Naam opslaan'),
    !isAdmin ? h('a', { class: 'btn primary', href: '#/login' }, 'Inloggen als admin') : null,
    state.auth?.implicit ? null : h('button', { class: 'btn', type: 'button', onclick: async () => { await post('logout'); await refreshInfo(); go('#/login'); } }, 'Uitloggen'))));

  if (!isAdmin) return;
  const { settings } = await get('settings');
  const ro = online;

  // ---------- geheimen ----------
  const secretRow = (label, value, what, warn) => h('div', { class: 'kv', style: { marginBottom: '8px' } },
    h('span', { class: 'muted' }, label), h('code', {}, value || '—'),
    h('div', { class: 'actions', style: { marginTop: 0 } },
      h('button', { class: 'btn small', type: 'button', onclick: () => copy(value) }, 'Kopieer'),
      ro ? null : h('button', {
        class: 'btn small danger', type: 'button',
        onclick: async () => {
          if (!window.confirm(warn)) return;
          try { await post('settings/regenerate', { what }); location.reload(); } catch (e) { toast(message(e), { error: true }); }
        },
      }, 'Vernieuwen')));
  view.append(h('div', { class: 'panel' }, h('h2', {}, 'Sleutels'),
    ro ? h('p', { class: 'muted' }, 'Online pas je deze waarden aan in config.php.') : null,
    secretRow('API-key (Companion)', settings.apiKey, 'apiKey', 'Nieuwe API-key maken? Alle Companion-knoppen werken pas weer nadat je hun URL opnieuw hebt gekopieerd.'),
    secretRow('PIN (telefoon/tablet)', settings.pin, 'pin', 'Nieuwe PIN maken? Al ingelogde apparaten blijven ingelogd.'),
    secretRow('Sync-token', settings.sync.token, 'syncToken', 'Nieuw sync-token maken? Zet het daarna ook in config.php van de online instance, anders stopt de sync.')));

  if (ro) return;

  // ---------- algemeen ----------
  const pin = h('input', { value: settings.pin, inputmode: 'numeric', pattern: '[0-9]{4,8}' });
  const skip = h('input', { type: 'checkbox', checked: settings.localhostSkipsPin });
  const tz = h('input', { value: settings.timezone });
  view.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try { await patch('settings', { pin: pin.value, localhostSkipsPin: skip.checked, timezone: tz.value }); toast('Opgeslagen'); } catch (err) { toast(message(err), { error: true }); }
    },
  }, h('h2', {}, 'Toegang'),
  h('div', { class: 'row' }, h('label', {}, 'PIN (4–8 cijfers)', pin), h('label', {}, 'Tijdzone', tz)),
  h('label', {}, skip, ' Deze Mac (localhost) hoeft geen PIN in te voeren'),
  h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Opslaan'))));

  // ---------- sync ----------
  const en = h('input', { type: 'checkbox', checked: settings.sync.enabled });
  const url = h('input', { type: 'url', value: settings.sync.url, placeholder: 'https://tools.buzepol.nl/markers' });
  const token = h('input', { value: settings.sync.token, placeholder: 'zelfde als sync_token in config.php' });
  const interval = h('input', { type: 'number', min: 5, max: 3600, value: settings.sync.intervalSec });
  const statusEl = h('p', { class: 'muted' });
  const showStatus = async () => {
    const { sync } = await get('sync/status');
    setSync(sync);
    statusEl.textContent = !sync.enabled ? 'Sync staat uit.'
      : `${sync.online ? 'Verbonden' : 'Niet verbonden'} · laatste sync: ${sync.lastSyncAt ? new Date(sync.lastSyncAt).toLocaleString('nl-NL') : 'nog nooit'} · niet-gesynct: ${sync.unsynced}${sync.lastError ? ` · fout: ${sync.lastError}` : ''}`;
  };
  view.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await patch('settings', { sync: { enabled: en.checked, url: url.value, token: token.value, intervalSec: Number(interval.value) } });
        toast('Sync-instellingen opgeslagen');
        showStatus();
      } catch (err) { toast(message(err), { error: true }); }
    },
  }, h('h2', {}, 'Synchronisatie met online'),
  h('label', {}, en, ' Sync aan'),
  h('label', {}, 'Online adres', url),
  h('div', { class: 'row' }, h('label', {}, 'Sync-token', token), h('label', {}, 'Interval (seconden)', interval)),
  statusEl,
  h('div', { class: 'actions' },
    h('button', { class: 'btn primary', type: 'submit' }, 'Opslaan'),
    h('button', {
      class: 'btn', type: 'button',
      onclick: async () => {
        try { const r = await post('sync/now'); toast(r.result.ok ? `Gesynct: ${r.result.pushed} verstuurd, ${r.result.applied} ontvangen` : `Sync mislukt: ${r.result.error}`, { error: !r.result.ok }); } catch (err) { toast(message(err), { error: true }); }
        showStatus();
      },
    }, 'Sync nu'))));
  showStatus();

  // ---------- wachtwoord ----------
  const cur = h('input', { type: 'password', autocomplete: 'current-password' });
  const nw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  view.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try { await post('settings/password', { current: cur.value, password: nw.value }); cur.value = ''; nw.value = ''; toast('Wachtwoord gewijzigd. Andere apparaten moeten opnieuw inloggen.'); } catch (err) { toast(message(err), { error: true }); }
    },
  }, h('h2', {}, 'Admin-wachtwoord wijzigen'),
  h('div', { class: 'row' }, h('label', {}, 'Huidig wachtwoord', cur), h('label', {}, 'Nieuw wachtwoord (min. 8)', nw)),
  h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Wachtwoord wijzigen'))));

  // ---------- server stoppen (alleen op deze Mac) ----------
  if (state.info.localhost) {
    view.append(h('div', { class: 'panel' }, h('h2', {}, 'Server'),
      h('p', { class: 'muted' }, 'Stopt de Marker Logger op deze Mac. Companion en telefoons kunnen dan geen markers meer plaatsen tot je Buzepol Markers.app opnieuw opent.'),
      h('div', { class: 'actions' }, h('button', {
        class: 'btn danger', type: 'button',
        onclick: async () => {
          if (!window.confirm('Server stoppen? Er kunnen dan geen markers meer geplaatst worden.')) return;
          try { await post('shutdown'); toast('Server gestopt. Open Buzepol Markers.app om opnieuw te starten.', { ms: 10000 }); } catch (err) { toast(message(err), { error: true }); }
        },
      }, 'Server stoppen'))));
  }
}
