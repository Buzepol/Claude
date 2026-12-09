import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRows, toCsv, toXmeml, toEdl } from '../shared-frontend/js/lib/export.js';

const TZ = 60; // Europe/Amsterdam winter
// epoch-ms voor een lokale TOD op 2026-12-01
const at = (h, m, s, ms = 0) => Date.UTC(2026, 11, 1, h - 1, m, s, ms);

const session = (o = {}) => ({
  id: 's1', name: 'Test & "show"', date: '2026-12-01', fps: 25, drop_frame: 0, offset_ms: 0,
  clip_start_tc: '10:00:00:00', clip_filename: 'A001 cam.mov', clip_duration_tc: '', ...o,
});
const mk = (id, ts, o = {}) => ({
  id, ts_ms: ts, name: 'Goed', color: 'green', note: '', button_id: 'b7k2', source: 'companion', delayed: 0, deleted: 0, ...o,
});

test('computeRows: marker 1s after clip start at 25fps is frame 25', () => {
  const rows = computeRows(session(), [mk('a', at(10, 0, 1))], { tzOffsetMin: TZ });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].frame, 25);
  assert.equal(rows[0].clipTc, '00:00:01:00');
  assert.equal(rows[0].todTc, '10:00:01:00');
  assert.equal(rows[0].outOfRange, false);
  assert.equal(rows[0].n, 1);
});

test('computeRows applies session offset', () => {
  const rows = computeRows(session({ offset_ms: 2000 }), [mk('a', at(10, 0, 1))], { tzOffsetMin: TZ });
  assert.equal(rows[0].frame, 75);
});

test('computeRows skips deleted, sorts by ts', () => {
  const rows = computeRows(session(), [mk('b', at(10, 0, 3)), mk('a', at(10, 0, 2)), mk('c', at(10, 0, 1), { deleted: 1 })], { tzOffsetMin: TZ });
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b']);
});

test('computeRows 29.97 DF', () => {
  const s = session({ fps: 29.97, drop_frame: 1, clip_start_tc: '10:00:00;00' });
  const rows = computeRows(s, [mk('a', at(10, 1, 0))], { tzOffsetMin: TZ });
  assert.ok(rows[0].frame >= 1796 && rows[0].frame <= 1800, `frame ${rows[0].frame}`);
  assert.match(rows[0].clipTc, /^00:0[01]:[0-9]{2};[0-9]{2}$/);
});

test('missing clip start: clipTc null, no throw (Review Focus 2)', () => {
  const rows = computeRows(session({ clip_start_tc: '' }), [mk('a', at(10, 0, 1))], { tzOffsetMin: TZ });
  assert.equal(rows[0].clipTc, null);
  assert.equal(rows[0].frame, null);
  assert.equal(rows[0].todTc, '10:00:01:00');
});

test('midnight wrap (Review Focus 3)', () => {
  const s = session({ clip_start_tc: '23:50:00:00' });
  const rows = computeRows(s, [mk('a', Date.UTC(2026, 11, 1, 23, 5, 0))], { tzOffsetMin: TZ }); // 00:05 local
  assert.equal(rows[0].clipTc, '00:15:00:00');
  assert.equal(rows[0].outOfRange, false);
});

test('out of range flagged, not dropped', () => {
  const s = session({ clip_duration_tc: '00:00:10:00' });
  const rows = computeRows(s, [mk('a', at(9, 59, 0)), mk('b', at(10, 0, 20))], { tzOffsetMin: TZ });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.outOfRange));
});

test('toCsv quotes and has header', () => {
  const rows = computeRows(session(), [mk('a', at(10, 0, 1), { note: 'zei "hoi", toen' })], { tzOffsetMin: TZ });
  const csv = toCsv(session(), rows);
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'nr,tod,clip_tc,frame,name,note,color,button,source,delayed,out_of_range');
  assert.equal(lines[1], '1,10:00:01.000,00:00:01:00,25,Goed,"zei ""hoi"", toen",green,b7k2,companion,0,0');
});

test('toXmeml: structure, rate, escaping, clip markers', () => {
  const s = session({ fps: 29.97, drop_frame: 1, clip_start_tc: '10:00:00;00' });
  const rows = computeRows(s, [mk('a', at(10, 0, 10), { name: 'A & B', note: 'x<y' })], { tzOffsetMin: TZ });
  const xml = toXmeml(s, rows, { markersOnly: false });
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<!DOCTYPE xmeml>\n<xmeml version="4">/);
  assert.match(xml, /<timebase>30<\/timebase>\s*<ntsc>TRUE<\/ntsc>/);
  assert.match(xml, /<displayformat>DF<\/displayformat>/);
  assert.match(xml, /<string>10:00:00;00<\/string>/);
  assert.match(xml, /<clipitem id="clipitem-1">[\s\S]*<marker>\s*<comment>x&lt;y \[green\]<\/comment>\s*<name>A &amp; B<\/name>\s*<in>\d+<\/in>\s*<out>-1<\/out>\s*<\/marker>[\s\S]*<\/clipitem>/);
  assert.match(xml, /<pathurl>file:\/\/localhost\/A001%20cam.mov<\/pathurl>/);
  assert.match(xml, /<name>Test &amp; &quot;show&quot;<\/name>/);
});

