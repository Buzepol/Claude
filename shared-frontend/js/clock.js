// Serverklok in de browser: meet het verschil met de serverklok (RTT/2-gecorrigeerd).
import { get } from './api.js';
import { msOfDayToFrames, framesToTc, todMsToMsOfDay, tzOffsetMinutes, tcToFrames, fpsInfo } from './lib/tc.js';

let skew = 0;
let measured = false;

export async function syncClock() {
  let best = null;
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    try {
      const { now } = await get('time');
      const t1 = Date.now();
      const rtt = t1 - t0;
      if (!best || rtt < best.rtt) best = { rtt, skew: now + rtt / 2 - t1 };
    } catch { break; }
  }
  if (best) { skew = best.skew; measured = true; }
  return measured;
}

export const serverNow = () => Date.now() + skew;
export const clockSkew = () => skew;

// TOD-timecode van een tijdstip (ms epoch) voor een sessie (fps, df, offset) in een tijdzone.
export function todTc(epochMs, session, timeZone) {
  const fps = Number(session?.fps) || 25;
  const df = !!Number(session?.drop_frame) && fpsInfo(fps).dfAllowed;
  const eff = epochMs + (Number(session?.offset_ms) || 0);
  const frames = msOfDayToFrames(todMsToMsOfDay(eff, tzOffsetMinutes(eff, timeZone)), fps, df);
  return { frames, tc: framesToTc(frames, fps, df), fps, df };
}

export function clipTc(epochMs, session, timeZone) {
  const t = todTc(epochMs, session, timeZone);
  if (!session?.clip_start_tc) return null;
  let start;
  try { start = tcToFrames(session.clip_start_tc, t.fps, t.df); } catch { return null; }
  const d = t.frames - start;
  return d >= 0 ? framesToTc(d, t.fps, t.df) : '−' + framesToTc(-d, t.fps, t.df);
}

// Inverse: camera-TC → ms sinds middernacht (voor de kalibratiehelper).
export function tcToMsOfDay(tc, fps, df) {
  const i = fpsInfo(fps);
  const useDf = !!df && i.dfAllowed;
  const f = tcToFrames(tc, fps, useDf);
  return (f * 1000) / (useDf ? i.real : i.nominal);
}

export function offsetFromCamera(cameraTc, serverEpochMs, session, timeZone) {
  const fps = Number(session.fps) || 25;
  const camMs = tcToMsOfDay(cameraTc, fps, Number(session.drop_frame));
  const srvMs = todMsToMsOfDay(serverEpochMs, tzOffsetMinutes(serverEpochMs, timeZone));
  let off = Math.round(camMs - srvMs);
  const day = 86400000;
  if (off > day / 2) off -= day;
  if (off < -day / 2) off += day;
  return off;
}
