import { h, toast, download, slug, COLOR_HEX, COLOR_NL } from '../ui.js';
import { get, message } from '../api.js';
import { go } from '../app.js';
import { computeRows, clipStartProblem, toCsv, toPremiereCsv, toXmeml, toEdl } from '../lib/export.js';

export async function render(view, { args, state }) {
  const { sessions, active } = await get('sessions');
  view.append(h('h1', {}, 'Export'));
  if (!sessions.length) {
    view.append(h('div', { class: 'panel' }, h('p', {}, 'Nog geen sessies om te exporteren.')));
    return;
  }
  const id = args[0] || active?.id || sessions[0].id;
  const pick = h('select', { onchange: (e) => go(`#/export/${e.target.value}`) },
    sessions.map((s) => h('option', { value: s.id, selected: s.id === id }, `${s.name} (${s.date}, ${s.marker_count} markers)`)));
  view.append(h('div', { class: 'panel' }, h('label', {}, 'Sessie', pick)));
  let data;
  try { data = await get(`sessions/${id}/markers`); } catch (e) { view.append(h('p', {}, message(e))); return; }
  showExport(view, data.session, data.markers, state.info.timezone);
}

export function showExport(view, session, markers, timeZone) {
  const rows = computeRows(session, markers, { timeZone });
  const oor = rows.filter((r) => r.outOfRange).length;
  const base = `${slug(session.name)}-${session.date || 'sessie'}`;
  const startProblem = clipStartProblem(session);
  const hasPath = !!session.clip_path;
  const xmlClip = ['Premiere XML (met clip)', `${base}.xml`, () => toXmeml(session, rows, { markersOnly: false }), 'application/xml'];
  const xmlOnly = ['Premiere XML (alleen markers)', `${base}-markers.xml`, () => toXmeml(session, rows, { markersOnly: true }), 'application/xml'];
  // [label, bestandsnaam, maker, type, primair]
  const files = [
    ['Premiere markers (CSV)', `${base}-premiere.csv`, () => toPremiereCsv(session, rows), 'text/csv', true],
    // Zonder volledig pad naar de opname is "alleen markers" de veilige standaard (geen koppelvenster).
    ...(hasPath ? [[...xmlClip, true], [...xmlOnly, false]] : [[...xmlOnly, true], [...xmlClip, false]]),
    ['CSV (Excel/Numbers)', `${base}.csv`, () => toCsv(session, rows), 'text/csv', false],
    ['DaVinci Resolve (EDL)', `${base}.edl`, () => toEdl(session, rows), 'text/plain', false],
  ];
  view.append(h('div', { class: 'panel' },
    h('h2', {}, 'Downloaden'),
    startProblem ? h('div', { class: 'banner warn' },
      startProblem === 'missing'
        ? 'Er is geen clip-start-timecode ingesteld. Vul die in bij de sessie, anders kunnen markers niet op de juiste plek in de clip staan.'
        : `De clip-start-timecode "${session.clip_start_tc}" is ongeldig voor ${session.fps} fps${Number(session.drop_frame) ? ' DF' : ''}. De XML en EDL bevatten zo geen markers. Pas hem aan bij de sessie.`,
      ' ', h('a', { href: `#/sessies/${session.id}` }, 'Sessie bewerken')) : null,
    oor ? h('div', { class: 'banner warn' }, `${oor} marker(s) vallen buiten de clip. Ze staan wel in de CSV, maar niet in de XML/EDL.`) : null,
    h('div', { class: 'actions' }, files.map(([label, name, make, type, primary]) => h('button', {
      class: primary ? 'btn primary' : 'btn', onclick: () => { try { download(name, make(), type); } catch (e) { toast(String(e.message || e), { error: true }); } },
    }, label))),
    !hasPath ? h('p', { class: 'muted' }, 'Tip: vul bij de sessie het volledige pad naar de opname in, dan wijst de XML met clip direct naar je bestand en hoeft Premiere niets te koppelen. ',
      h('a', { href: `#/sessies/${session.id}` }, 'Sessie bewerken')) : null,
    h('details', { style: { marginTop: '12px' } }, h('summary', {}, 'Zo importeer je in Premiere Pro'),
      h('p', {}, h('strong', {}, 'Markers (CSV): '), 'open je opname (clip) of reeks, ga naar het Markers-paneel en importeer daar het CSV-bestand. De tijden zijn de echte timecode (TOD, incl. offset), zoals de camera die in de opname schrijft.'),
      h('p', {}, h('strong', {}, 'XML: '), 'Bestand › Importeren… en kies het .xml-bestand. Premiere maakt een reeks die begint op de clip-start; de markers staan op de tijdlijn van die reeks',
        hasPath ? ' en op de clip, die direct naar je opname wijst.' : '. Bij "met clip" zonder pad vraagt Premiere om de opname te koppelen.'),
      h('p', { class: 'muted' }, 'De kleur staat tussen [haken] in de opmerking: Premiere neemt markerkleuren niet over uit XML of CSV.'))));

  view.append(h('div', { class: 'panel table-wrap' },
    h('h2', {}, `Voorbeeld (${rows.length} markers)`),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', { class: 'num' }, '#'), h('th', {}, 'TOD'), h('th', {}, 'Clip-TC'), h('th', { class: 'num' }, 'Frame'), h('th', {}, 'Naam'), h('th', {}, 'Notitie'), h('th', {}, 'Bron'))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.outOfRange ? 'oor' : '' },
        h('td', { class: 'num' }, r.n),
        h('td', { class: 'tc' }, r.todTc),
        h('td', { class: 'tc' }, r.clipTc ?? '—', r.outOfRange ? ' (buiten clip)' : ''),
        h('td', { class: 'num' }, r.frame ?? '—'),
        h('td', {}, h('span', { style: { color: COLOR_HEX[r.color] }, title: COLOR_NL[r.color] }, '● '), r.name),
        h('td', {}, r.note),
        h('td', {}, r.source, r.delayed ? h('span', { class: 'badge warn' }, ' vertraagd') : null)))))));
}
