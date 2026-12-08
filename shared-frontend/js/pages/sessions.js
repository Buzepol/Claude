import { h, toast } from '../ui.js';
import { get, post, patch, del, message } from '../api.js';
import { go } from '../app.js';
import { FPS_LIST, isValidTc } from '../lib/tc.js';
import { serverNow, todTc, offsetFromCamera } from '../clock.js';

export async function render(view, { args, state }) {
  if (args[0]) return renderEdit(view, args[0], state);
  const { sessions, active } = await get('sessions');
  const isAdmin = state.auth?.kind === 'admin';
  view.append(h('h1', {}, 'Sessies'));
  if (!sessions.length) {
    view.append(h('div', { class: 'panel' }, h('p', {}, 'Nog geen sessies. Start er een op de Live-pagina.'), h('a', { class: 'btn primary', href: '#/live' }, 'Naar Live')));
    return;
  }
  const rows = sessions.map((s) => {
    const isActive = active?.id === s.id;
    return h('tr', {},
      h('td', {}, isActive ? h('span', { class: 'badge rec' }, 'actief') : null, ' ', h('a', { href: `#/sessies/${s.id}` }, s.name)),
      h('td', {}, s.date),
      h('td', { class: 'num' }, `${String(s.fps).replace('.', ',')}${s.drop_frame ? ' DF' : ''}`),
      h('td', { class: 'num' }, s.marker_count),
      h('td', {}, h('span', { class: 'badge' }, s.origin === 'online' ? 'online' : 'lokaal')),
      h('td', {}, h('div', { class: 'actions', style: { marginTop: 0 } },
        isActive
          ? h('button', { class: 'btn small', onclick: async () => { await post('sessions/stop'); go('#/sessies'); location.reload(); } }, 'Stop')
          : h('button', { class: 'btn small', onclick: async () => { try { await post(`sessions/${s.id}/activate`); go('#/live'); } catch (e) { toast(message(e), { error: true }); } } }, 'Activeren'),
        h('a', { class: 'btn small', href: `#/export/${s.id}` }, 'Exporteren'),
        isAdmin ? h('button', {
          class: 'btn small danger',
          onclick: async () => {
            if (!window.confirm(`Sessie "${s.name}" met ${s.marker_count} markers verwijderen?`)) return;
            try { await del(`sessions/${s.id}`); location.reload(); } catch (e) { toast(message(e), { error: true }); }
          },
        }, 'Verwijder') : null)));
  });
  view.append(h('div', { class: 'panel table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Naam'), h('th', {}, 'Datum'), h('th', { class: 'num' }, 'fps'), h('th', { class: 'num' }, 'Markers'), h('th', {}, 'Bron'), h('th', {}, ''))),
    h('tbody', {}, rows))));
}

