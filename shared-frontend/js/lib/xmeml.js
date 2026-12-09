// FCP7 XML (xmeml v4) voor Premiere Pro: File > Import, media relinken, markers staan op hun plek.
// Markerkleur kan xmeml niet betrouwbaar dragen → kleur staat als [kleur] in de comment.
import { fpsInfo, tcToFrames, framesToTc } from './tc.js';

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function rateXml(fps, ind) {
  const i = fpsInfo(fps);
  return `${ind}<rate>\n${ind}  <timebase>${i.nominal}</timebase>\n${ind}  <ntsc>${i.ntsc ? 'TRUE' : 'FALSE'}</ntsc>\n${ind}</rate>`;
}

function tcXml(fps, df, tc, frame, ind) {
  return `${ind}<timecode>\n${rateXml(fps, ind + '  ')}\n${ind}  <string>${esc(tc)}</string>\n${ind}  <frame>${frame}</frame>\n${ind}  <displayformat>${df ? 'DF' : 'NDF'}</displayformat>\n${ind}</timecode>`;
}

function markerXml(r, ind) {
  const comment = [r.note, r.color ? `[${r.color}]` : ''].filter(Boolean).join(' ');
  return `${ind}<marker>\n${ind}  <comment>${esc(comment)}</comment>\n${ind}  <name>${esc(r.name)}</name>\n${ind}  <in>${r.frame}</in>\n${ind}  <out>-1</out>\n${ind}</marker>`;
}

// Volledig pad (macOS) → file://localhost/... ; alleen een bestandsnaam blijft relatief (Premiere vraagt dan om te koppelen).
function pathUrl(path) {
  const parts = String(path || 'clip.mov').replace(/^\/+/, '').split('/');
  return 'file://localhost/' + parts.map(encodeURIComponent).join('/');
}

const baseName = (p) => String(p || '').split('/').filter(Boolean).pop() || '';

export function toXmeml(session, rows, { markersOnly = false } = {}) {
  const fps = Number(session.fps) || 25;
  const df = !!Number(session.drop_frame) && fpsInfo(fps).dfAllowed;
  const startTc = session.clip_start_tc || '00:00:00:00';
  let startF = 0;
  try { startF = tcToFrames(startTc, fps, df); } catch { startF = 0; }
  const startStr = framesToTc(startF, fps, df);
  const inRange = rows.filter((r) => r.frame !== null && !r.outOfRange);
  let durF = 0;
  try { durF = session.clip_duration_tc ? tcToFrames(session.clip_duration_tc, fps, df) : 0; } catch { durF = 0; }
  const lastF = inRange.reduce((m, r) => Math.max(m, r.frame), 0);
  const dur = Math.max(durF, lastF + fps * 10 | 0, 1);
  const seqName = session.name || 'Markers';
  const clipName = session.clip_filename || baseName(session.clip_path) || 'clip.mov';
  const clipPath = session.clip_path || clipName;
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE xmeml>', '<xmeml version="4">');
  out.push('  <sequence id="sequence-1">');
  out.push(`    <name>${esc(seqName)}</name>`);
  out.push(`    <duration>${dur}</duration>`);
  out.push(rateXml(fps, '    '));
  out.push(tcXml(fps, df, startStr, startF, '    '));
  out.push('    <in>-1</in>', '    <out>-1</out>');
  out.push('    <media>', '      <video>', '        <format>', '          <samplecharacteristics>');
  out.push(rateXml(fps, '            '));
  out.push('          </samplecharacteristics>', '        </format>', '        <track>');
  if (!markersOnly) {
    out.push('          <clipitem id="clipitem-1">');
    out.push(`            <name>${esc(clipName)}</name>`, '            <enabled>TRUE</enabled>');
    out.push(`            <duration>${dur}</duration>`);
    out.push(rateXml(fps, '            '));
    out.push('            <start>0</start>', `            <end>${dur}</end>`, '            <in>0</in>', `            <out>${dur}</out>`);
    out.push('            <file id="file-1">');
    out.push(`              <name>${esc(clipName)}</name>`, `              <pathurl>${esc(pathUrl(clipPath))}</pathurl>`);
    out.push(rateXml(fps, '              '));
    out.push(`              <duration>${dur}</duration>`);
    out.push(tcXml(fps, df, startStr, startF, '              '));
    out.push('              <media>', '                <video>', '                  <samplecharacteristics>');
    out.push(rateXml(fps, '                    '));
    out.push('                  </samplecharacteristics>', '                </video>');
    out.push('                <audio>', '                  <channelcount>2</channelcount>', '                </audio>');
    out.push('              </media>', '            </file>');
    for (const r of inRange) out.push(markerXml(r, '            '));
    out.push('          </clipitem>');
  }
  out.push('        </track>', '      </video>');
  if (!markersOnly) {
    out.push('      <audio>', '        <track>', '          <clipitem id="clipitem-2">');
    out.push(`            <name>${esc(clipName)}</name>`, '            <enabled>TRUE</enabled>');
    out.push(`            <duration>${dur}</duration>`);
    out.push(rateXml(fps, '            '));
    out.push('            <start>0</start>', `            <end>${dur}</end>`, '            <in>0</in>', `            <out>${dur}</out>`);
    out.push('            <file id="file-1"/>', '            <sourcetrack>', '              <mediatype>audio</mediatype>', '              <trackindex>1</trackindex>', '            </sourcetrack>');
    out.push('          </clipitem>', '        </track>', '      </audio>');
  }
  out.push('    </media>');
  // Reeksmarkers altijd (zichtbaar op de tijdlijn); bij de clipvariant staan ze ook op de clip zelf.
  for (const r of inRange) out.push(markerXml(r, '    '));
  out.push('  </sequence>', '</xmeml>', '');
  return out.join('\n');
}