test('toXmeml markersOnly: sequence markers, no clipitem', () => {
  const rows = computeRows(session(), [mk('a', at(10, 0, 1))], { tzOffsetMin: TZ });
  const xml = toXmeml(session(), rows, { markersOnly: true });
  assert.doesNotMatch(xml, /<clipitem/);
  assert.match(xml, /<\/media>\s*<marker>[\s\S]*<in>25<\/in>/);
  assert.match(xml, /<timebase>25<\/timebase>\s*<ntsc>FALSE<\/ntsc>/);
});

test('toXmeml omits out-of-range markers', () => {
  const rows = computeRows(session(), [mk('a', at(9, 0, 0)), mk('b', at(10, 0, 1))], { tzOffsetMin: TZ });
  const xml = toXmeml(session(), rows, { markersOnly: false });
  assert.equal((xml.match(/<marker>/g) || []).length, 2); // één in-range marker: op clip én reeks
});

test('toEdl Resolve marker format', () => {
  const s = session({ fps: 29.97, drop_frame: 1, clip_start_tc: '10:00:00;00' });
  const rows = computeRows(s, [mk('a', at(10, 0, 10), { color: 'orange', name: 'Mooi', note: 'n' })], { tzOffsetMin: TZ });
  const edl = toEdl(s, rows);
  assert.match(edl, /^TITLE: Test & "show"\r\nFCM: DROP FRAME\r\n/);
  assert.match(edl, /001  001      V     C        (10:00:\d\d;\d\d) (10:00:\d\d;\d\d) \1 \2\r\n/);
  assert.match(edl, / \|C:ResolveColorSand \|M:Mooi \|D:1/);
});

test('marker shortly before an afternoon clip is out of range, not +24h (review I3)', () => {
  const rows = computeRows(session({ clip_start_tc: '14:00:00:00' }), [mk('a', at(13, 59, 50))], { tzOffsetMin: TZ });
  assert.equal(rows[0].frame, -250);
  assert.equal(rows[0].outOfRange, true);
  assert.equal(rows[0].clipTc, '-00:00:10:00');
});

import { clipStartProblem } from '../shared-frontend/js/lib/positions.js';
test('clipStartProblem flags missing and invalid clip start (review M2)', () => {
  assert.equal(clipStartProblem(session({ clip_start_tc: '' })), 'missing');
  assert.equal(clipStartProblem(session({ fps: 29.97, drop_frame: 1, clip_start_tc: '00:01:00;00' })), 'invalid');
  assert.equal(clipStartProblem(session({ clip_start_tc: '25:00:00:00' })), 'invalid');
  assert.equal(clipStartProblem(session()), null);
});

test('xmeml with clip also writes sequence markers so they show on the timeline', () => {
  const rows = computeRows(session(), [mk('a', at(10, 0, 1)), mk('b', at(10, 0, 2))], { tzOffsetMin: TZ });
  const xml = toXmeml(session(), rows, { markersOnly: false });
  assert.equal((xml.match(/<marker>/g) || []).length, 4);
  assert.match(xml, /<\/media>\s*<marker>[\s\S]*<in>25<\/in>[\s\S]*<\/sequence>/);
});

test('xmeml uses full clip_path for pathurl when set', () => {
  const s = session({ clip_path: '/Volumes/SSD 1/Opname/A001 cam.mov', clip_filename: '' });
  const rows = computeRows(s, [mk('a', at(10, 0, 1))], { tzOffsetMin: TZ });
  const xml = toXmeml(s, rows, { markersOnly: false });
  assert.match(xml, /<pathurl>file:\/\/localhost\/Volumes\/SSD%201\/Opname\/A001%20cam\.mov<\/pathurl>/);
  assert.match(xml, /<file id="file-1">\s*<name>A001 cam\.mov<\/name>/);
});

import { toPremiereCsv } from '../shared-frontend/js/lib/export.js';
test('toPremiereCsv matches the Premiere marker CSV format', () => {
  const s = session({ clip_start_tc: '10:00:00:00' });
  const rows = computeRows(s, [mk('a', at(10, 0, 38, 320), { name: 'Goed', note: 'zei "hoi", toen' }), mk('b', at(9, 0, 0))], { tzOffsetMin: TZ });
  const csv = toPremiereCsv(s, rows);
  assert.ok(csv.startsWith('﻿Marker Name,Description,In,Out,Duration,Marker Type\n'));
  const lines = csv.slice(1).trimEnd().split('\n');
  assert.equal(lines.length, 2); // header + 1 marker binnen de clip
  assert.equal(lines[1], 'Goed,"zei ""hoi"", toen",10:00:38:08,10:00:38:08,00:00:00:00,Comment');
});

test('toPremiereCsv uses TOD incl. offset and works without clip start', () => {
  const s = session({ clip_start_tc: '', offset_ms: 1000 });
  const rows = computeRows(s, [mk('a', at(10, 0, 38, 320))], { tzOffsetMin: TZ });
  const lines = toPremiereCsv(s, rows).slice(1).trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], 'Goed,,10:00:39:08,10:00:39:08,00:00:00:00,Comment');
});