async function renderEdit(view, id, state) {
  const tz = state.info.timezone;
  const { session: s } = await get(`sessions/${id}`);
  const f = {
    name: h('input', { value: s.name, maxlength: 200 }),
    date: h('input', { type: 'date', value: s.date }),
    fps: h('select', {}, FPS_LIST.map((x) => h('option', { value: x, selected: Number(s.fps) === x }, String(x).replace('.', ',')))),
    drop_frame: h('input', { type: 'checkbox', checked: !!s.drop_frame }),
    offset_ms: h('input', { type: 'number', step: 1, value: s.offset_ms }),
    clip_start_tc: h('input', { class: 'tc', value: s.clip_start_tc, placeholder: 'UU:MM:SS:FF' }),
    clip_filename: h('input', { value: s.clip_filename, placeholder: 'bijv. A001_C003.mov' }),
    clip_path: h('input', { value: s.clip_path || '', placeholder: '/Volumes/SSD/Opnames/A001_C003.mov' }),
    clip_duration_tc: h('input', { class: 'tc', value: s.clip_duration_tc, placeholder: 'UU:MM:SS:FF (optioneel)' }),
  };
  const current = () => ({
    name: f.name.value, date: f.date.value, fps: Number(f.fps.value), drop_frame: f.drop_frame.checked ? 1 : 0,
    offset_ms: Math.trunc(Number(f.offset_ms.value) || 0), clip_start_tc: f.clip_start_tc.value.trim(),
    clip_filename: f.clip_filename.value.trim(), clip_path: f.clip_path.value.trim().replace(/^file:\/\/(localhost)?/, ''), clip_duration_tc: f.clip_duration_tc.value.trim(),
  });

  view.append(
    h('h1', {}, s.name),
    h('form', {
      class: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        const p = current();
        for (const k of ['clip_start_tc', 'clip_duration_tc']) {
          if (p[k] && !isValidTc(p[k], p.fps, p.drop_frame)) return toast(`Ongeldige timecode bij ${k === 'clip_start_tc' ? 'clip-start' : 'duur'} voor ${p.fps} fps.`, { error: true });
        }
        try { await patch(`sessions/${id}`, p); toast('Sessie opgeslagen'); } catch (err) { toast(message(err), { error: true }); }
      },
    },
    h('div', { class: 'row' }, h('label', {}, 'Naam', f.name), h('label', {}, 'Datum', f.date)),
    h('div', { class: 'row' }, h('label', {}, 'Framerate', f.fps), h('label', {}, 'Klok-offset (ms)', f.offset_ms)),
    h('label', {}, f.drop_frame, ' Drop-frame (29,97 / 59,94)'),
    h('div', { class: 'row' }, h('label', {}, 'Clip-start timecode (TOD van de recorder)', f.clip_start_tc), h('label', {}, 'Clip-duur', f.clip_duration_tc)),
    h('label', {}, 'Bestandsnaam van de opname', f.clip_filename),
    h('label', {}, 'Volledig pad naar de opname (optioneel; in Finder: selecteer het bestand en druk Option+Cmd+C)', f.clip_path),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Opslaan'), h('a', { class: 'btn', href: `#/export/${id}` }, 'Exporteren'))),
    calibration(s, tz, f, current),
  );
}

// Kalibratie: lees op het moment van de klik de servertijd af, en typ wat de camera/recorder op dat moment toonde.
function calibration(s, tz, f, current) {
  const big = h('div', { class: 'big-clock' });
  let raf;
  const tick = () => {
    if (!big.isConnected) return cancelAnimationFrame(raf);
    big.textContent = todTc(serverNow(), { ...current(), offset_ms: 0 }, tz).tc;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  let captured = null;
  const capEl = h('div', { class: 'tc muted' }, 'Nog niets vastgelegd');
  const cam = h('input', { class: 'tc', placeholder: 'Camera-TC op dat moment, bijv. 10:15:30:12' });
  const result = h('p', {});
  return h('div', { class: 'panel' },
    h('h2', {}, 'Klok kalibreren'),
    h('p', { class: 'muted' }, 'Houd de camera- of recorderdisplay naast dit scherm. Klik op "Vastleggen" en typ precies de timecode die de camera op dat moment liet zien. De offset wordt dan berekend.'),
    h('div', { class: 'clock-cap' }, 'Serverklok (zonder offset)'),
    big,
    h('div', { class: 'actions' }, h('button', {
      class: 'btn', type: 'button',
      onclick: () => { captured = serverNow(); capEl.textContent = `Vastgelegd: ${todTc(captured, { ...current(), offset_ms: 0 }, tz).tc}`; cam.focus(); },
    }, 'Vastleggen')),
    capEl,
    h('label', {}, 'Camera-timecode', cam),
    h('div', { class: 'actions' }, h('button', {
      class: 'btn primary', type: 'button',
      onclick: () => {
        const p = current();
        if (!captured) return toast('Klik eerst op Vastleggen.', { error: true });
        if (!isValidTc(cam.value.trim(), p.fps, p.drop_frame)) return toast('Ongeldige timecode.', { error: true });
        const off = offsetFromCamera(cam.value.trim(), captured, p, tz);
        f.offset_ms.value = off;
        result.textContent = `Offset: ${off} ms. Klik op Opslaan om hem te bewaren.`;
      },
    }, 'Offset berekenen')),
    result);
}
