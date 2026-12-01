// DOM-helpers zonder framework.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // alleen voor eigen, veilige SVG
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

let toastTimer;
export function toast(text, { error = false, ms = 2600 } = {}) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast' + (error ? ' err' : ''), role: 'status' }, text);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Gekopieerd');
}

export const COLOR_HEX = {
  green: '#3db34a', red: '#e0393e', purple: '#9b59d0', orange: '#f08c28',
  yellow: '#f2d03b', white: '#e8e8e8', blue: '#3b82f6', cyan: '#2bc4d6',
};
export const COLOR_NL = {
  green: 'Groen', red: 'Rood', purple: 'Paars', orange: 'Oranje', yellow: 'Geel', white: 'Wit', blue: 'Blauw', cyan: 'Cyaan',
};
export const COLORS = Object.keys(COLOR_HEX);

export function textOn(color) {
  const hex = COLOR_HEX[color] || '#888888';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.55 ? '#111111' : '#ffffff';
}

export function keyStyle(color) {
  return { background: COLOR_HEX[color] || '#555', color: textOn(color) };
}

export function colorSwatches(current, onPick) {
  return h('div', { class: 'colors', role: 'group', 'aria-label': 'Kleur' },
    COLORS.map((c) => h('button', {
      type: 'button', class: 'swatch', title: COLOR_NL[c], 'aria-label': COLOR_NL[c], 'aria-pressed': String(c === current),
      style: { background: COLOR_HEX[c] },
      onclick: (e) => {
        e.currentTarget.parentElement.querySelectorAll('.swatch').forEach((s) => s.setAttribute('aria-pressed', 'false'));
        e.currentTarget.setAttribute('aria-pressed', 'true');
        onPick(c);
      },
    })));
}

export function download(filename, text, type = 'text/plain') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export const slug = (s) => String(s || 'sessie').normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'sessie';

export function confirmAction(text) {
  return window.confirm(text);
}
