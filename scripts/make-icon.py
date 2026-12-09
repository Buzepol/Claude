#!/usr/bin/env python3
"""Maakt local/macos/AppIcon.icns: rood 'REC'-lampje op een grafietblauw afgerond vlak.
Alleen standaardbibliotheek (zlib/struct); draai opnieuw als het ontwerp verandert:
    python3 scripts/make-icon.py
"""
import struct
import sys
import zlib
from pathlib import Path

BG = (0x1F, 0x25, 0x30)
RING = (0x33, 0x3C, 0x4C)
REC = (0xFF, 0x3B, 0x3B)


def png(size: int) -> bytes:
    s = size
    margin = s * 0.08
    radius = s * 0.22
    cx = cy = s / 2
    dot = s * 0.22
    rows = []
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            px, py = x + 0.5, y + 0.5
            # afgeronde rechthoek met anti-aliasing via afstand tot de rand
            dx = max(margin + radius - px, 0, px - (s - margin - radius))
            dy = max(margin + radius - py, 0, py - (s - margin - radius))
            inside = radius - (dx * dx + dy * dy) ** 0.5
            if px < margin or px > s - margin or py < margin or py > s - margin:
                a = 0.0
            else:
                a = max(0.0, min(1.0, inside + 0.5))
            col = BG
            d = ((px - cx) ** 2 + (py - cy) ** 2) ** 0.5
            ring = max(0.0, min(1.0, (dot * 1.35) - d + 0.5)) - max(0.0, min(1.0, (dot * 1.2) - d + 0.5))
            if ring > 0:
                col = tuple(round(c1 * (1 - ring) + c2 * ring) for c1, c2 in zip(col, RING))
            k = max(0.0, min(1.0, dot - d + 0.5))
            if k > 0:
                col = tuple(round(c1 * (1 - k) + c2 * k) for c1, c2 in zip(col, REC))
            row += bytes((*col, round(a * 255)))
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)

    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xFFFFFFFF)

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', s, s, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', raw) + chunk(b'IEND', b''))


def icns(entries) -> bytes:
    body = b''.join(t + struct.pack('>I', len(d) + 8) + d for t, d in entries)
    return b'icns' + struct.pack('>I', len(body) + 8) + body


if __name__ == '__main__':
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / 'local' / 'macos' / 'AppIcon.icns')
    sizes = [(b'ic07', 128), (b'ic08', 256), (b'ic09', 512), (b'ic10', 1024)]
    out.write_bytes(icns([(t, png(n)) for t, n in sizes]))
    print(f'{out} ({out.stat().st_size} bytes)')
