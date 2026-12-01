// Serveert de gedeelde frontend (./app in het release-zip, ../shared-frontend in de repo).
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, normalize, resolve, sep, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

export function frontendRoot() {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const cand of [join(here, '..', 'app'), join(here, '..', '..', 'shared-frontend')]) {
    if (existsSync(join(cand, 'index.html'))) return resolve(cand);
  }
  throw new Error('frontend niet gevonden (verwacht ./app of ../shared-frontend)');
}

export function createStatic(root = frontendRoot()) {
  return async function serveStatic(req, res, pathname) {
    let p;
    try { p = decodeURIComponent(pathname); } catch { p = '/'; }
    if (p.includes('\0')) return false;
    if (p === '/' || p === '') p = '/index.html';
    const file = resolve(root, '.' + normalize(p));
    if (file !== root && !file.startsWith(root + sep)) return false;
    try {
      const st = await stat(file);
      if (!st.isFile()) return false;
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-cache',
        'content-length': body.length,
        ...SECURITY_HEADERS,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    } catch {
      return false;
    }
  };
}
