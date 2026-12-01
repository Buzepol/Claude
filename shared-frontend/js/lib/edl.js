// CMX3600-EDL met DaVinci Resolve-markerregels (Timeline > Import > Timeline Markers from EDL).
import { tcToFrames, framesToTc, fpsInfo } from './tc.js';

export const RESOLVE_COLORS = {
  green: 'Green', red: 'Red', purple: 'Purple', orange: 'Sand', yellow: 'Yellow', white: 'Cream', blue: 'Blue', cyan: 'Cyan',
};

const clean = (s) => String(s ?? '').replace(/[\r\n|]+/g, ' ').trim();

export function toEdl(session, rows) {
  const fps = Number(session.fps) || 25;
  const df = !!Number(session.drop_frame) && fpsInfo(fps).dfAllowed;
  let startF = 0;
  try { startF = tcToFrames(session.clip_start_tc || '00:00:00:00', fps, df); } catch { startF = 0; }
  const lines = [`TITLE: ${clean(session.name || 'Markers')}`, `FCM: ${df ? 'DROP FRAME' : 'NON-DROP FRAME'}`, ''];
  let n = 0;
  for (const r of rows) {
    if (r.frame === null || r.outOfRange) continue;
    n += 1;
    const a = framesToTc(startF + r.frame, fps, df);
    const b = framesToTc(startF + r.frame + 1, fps, df);
    lines.push(`${String(n).padStart(3, '0')}  001      V     C        ${a} ${b} ${a} ${b}`);
    lines.push(` |C:ResolveColor${RESOLVE_COLORS[r.color] || 'Blue'} |M:${clean(r.name)} |D:1`);
    if (r.note) lines.push(`* ${clean(r.note)}`);
    lines.push('');
  }
  return lines.join('\r\n');
}
