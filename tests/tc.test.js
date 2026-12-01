import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FPS_LIST, fpsInfo, tcToFrames, framesToTc, msOfDayToFrames, isValidTc, todMsToMsOfDay,
} from '../shared-frontend/js/lib/tc.js';

test('FPS_LIST holds exactly the supported rates', () => {
  assert.deepEqual(FPS_LIST, [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]);
});

test('fpsInfo maps NTSC rates to nominal timebase', () => {
  assert.deepEqual(fpsInfo(29.97), { nominal: 30, real: 30000 / 1001, ntsc: true, dfAllowed: true });
  assert.equal(fpsInfo(23.976).nominal, 24);
  assert.equal(fpsInfo(23.976).dfAllowed, false);
  assert.equal(fpsInfo(59.94).nominal, 60);
  assert.equal(fpsInfo(25).ntsc, false);
  assert.throws(() => fpsInfo(26), /bad_fps/);
});

test('29.97 DF: 00:01:00;02 is frame 1800 and back', () => {
  assert.equal(tcToFrames('00:01:00;02', 29.97, true), 1800);
  assert.equal(framesToTc(1800, 29.97, true), '00:01:00;02');
  assert.equal(framesToTc(1799, 29.97, true), '00:00:59;29');
});

test('29.97 DF: ten-minute boundary does not drop', () => {
  assert.equal(framesToTc(17982, 29.97, true), '00:10:00;00');
  assert.equal(tcToFrames('00:10:00;00', 29.97, true), 17982);
});

test('59.94 DF drops 4 frames per minute', () => {
  assert.equal(tcToFrames('00:01:00;04', 59.94, true), 3600);
  assert.equal(framesToTc(3600, 59.94, true), '00:01:00;04');
});

test('DF round-trip 0..200000 for 29.97 and 59.94', () => {
  for (const fps of [29.97, 59.94]) {
    for (let f = 0; f < 200000; f += 7) {
      assert.equal(tcToFrames(framesToTc(f, fps, true), fps, true), f);
    }
  }
});

test('dropped labels are rejected', () => {
  assert.equal(isValidTc('00:01:00;00', 29.97, true), false);
  assert.equal(isValidTc('00:10:00;00', 29.97, true), true);
});

test('NDF conversions', () => {
  assert.equal(tcToFrames('10:00:00:00', 25, false), 900000);
  assert.equal(framesToTc(900025, 25, false), '10:00:01:00');
  assert.equal(tcToFrames('00:00:00:23', 23.976, false), 23);
  assert.throws(() => tcToFrames('00:00:00:25', 25, false), /bad_tc/);
  assert.throws(() => tcToFrames('garbage', 25, false), /bad_tc/);
  assert.equal(isValidTc('00:00:00:24', 25, false), true);
  assert.equal(isValidTc('00:00:00:24', 24, false), false);
});

test('framesToTc wraps beyond 24h', () => {
  assert.equal(framesToTc(25 * 86400 + 25, 25, false), '00:00:01:00');
});

test('msOfDayToFrames', () => {
  assert.equal(msOfDayToFrames(3600000, 25, false), 90000);
  assert.equal(msOfDayToFrames(1000, 25, false), 25);
  assert.equal(msOfDayToFrames(1039, 25, false), 25);
  assert.equal(msOfDayToFrames(60000, 29.97, true), 1798); // DF label tracks wall clock
});

test('todMsToMsOfDay applies timezone offset', () => {
  const epoch = Date.UTC(2026, 11, 1, 9, 0, 0, 500);
  assert.equal(todMsToMsOfDay(epoch, 60), (10 * 3600 * 1000) + 500);
});

import { tzOffsetMinutes, formatTod, framesPerDay } from '../shared-frontend/js/lib/tc.js';
test('tzOffsetMinutes handles Amsterdam winter/summer', () => {
  assert.equal(tzOffsetMinutes(Date.UTC(2026, 11, 1, 12), 'Europe/Amsterdam'), 60);
  assert.equal(tzOffsetMinutes(Date.UTC(2026, 6, 1, 12), 'Europe/Amsterdam'), 120);
});
test('formatTod and framesPerDay', () => {
  assert.equal(formatTod(3723004), '01:02:03.004');
  assert.equal(framesPerDay(29.97, true), 2589408);
  assert.equal(framesPerDay(25, false), 2160000);
});
