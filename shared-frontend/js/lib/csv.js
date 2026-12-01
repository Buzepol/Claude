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
