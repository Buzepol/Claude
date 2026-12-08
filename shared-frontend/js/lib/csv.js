const q = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(session, rows) {
  const head = ['nr', 'tod', 'clip_tc', 'frame', 'name', 'note', 'color', 'button', 'source', 'delayed', 'out_of_range'];
  const lines = [head.join(',')];
  for (const r of rows) {
    lines.push([r.n, r.tod, r.clipTc ?? '', r.frame ?? '', r.name, r.note, r.color, r.buttonId, r.source, r.delayed, r.outOfRange ? 1 : 0].map(q).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// Premiere Pro marker-CSV (zelfde formaat als Premiere zelf exporteert; importeren via het Markers-paneel).
// In/Out = echte timecode (TOD, incl. sessie-offset), zoals de camera/recorder die in de clip schrijft.
// Is er een clip-start bekend, dan vallen markers buiten de clip weg; zonder clip-start komen alle markers mee.
export function toPremiereCsv(session, rows) {
  const lines = ['Marker Name,Description,In,Out,Duration,Marker Type'];
  const zero = Number(session.drop_frame) ? '00:00:00;00' : '00:00:00:00';
  for (const r of rows) {
    if (r.outOfRange) continue;
    lines.push([r.name, r.note, r.todTc, r.todTc, zero, 'Comment'].map(q).join(','));
  }
  return '\uFEFF' + lines.join('\n') + '\n';
}
