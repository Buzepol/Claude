import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const tmpHome = () => mkdtempSync(join(tmpdir(), 'bm-home-'));

// Minimale HTTP-client met cookie-jar.
export function client(base) {
  let cookie = '';
  async function req(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* geen json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return {
    get: (p, h) => req('GET', p, undefined, h),
    post: (p, b = {}, h) => req('POST', p, b, h),
    patch: (p, b = {}, h) => req('PATCH', p, b, h),
    del: (p, h) => req('DELETE', p, undefined, h),
    setCookie: (c) => { cookie = c; },
    get cookie() { return cookie; },
  };
}
