import { randomUUID, randomBytes, randomInt } from 'node:crypto';

export const uuid = () => randomUUID();

const ALPHA = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function shortId(existing = new Set()) {
  for (;;) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ALPHA[randomInt(ALPHA.length)];
    if (!existing.has(s)) return s;
  }
}

export const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url');
export const randomPin = (len = 6) => Array.from({ length: len }, () => randomInt(10)).join('');
