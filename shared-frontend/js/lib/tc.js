// Timecode-bibliotheek (pure ES-module, geen DOM) — gedeeld door frontend en Node-tests.
// Frames zijn altijd "label-frames": het frame-nummer dat bij een timecode-label hoort,
// met SMPTE drop-frame-correctie voor 29.97/59.94 DF.

export const FPS_LIST = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

const INFO = {
  23.976: { nominal: 24, real: 24000 / 1001, ntsc: true, dfAllowed: false },
  24: { nominal: 24, real: 24, ntsc: false, dfAllowed: false },
  25: { nominal: 25, real: 25, ntsc: false, dfAllowed: false },
  29.97: { nominal: 30, real: 30000 / 1001, ntsc: true, dfAllowed: true },
  30: { nominal: 30, real: 30, ntsc: false, dfAllowed: false },
  50: { nominal: 50, real: 50, ntsc: false, dfAllowed: false },
  59.94: { nominal: 60, real: 60000 / 1001, ntsc: true, dfAllowed: true },
  60: { nominal: 60, real: 60, ntsc: false, dfAllowed: false },
};

export function fpsInfo(fps) {
  const i = INFO[Number(fps)];
  if (!i) throw new Error('bad_fps');
  return { ...i };
}

function useDf(fps, df) {
  return !!df && fpsInfo(fps).dfAllowed;
}

const TC_RE = /^(\d{2})[:;.](\d{2})[:;.](\d{2})[:;.](\d{2})$/;

function parse(tc) {
  const m = TC_RE.exec(String(tc ?? '').trim());
  if (!m) throw new Error('bad_tc');
  return m.slice(1).map(Number);
}

export function tcToFrames(tc, fps, df) {
  const { nominal } = fpsInfo(fps);
  const [h, m, s, f] = parse(tc);
  if (h > 23 || m > 59 || s > 59 || f >= nominal) throw new Error('bad_tc');
  if (!useDf(fps, df)) return ((h * 60 + m) * 60 + s) * nominal + f;
  const drop = nominal / 15; // 2 bij 30, 4 bij 60
  if (s === 0 && m % 10 !== 0 && f < drop) throw new Error('bad_tc');
  const totalMinutes = h * 60 + m;
  return ((h * 60 + m) * 60 + s) * nominal + f - drop * (totalMinutes - Math.floor(totalMinutes / 10));
}

export function framesPerDay(fps, df) {
  const { nominal } = fpsInfo(fps);
  if (!useDf(fps, df)) return nominal * 86400;
  return nominal * 86400 - (nominal / 15) * (24 * 60 - 24 * 6);
}

const pad = (n) => String(n).padStart(2, '0');

export function framesToTc(frames, fps, df) {
  const { nominal } = fpsInfo(fps);
  const perDay = framesPerDay(fps, df);
  let f = ((Math.floor(frames) % perDay) + perDay) % perDay;
  if (useDf(fps, df)) {
    const drop = nominal / 15;
    const per10 = nominal * 600 - drop * 9;
    const perMin = nominal * 60 - drop;
    const d = Math.floor(f / per10);
    const r = f % per10;
    f += drop * 9 * d + (r > drop ? drop * Math.floor((r - drop) / perMin) : 0);
  }
  const ff = f % nominal;
  const totalS = Math.floor(f / nominal);
  const sep = useDf(fps, df) ? ';' : ':';
  return `${pad(Math.floor(totalS / 3600))}:${pad(Math.floor(totalS / 60) % 60)}:${pad(totalS % 60)}${sep}${pad(ff)}`;
}

export function isValidTc(tc, fps, df) {
  try { tcToFrames(tc, fps, df); return true; } catch { return false; }
}

// Wandklok (ms sinds middernacht) → label-frames. Een DF-label volgt de wandklok, dus
// tellen met de echte rate; NDF-TOD-generatoren springen per wandklok-seconde mee,
// dus tellen met de nominale rate.
export function msOfDayToFrames(msOfDay, fps, df) {
  const i = fpsInfo(fps);
  const rate = useDf(fps, df) ? i.real : i.nominal;
  return Math.floor((msOfDay * rate) / 1000 + 1e-9);
}

// epoch-ms → ms sinds lokale middernacht, met tz-offset in minuten (positief = oost van UTC).
export function todMsToMsOfDay(epochMs, tzOffsetMin) {
  const day = 86400000;
  return (((epochMs + tzOffsetMin * 60000) % day) + day) % day;
}

// tz-offset (minuten) van een IANA-tijdzone op een bepaald moment, zonder externe libs.
export function tzOffsetMinutes(epochMs, timeZone) {
  if (!timeZone) return -new Date(epochMs).getTimezoneOffset();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(epochMs));
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second);
  return Math.round((asUtc - (epochMs - (epochMs % 1000))) / 60000);
}

// Weergave van een wandklok-tijdstip als HH:MM:SS.mmm
export function formatTod(msOfDay) {
  const ms = Math.floor(msOfDay % 1000);
  const s = Math.floor(msOfDay / 1000);
  return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}.${String(ms).padStart(3, '0')}`;
}
