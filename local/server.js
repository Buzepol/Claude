// Buzepol Marker Logger — lokale server (offline-first).
// Start: ./start.command (gebruikt de gebundelde Node-runtime) of `node server.js`.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { paths, ensureDirs } from './lib/paths.js';
import { loadConfig, saveConfig } from './lib/config.js';
import { openStore } from './lib/store.js';
import { createAuth } from './lib/auth.js';
import { createApi, lanAddresses } from './lib/api.js';
import { createStatic, SECURITY_HEADERS } from './lib/static.js';
import { createLog } from './lib/log.js';

const HERE = dirname(fileURLToPath(import.meta.url));

function readVersion() {
  for (const f of [join(HERE, 'VERSION'), join(HERE, '..', 'VERSION')]) {
    try { return readFileSync(f, 'utf8').trim(); } catch { /* volgende */ }
  }
  return '0.0.0';
}

export async function startServer(opts = {}) {
  const env = opts.env || process.env;
  const p = paths(env);
  ensureDirs(p);
  const log = createLog(p.logs, { quiet: !!opts.quiet });
  const config = loadConfig(p);
  const store = openStore(p.db);
  const auth = createAuth(store);
  const ctx = {
    store, auth, config, log, version: readVersion(), testHooks: !!opts.testHooks,
    port: 0, sync: null,
    saveConfig: () => saveConfig(p, config),
  };

  if (opts.sync !== false) {
    const { createSync } = await import('./lib/sync.js');
    ctx.sync = createSync({ store, config, log });
  }
  let backups = null;
  if (opts.backups !== false) {
    const { scheduleBackups } = await import('./lib/backup.js');
    backups = scheduleBackups({ store, dir: p.backups, keep: () => config.backupKeep, log });
  }

  const api = createApi(ctx);
  const serveStatic = createStatic(opts.frontendRoot);

  const server = createServer(async (req, res) => {
    const t0 = Date.now(); // tijdstempel zo vroeg mogelijk
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); res.end(); return; }
    if (url.pathname.startsWith('/api/')) {
      return api(req, res, url, t0).catch((e) => {
        log.error('Onverwachte fout', e && e.stack);
        if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"ok":false,"error":"server_error"}'); }
      });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && await serveStatic(req, res, url.pathname)) return;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
    res.end('Niet gevonden');
  });
  server.keepAliveTimeout = 5000;

  const port = opts.port ?? config.port;
  const bind = opts.bind ?? config.bind;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bind, resolve);
  });
  ctx.port = server.address().port;
  if (ctx.sync) ctx.sync.start();

  log.info(`Buzepol Markers ${ctx.version} draait op http://127.0.0.1:${ctx.port}/`);
  for (const ip of lanAddresses()) log.info(`  LAN: http://${ip}:${ctx.port}/`);
  log.info(`Data: ${p.home}`);

  const handle = {
    port: ctx.port, config, store, ctx, paths: p,
    close: () => new Promise((resolve) => {
      ctx.sync?.stop();
      backups?.stop();
      server.closeAllConnections?.();
      server.close(() => { store.close(); resolve(); });
    }),
  };
  ctx.shutdown = async () => {
    log.info('Server gestopt via de web-UI.');
    await handle.close();
    if (opts.onShutdown) opts.onShutdown(); else process.exit(0);
  };
  return handle;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  // Een enkele fout mag de server (en daarmee het loggen) nooit stoppen.
  process.on('unhandledRejection', (e) => console.error('Onafgehandelde fout:', e));
  process.on('uncaughtException', (e) => console.error('Onafgehandelde fout:', e));
  startServer().then((s) => {
    const stop = () => { s.ctx.log.info('Server stopt…'); s.close().then(() => process.exit(0)); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }).catch((e) => {
    if (e && e.code === 'EADDRINUSE') {
      console.error(`\nPoort al in gebruik. Draait de Marker Logger al (bijv. via autostart)?\nOpen http://127.0.0.1:8787/ in je browser of wijzig "port" in config.jsonc.\n`);
    } else console.error(e);
    process.exit(1);
  });
}
