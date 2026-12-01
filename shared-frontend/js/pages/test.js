// Testpagina: maakt (alleen in de browser) een nep-sessie met markers om de XML in Premiere te controleren.
import { h } from '../ui.js';
import { FPS_LIST } from '../lib/tc.js';
import { showExport } from './export.js';

const NAMES = [['Goed', 'green'], ['Fout', 'red'], ['Highlight', 'yellow'], ['Quote', 'purple'], ['Applaus', 'orange'], ['Notitie', 'blue'], ['Wissel', 'cyan'], ['Check', 'white']];

export function render(view, { state }) {
  const fps = h('select', {}, FPS_LIST.map((f) => h('option', { value: f, selected: f === 25 }, String(f).replace('.', ','))));
  const df = h('input', { type: 'checkbox' });
  const start = h('input', { class: 'tc', value: '10:00:00:00' });
  const count = h('input', { type: 'number', min: 1, max: 500, value: 20 });
  const out = h('div');
  view.append(h('h1', {}, 'Test-export'),
    h('form', {
      class: 'panel',
      onsubmit: (e) => {
        e.preventDefault();
        const f = Number(fps.value);
        const isDf = df.checked && (f === 29.97 || f === 59.94);
        const tc = start.value.trim().replace(/[;.]/g, ':');
        const [hh, mm, ss] = tc.split(':').map(Number);
        const day = new Date();
        day.setHours(hh || 0, mm || 0, ss || 0, 0);
        const t0 = day.getTime();
        const session = {
          id: 'test', name: `Testsessie ${f} fps${isDf ? ' DF' : ''}`, date: day.toISOString().slice(0, 10), fps: f, drop_frame: isDf ? 1 : 0,
          offset_ms: 0, clip_start_tc: isDf ? tc.replace(/:(\d\d)$/, ';$1') : tc, clip_filename: 'testclip.mov', clip_duration_tc: '',
        };
        const n = Math.max(1, Math.min(500, Number(count.value) || 20));
        const markers = Array.from({ length: n }, (_, i) => {
          const [name, color] = NAMES[i % NAMES.length];
          // elke ~30 s een marker, met een kleine willekeurige afwijking
          const ts = t0 + i * 30000 + Math.round(Math.random() * 2000);
          return { id: `t${i}`, ts_ms: ts, name: `${name} ${i + 1}`, color, note: i === 0 ? 'Eerste marker: & < > " tekens' : '', button_id: 'test', source: 'testpagina', delayed: 0, deleted: 0 };
        });
        out.replaceChildren();
        showExport(out, session, markers, state.info.timezone);
      },
    },
    h('p', { class: 'muted' }, 'Maakt een nep-sessie met markers elke ~30 seconden vanaf de clip-start. Importeer de XML in Premiere op een willekeurige clip (relink) en controleer of de markers op de verwachte timecodes staan. Er wordt niets opgeslagen.'),
    h('div', { class: 'row' }, h('label', {}, 'Framerate', fps), h('label', {}, 'Clip-start', start), h('label', {}, 'Aantal markers', count)),
    h('label', {}, df, ' Drop-frame'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Maak testsessie'))),
    out);
}
