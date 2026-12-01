import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { qrMatrix, qrSvg } from '../shared-frontend/js/lib/qr.js';

function finderAt(m, r, c) {
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
    const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
    if (m[r + y][c + x] !== (ring !== 2)) return false;
  }
  return true;
}

test('qrMatrix picks smallest version and draws finder patterns', () => {
  const m = qrMatrix('HELLO');
  assert.equal(m.length, 21);
  const u = qrMatrix('http://192.168.1.10:8787/');
  assert.equal(u.length, 25); // 25 bytes, ECC M → versie 2
  for (const mm of [m, u]) {
    const n = mm.length;
    assert.ok(finderAt(mm, 0, 0) && finderAt(mm, 0, n - 7) && finderAt(mm, n - 7, 0));
    for (let i = 8; i < n - 8; i++) assert.equal(mm[6][i], i % 2 === 0); // timing
    assert.equal(mm[n - 8][8], true); // dark module
  }
});

test('qrMatrix rejects text that does not fit version 10', () => {
  assert.throws(() => qrMatrix('x'.repeat(400)), /too_long/);
});

test('qrSvg returns svg with viewBox', () => {
  const s = qrSvg('HELLO', { scale: 4, margin: 4 });
  assert.match(s, /^<svg [^>]*viewBox="0 0 29 29"/);
  assert.match(s, /<path d="M4 4h7v1h-7z/);
});

// Echte decode-controle als een Python met OpenCV is opgegeven: BM_QR_PY=/pad/naar/python
test('decodes with OpenCV', { skip: !process.env.BM_QR_PY }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'qr-'));
  for (const text of ['HELLO', 'http://192.168.1.10:8787/#/live', 'http://10.0.0.5:8787/?pin=1&naam=Ünïcode-telefoon', 'v'.repeat(150), 'w'.repeat(210)]) {
    const m = qrMatrix(text);
    const scale = 8; const margin = 4; const n = m.length; const size = (n + 2 * margin) * scale;
    const px = Buffer.alloc(size * size, 255);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) {
      for (let dy = 0; dy < scale; dy++) px.fill(0, ((y + margin) * scale + dy) * size + (x + margin) * scale, ((y + margin) * scale + dy) * size + (x + margin + 1) * scale);
    }
    const f = join(dir, 'q.pgm');
    writeFileSync(f, Buffer.concat([Buffer.from(`P5 ${size} ${size} 255\n`), px]));
    const out = execFileSync(process.env.BM_QR_PY, ['-I', '-c',
      'import cv2,sys;d=cv2.QRCodeDetector();t,_,_=d.detectAndDecode(cv2.imread(sys.argv[1],0));sys.stdout.buffer.write(t.encode())', f]).toString('utf8');
    assert.equal(out, text);
  }
});
