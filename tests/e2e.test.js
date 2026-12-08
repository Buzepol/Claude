// Browser-rooktest (Playwright/Chromium). Slaat over als Playwright niet beschikbaar is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startServer } from '../local/server.js';
import { tmpHome } from './helpers.js';

const require = createRequire(import.meta.url);
let pw = null;
try { pw = require('playwright'); } catch { /* niet geïnstalleerd */ }
const skip = !pw && 'playwright niet beschikbaar';

let srv; let browser; let base;
before(async () => {
  if (skip) return;
  srv = await startServer({ env: { BUZEPOL_MARKERS_HOME: tmpHome() }, port: 0, bind: '127.0.0.1', quiet: true, sync: false, backups: false });
  base = `http://127.0.0.1:${srv.port}`;
  browser = await pw.chromium.launch();
});
after(async () => { await browser?.close(); await srv?.close(); });

test('setup, start session, tap, list, export, buttons, offline queue', { skip, timeout: 60000 }, async () => {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  await page.goto(base + '/#/live');
  await page.getByText('Nieuwe sessie starten').waitFor();
  await page.getByLabel('Naam', { exact: true }).fill('E2E show');
  await page.getByLabel('Clip-start (TOD)').fill('00:00:00:00');
  await page.getByRole('button', { name: 'Start sessie' }).click();
  await page.locator('.tally:not(.off)').waitFor();

  await page.getByRole('button', { name: 'Marker: Goed' }).click();
  await page.locator('.marker').first().waitFor();
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelectorAll('.marker').length === 2);
  assert.equal(srv.store.listMarkers(srv.store.activeSession().id).length, 2);
  assert.equal(srv.store.listMarkers(srv.store.activeSession().id)[0].source, 'Mac');

  // inline notitie bewerken
  const note = page.locator('.marker .note').first();
  await note.fill('mooi moment');
  await note.press('Enter');
  await page.waitForFunction(() => true);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(srv.store.listMarkers(srv.store.activeSession().id).some((m) => m.note === 'mooi moment'));
  await page.screenshot({ path: process.env.BM_SHOT_DIR ? `${process.env.BM_SHOT_DIR}/live.png` : '/dev/null' }).catch(() => {});

  // export
  await page.goto(base + '/#/export');
  await page.getByText('Voorbeeld (2 markers)').waitFor();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Premiere markers (CSV)' }).click()]);
  assert.match(dl.suggestedFilename(), /^E2E-show-\d{4}-\d{2}-\d{2}-premiere\.csv$/);
  const csv = readFileSync(await dl.path(), 'utf8');
  assert.match(csv, /^\uFEFFMarker Name,Description,In,Out,Duration,Marker Type\n/);
  assert.equal(csv.trim().split('\n').length, 3);

  // admin instellen en knoppenpagina
  await page.goto(base + '/#/login');
  await page.getByLabel('Wachtwoord (min. 8 tekens)').fill('geheim1234');
  await page.getByLabel('Herhaal wachtwoord').fill('geheim1234');
  await page.getByRole('button', { name: 'Wachtwoord instellen' }).click();
  await page.waitForURL(/#\/live/);
  await page.goto(base + '/#/knoppen');
  await page.getByText('Nieuwe knop').waitFor();
  await page.getByPlaceholder('Naam, bijv. Applaus').fill('Applaus');
  await page.getByRole('button', { name: 'Knop toevoegen' }).click();
  await page.locator('.btn-item', { hasText: 'Applaus' }).waitFor();
  await page.locator('.btn-item').last().getByRole('button', { name: 'Kopieer voor Companion' }).click();
  await page.locator('.btn-item').last().locator('code', { hasText: '/api/m/' }).waitFor();
  assert.ok(srv.store.listButtons().some((b) => b.name === 'Applaus'));

  // offline-wachtrij: server-verzoeken laten mislukken, tikken, weer online
  await page.goto(base + '/#/live');
  await page.locator('.tally:not(.off)').waitFor();
  await page.route('**/api/markers', (r) => r.abort());
  await page.getByRole('button', { name: 'Marker: Fout' }).click();
  await page.locator('.banner', { hasText: 'Geen verbinding' }).waitFor();
  await page.unroute('**/api/markers');
  await page.waitForFunction(() => document.querySelectorAll('.marker').length === 3, null, { timeout: 10000 });
  const ms = srv.store.listMarkers(srv.store.activeSession().id);
  assert.equal(ms.filter((m) => m.delayed).length, 1);

  // tijdelijke fout (429) bij het terugsturen mag de tik niet weggooien (review I6)
  await page.route('**/api/markers', (r) => r.abort());
  await page.getByRole('button', { name: 'Marker: Highlight' }).click();
  await page.locator('.banner', { hasText: 'Geen verbinding' }).waitFor();
  await page.unroute('**/api/markers');
  let fail429 = 3;
  await page.route('**/api/markers', (r) => (r.request().method() === 'POST' && fail429-- > 0
    ? r.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' })
    : r.continue()));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelectorAll('.marker').length === 4, null, { timeout: 15000 });
  await page.unroute('**/api/markers');

  // mobiel formaat: geen horizontale scroll
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `horizontale overflow ${overflow}px`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('same frontend works against the online PHP instance', { skip: skip || undefined, timeout: 60000 }, async () => {
  const { hasPhp, startPhp } = await import('./phpserver.js');
  if (!hasPhp()) return;
  const php = await startPhp();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(php.base + '/');
    await page.getByRole('heading', { name: 'Inloggen' }).waitFor();
    await page.getByRole('button', { name: 'Apparaat (PIN)' }).click();
    await page.getByLabel('PIN').fill('4321');
    await page.getByLabel(/Naam van dit apparaat/).fill('Browser online');
    await page.getByRole('button', { name: 'Inloggen' }).click();
    await page.getByText('Nieuwe sessie starten').waitFor();
    assert.equal(await page.locator('#instance').textContent(), 'online');
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await php.stop(); }
});
