// Berekent per marker de TOD-timecode, clip-timecode en frame-positie.
import { tcToFrames, framesToTc, msOfDayToFrames, todMsToMsOfDay, framesPerDay, tzOffsetMinutes, formatTod } from './tc.js';

export const COLORS = ['green', 'red', 'purple', 'orange', 'yellow', 'white', 'blue', 'cyan'];

function safeFrames(tc, fps, df) {
  if (!tc) return null;
  try { return tcToFrames(tc, fps, df); } catch { return null; }
}

// null als de clip-start bruikbaar is, anders 'missing' of 'invalid'.
export function clipStartProblem(session) {
  if (!session.clip_start_tc) return 'missing';
  return safeFrames(session.clip_start_tc, Number(session.fps) || 25, !!Number(session.drop_frame)) === null ? 'invalid' : null;
}

// session: {fps, drop_frame, offset_ms, clip_start_tc, clip_duration_tc}
// markers: [{id, ts_ms, name, note, color, button_id, source, delayed, deleted}]
// opts: {tzOffsetMin} of {timeZone}
export function computeRows(session, markers, opts = {}) {
  const fps = Number(session.fps) || 25;
  const df = !!Number(session.drop_frame);
  const offset = Number(session.offset_ms) || 0;
  const startF = safeFrames(session.clip_start_tc, fps, df);
  const durF = safeFrames(session.clip_duration_tc, fps, df);
  const perDay = framesPerDay(fps, df);
  const live = markers.filter((m) => !Number(m.deleted))
    .slice()
    .sort((a, b) => (a.ts_ms - b.ts_ms) || String(a.created_seq ?? '').localeCompare(String(b.created_seq ?? '')) || 0);
  return live.map((m, i) => {
    const eff = Number(m.ts_ms) + offset;
    const tz = opts.tzOffsetMin ?? tzOffsetMinutes(eff, opts.timeZone);
    const msOfDay = todMsToMsOfDay(eff, tz);
    const todF = msOfDayToFrames(msOfDay, fps, df);
    let frame = null;
    let clipTc = null;
    let outOfRange = false;
    if (startF !== null) {
      frame = todF - startF;
      // Over middernacht: clip begint 's middags/avonds, marker na 00:00.
      if (frame < -perDay / 2) frame += perDay;
      outOfRange = frame < 0 || (durF !== null && durF > 0 && frame > durF);
      clipTc = frame >= 0 ? framesToTc(frame, fps, df) : '-' + framesToTc(-frame, fps, df);
    }
    return {
      n: i + 1,
      id: m.id,
      tsMs: eff,
      tod: formatTod(msOfDay),
      todTc: framesToTc(todF, fps, df),
      clipTc,
      frame,
      outOfRange,
      name: m.name ?? '',
      note: m.note ?? '',
      color: m.color ?? '',
      buttonId: m.button_id ?? '',
      source: m.source ?? '',
      delayed: Number(m.delayed) ? 1 : 0,
    };
  });
}
