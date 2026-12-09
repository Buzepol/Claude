import { h, toast, keyStyle, COLOR_HEX, COLOR_NL, COLORS } from '../ui.js';
import { get, post, patch, del, message, OfflineError } from '../api.js';
import { serverNow, clockSkew, todTc, clipTc } from '../clock.js';
import { setConnection, setSync, renderBanner } from '../app.js';
import { FPS_LIST } from '../lib/tc.js';
import { qrSvg } from '../lib/qr.js';
import * as queue from '../queue.js';

export function render(view, { state }) {
  const tz = state.info.timezone;
  let data = { session: null, markers: [], buttons: [], sync: null };
  let editing = false;
  let stopped = false;
  let pollTimer; let raf;

  const clockEl = h('div', { class: 'clock', 'aria-live': 'off' }, '--:--:--:--');
  const clipEl = h('div', { class: 'clock-sub' }, '—');
  const sessionLine = h('div', { class: 'session-line' });
  const keysEl = h('div', { class: 'keys' });
  const listEl = h('ul', { class: 'markers' });
  const countEl = h('span', { class: 'muted' });
  const sidePanel = h('div');
  const extraPanel = h('div', { class: 'live-extra' });

  view.append(
    sessionLine,
    h('div', { class: 'clock-panel' },
      h('div', {}, h('div', { class: 'clock-cap' }, 'Tijd van de dag (TOD) incl. offset'), clockEl),
      h('div', {}, h('div', { class: 'clock-cap' }, 'Positie in clip'), clipEl)),
    h('div', { class: 'live' },
      h('section', {}, keysEl, sidePanel),
      h('section', { class: 'panel' },
        h('div', { class: 'row', style: { alignItems: 'center', marginBottom: '6px' } },
          h('h2', { style: { margin: 0 } }, 'Markers ', countEl),
          h('div', { style: { flex: '0 0 auto' } },
            h('button', { class: 'btn small', onclick: undo, title: 'Laatste marker verwijderen' }, 'Ongedaan maken'))),
        listEl)),
    extraPanel,
  );

  // ---------- klok ----------
  const tick = () => {
    const now = serverNow();
    const s = data.session || { fps: 25, drop_frame: 0, offset_ms: 0 };
    clockEl.textContent = todTc(now, s, tz).tc;
    clipEl.textContent = data.session ? (clipTc(now, s, tz) ?? 'geen clip-start ingesteld') : '—';
    raf = requestAnimationFrame(tick);
  };
  tick();

  // ---------- tikken ----------
  async function tap(b, el) {
    el?.classList.remove('hit');
    void el?.offsetWidth;
    el?.classList.add('hit');
    if (navigator.vibrate) navigator.vibrate(15);
    const clientTs = Date.now();
    const sessionId = data.session?.id;
    if (!sessionId) return toast('Start eerst een sessie.', { error: true });
    try {
      const { marker } = await post('markers', { buttonId: b.id, sessionId });
      data.markers.push(marker);
      drawList();
    } catch (e) {
      if (e instanceof OfflineError) {
        await queue.enqueue({ buttonId: b.id, sessionId, clientTs, tsEstimate: clientTs + clockSkew() });
        setConnection(false);
        renderBanner();
        toast(`"${b.name}" bewaard in wachtrij`);
      } else toast(message(e), { error: true });
    }
  }

  async function undo() {
    try {
      const r = await post('undo');
      toast(r.undone ? `"${r.undone.name}" verwijderd` : 'Niets om ongedaan te maken');
      poll();
    } catch (e) { toast(message(e), { error: true }); }
  }

  const onKey = (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    let idx = -1;
    if (e.code === 'Space') idx = 0;
    else if (/^[1-9]$/.test(e.key)) idx = Number(e.key) - 1;
    if (idx < 0 || !data.buttons[idx]) return;
    e.preventDefault();
    tap(data.buttons[idx], keysEl.children[idx]);
  };
  document.addEventListener('keydown', onKey);

  // ---------- tekenen ----------
  let lastKeysSig = '';
  function drawKeys() {
    const sig = JSON.stringify(data.buttons.map((b) => [b.id, b.name, b.color]));
    if (sig === lastKeysSig) return;
    lastKeysSig = sig;
    keysEl.replaceChildren(...data.buttons.map((b, i) => h('button', {
      class: 'key', style: keyStyle(b.color), onclick: (e) => tap(b, e.currentTarget), 'aria-label': `Marker: ${b.name}`,
    }, i < 9 ? h('span', { class: 'kbd' }, i === 0 ? '␣ 1' : String(i + 1)) : null, b.name)));
    if (!data.buttons.length) keysEl.append(h('p', { class: 'muted' }, 'Nog geen actieve knoppen. Maak ze aan onder Knoppen.'));
  }

  function drawSession() {
    const s = data.session;
    sessionLine.replaceChildren();
    if (s) {
      sessionLine.append(
        h('span', { class: 'tally' }, 'REC'),
        h('strong', {}, s.name),
        h('span', { class: 'muted' }, `${String(s.fps).replace('.', ',')} fps${s.drop_frame ? ' DF' : ''}${s.offset_ms ? ` · offset ${s.offset_ms} ms` : ''}`),
        h('a', { href: `#/sessies/${s.id}`, class: 'btn small' }, 'Bewerken'),
        h('button', { class: 'btn small', onclick: stopSession }, 'Stop sessie'),
      );
    } else {
      sessionLine.append(h('span', { class: 'tally off' }, 'Geen actieve sessie'));
    }
    drawSide();
  }

  async function stopSession() {
    if (!window.confirm('Sessie stoppen? Nieuwe markers zijn dan pas weer mogelijk na het starten van een sessie.')) return;
    try { await post('sessions/stop'); poll(); } catch (e) { toast(message(e), { error: true }); }
  }

  let sideSig = '';
  function drawSide() {
    const sig = `${!!data.session}|${state.info.needsSetup}`;
    if (sig === sideSig) return;
    sideSig = sig;
    sidePanel.replaceChildren();
    if (!data.session) {
      const name = h('input', { type: 'text', placeholder: 'bijv. Concert zaal 1', maxlength: 200 });
      const fps = h('select', {}, FPS_LIST.map((f) => h('option', { value: f, selected: f === 25 }, String(f).replace('.', ','))));
      const df = h('input', { type: 'checkbox' });
      const start = h('input', { type: 'text', placeholder: 'UU:MM:SS:FF (optioneel)', class: 'tc' });
      sidePanel.append(h('form', {
        class: 'panel', style: { marginTop: '16px' },
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            await post('sessions', { name: name.value, fps: Number(fps.value), drop_frame: df.checked ? 1 : 0, clip_start_tc: start.value.trim(), start: true });
            poll();
          } catch (err) { toast(message(err), { error: true }); }
        },
      }, h('h2', {}, 'Nieuwe sessie starten'),
      h('label', {}, 'Naam', name),
      h('div', { class: 'row' }, h('label', {}, 'Framerate', fps), h('label', {}, 'Clip-start (TOD)', start)),
      h('label', {}, df, ' Drop-frame (alleen 29,97 / 59,94)'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Start sessie'))));
    }
    extraPanel.replaceChildren();
    if (state.info.instance === 'local' && state.info.lan?.length) {
      const url = state.info.lan[0];
      extraPanel.append(h('div', { class: 'panel', style: { marginTop: '16px' } },
        h('h2', {}, 'Telefoon of tablet koppelen'),
        h('div', { class: 'lan' },
          h('div', { class: 'qr', html: qrSvg(url, { scale: 4, margin: 3 }) }),
          h('div', {},
            h('p', {}, 'Scan de code of open op hetzelfde wifi-netwerk:'),
            state.info.lan.map((u) => h('div', { class: 'tc' }, u)),
            h('p', { class: 'muted' }, 'Log daar in met de PIN (te zien onder Instellingen).')))));
    }
    if (state.info.needsSetup) {
      extraPanel.append(h('div', { class: 'panel', style: { marginTop: '16px' } },
        h('p', {}, 'Er is nog geen admin-wachtwoord ingesteld. Dat heb je nodig om knoppen te beheren.'),
        h('a', { class: 'btn primary', href: '#/login' }, 'Wachtwoord instellen')));
    }
  }

  function drawList() {
    if (editing) return;
    const s = data.session;
    const list = data.markers.slice().sort((a, b) => b.ts_ms - a.ts_ms);
    countEl.textContent = `(${list.length})`;
    listEl.replaceChildren(...list.map((m) => markerRow(m, s)));
    if (!list.length) listEl.append(h('li', { class: 'muted', style: { padding: '10px 0' } }, s ? 'Nog geen markers in deze sessie.' : 'Start een sessie om markers te plaatsen.'));
  }

  function markerRow(m, s) {
    const save = async (p) => {
      try { Object.assign(m, (await patch(`markers/${m.id}`, p)).marker); } catch (e) { toast(message(e), { error: true }); }
    };
    const field = (cls, key, placeholder) => h('input', {
      class: cls, value: m[key] || '', placeholder, maxlength: key === 'name' ? 120 : 2000, 'aria-label': key === 'name' ? 'Naam' : 'Notitie',
      onfocus: () => { editing = true; },
      onblur: async (e) => { editing = false; if (e.target.value !== (m[key] || '')) await save({ [key]: e.target.value }); },
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = m[key] || ''; e.target.blur(); } },
    });
    const color = h('select', {
      class: 'color-select', 'aria-label': 'Kleur', onfocus: () => { editing = true; },
      onchange: async (e) => { editing = false; await save({ color: e.target.value }); drawList(); },
      onblur: () => { editing = false; },
    }, COLORS.map((c) => h('option', { value: c, selected: c === m.color }, COLOR_NL[c])));
    const clip = s ? clipTc(m.ts_ms, s, tz) : null;
    return h('li', { class: 'marker' },
      h('div', { class: 'bar', style: { background: COLOR_HEX[m.color] || '#666' } }),
      h('div', {},
        field('name', 'name', 'Naam'),
        field('note', 'note', 'Notitie toevoegen…'),
        h('div', { class: 'times' }, todTc(m.ts_ms, s, tz).tc, clip ? `  ·  clip ${clip}` : '')),
      h('div', { class: 'side' },
        h('span', { class: 'badge' }, m.source || 'web'),
        m.delayed ? h('span', { class: 'badge warn', title: 'Geplaatst zonder verbinding; tijd van het apparaat gebruikt' }, 'vertraagd') : null,
        color,
        h('button', {
          class: 'btn small danger', 'aria-label': 'Verwijderen',
          onclick: async () => { try { await del(`markers/${m.id}`); data.markers = data.markers.filter((x) => x.id !== m.id); drawList(); } catch (e) { toast(message(e), { error: true }); } },
        }, 'Verwijder')));
  }

  // ---------- polling ----------
  async function poll() {
    clearTimeout(pollTimer);
    if (stopped) return;
    try {
      const r = await get('live');
      setConnection(true);
      if (await queue.count()) queue.flush().then((f) => { if (f.sent || f.failed) { renderBanner(); } });
      data = r;
      setSync(r.sync);
      drawSession();
      drawKeys();
      drawList();
    } catch (e) {
      if (e instanceof OfflineError) setConnection(false);
    }
    if (!stopped) pollTimer = setTimeout(poll, document.hidden ? 5000 : 1000);
  }
  poll();

  return {
    destroy() {
      stopped = true;
      clearTimeout(pollTimer);
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
    },
  };
}
