import { h, toast, copy, keyStyle, colorSwatches, COLOR_HEX, textOn } from '../ui.js';
import { get, post, patch, del, message } from '../api.js';

export async function render(view, { state }) {
  const isAdmin = state.auth?.kind === 'admin';
  const isLocal = state.info.instance === 'local';
  view.append(h('h1', {}, 'Knoppen'));
  if (!isAdmin) {
    view.append(h('div', { class: 'panel' }, h('p', {}, 'Knoppen beheren kan alleen met het admin-wachtwoord.'), h('a', { class: 'btn primary', href: '#/login' }, 'Inloggen als admin')));
    return;
  }
  const settings = (await get('settings')).settings;
  const base = isLocal ? `http://127.0.0.1:${settings.port}` : `${location.origin}${location.pathname.replace(/\/[^/]*$/, '')}`;
  const key = settings.apiKey;
  let buttons = (await get('buttons')).buttons;

  const list = h('ul', { class: 'btn-list' });
  const draw = () => list.replaceChildren(...buttons.map(item));

  // ---------- nieuw ----------
  let newColor = 'green';
  const newName = h('input', { placeholder: 'Naam, bijv. Applaus', maxlength: 60, required: true });
  view.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { button } = await post('buttons', { name: newName.value, color: newColor });
        buttons.push(button); newName.value = ''; draw();
      } catch (err) { toast(message(err), { error: true }); }
    },
  }, h('h2', {}, 'Nieuwe knop'), h('label', {}, 'Naam', newName), colorSwatches(newColor, (c) => { newColor = c; }),
  h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Knop toevoegen'))));

  view.append(h('div', { class: 'banner warn' },
    'Let op: de Companion-URL\'s hieronder bevatten de API-key. Deel ze niet. Na "API-key vernieuwen" (Instellingen) moet je ze opnieuw in Companion plakken.'),
  !isLocal ? h('div', { class: 'banner warn' }, 'Je bekijkt de online instance. Companion hoort met de lokale server te praten: kopieer de URL\'s bij voorkeur vanaf de Mac (http://127.0.0.1:8787).') : null);

  view.append(list);
  view.append(h('div', { class: 'panel' }, h('h2', {}, 'Overige Companion-acties'),
    companionCard('Ongedaan maken', `${base}/api/undo?key=${key}`, 'UNDO', '#444444', '#ffffff'),
    companionCard('Sessie starten', `${base}/api/session/start?key=${key}&name=Opname`, 'START', '#1f7a35', '#ffffff', 'Vervang "Opname" door een naam, of gebruik een Companion-variabele.'),
    companionCard('Sessie stoppen', `${base}/api/session/stop?key=${key}`, 'STOP', '#7a1f22', '#ffffff'),
    companionCard('Status (voor feedback)', `${base}/api/status?key=${key}`, 'STATUS', '#222222', '#ffffff', 'Geeft JSON terug met session, count, last en sync. Gebruik in Companion een GET-actie met "JSON Response Data Variable" om bijvoorbeeld het aantal markers op een knop te tonen.')));
  draw();

  function item(b) {
    const li = h('li', { class: 'btn-item' + (b.active ? '' : ' inactive'), 'data-id': b.id });
    const preview = h('div', { class: 'key key-sm', style: keyStyle(b.color) }, b.name);
    const name = h('input', { value: b.name, maxlength: 60, 'aria-label': 'Naam' });
    const note = h('input', { value: b.default_note, maxlength: 2000, placeholder: 'Standaardnotitie (optioneel)', 'aria-label': 'Standaardnotitie' });
    const active = h('input', { type: 'checkbox', checked: !!b.active });
    const save = async (p) => {
      try {
        Object.assign(b, (await patch(`buttons/${b.id}`, p)).button);
        preview.textContent = b.name; Object.assign(preview.style, keyStyle(b.color));
        li.classList.toggle('inactive', !b.active);
      } catch (err) { toast(message(err), { error: true }); }
    };
    name.addEventListener('change', () => save({ name: name.value }));
    note.addEventListener('change', () => save({ default_note: note.value }));
    active.addEventListener('change', () => save({ active: active.checked ? 1 : 0 }));
    const comp = h('div', { class: 'hidden' });
    const handle = h('span', { class: 'handle', title: 'Slepen om te verplaatsen', 'aria-hidden': 'true' }, '⋮⋮');
    dragify(li, handle);
    li.append(handle, preview, h('div', { class: 'btn-fields' },
      h('div', { class: 'row' }, h('label', {}, 'Naam', name), h('label', {}, 'Notitie', note)),
      colorSwatches(b.color, (c) => save({ color: c })),
      h('div', { class: 'actions' },
        h('label', { style: { margin: 0, color: 'var(--text)' } }, active, ' Actief'),
        h('span', { class: 'muted tc' }, `ID ${b.id}`),
        h('button', { class: 'btn small', type: 'button', onclick: () => { comp.classList.toggle('hidden'); } }, 'Kopieer voor Companion'),
        h('button', { class: 'btn small', type: 'button', title: 'Omhoog', 'aria-label': 'Omhoog', onclick: () => move(b, -1) }, '↑'),
        h('button', { class: 'btn small', type: 'button', title: 'Omlaag', 'aria-label': 'Omlaag', onclick: () => move(b, 1) }, '↓'),
        h('button', {
          class: 'btn small danger', type: 'button',
          onclick: async () => {
            if (!window.confirm(`Knop "${b.name}" verwijderen? Companion-knoppen met deze URL werken dan niet meer. Bestaande markers blijven bewaard.`)) return;
            try { await del(`buttons/${b.id}`); buttons = buttons.filter((x) => x.id !== b.id); draw(); } catch (err) { toast(message(err), { error: true }); }
          },
        }, 'Verwijder')),
      comp));
    comp.append(companionCard(b.name, `${base}/api/m/${b.id}?key=${key}`, b.name, COLOR_HEX[b.color], textOn(b.color)));
    return li;
  }

  async function saveOrder() {
    try { buttons = (await post('buttons/reorder', { ids: buttons.map((b) => b.id) })).buttons; draw(); } catch (e) { toast(message(e), { error: true }); }
  }
  function move(b, dir) {
    const i = buttons.indexOf(b); const j = i + dir;
    if (j < 0 || j >= buttons.length) return;
    [buttons[i], buttons[j]] = [buttons[j], buttons[i]];
    draw(); saveOrder();
  }

  // Drag & drop met pointer events (muis en touch).
  function dragify(li, handle) {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      li.classList.add('dragging');
      const onMove = (ev) => {
        const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.btn-item');
        if (!over || over === li) return;
        const r = over.getBoundingClientRect();
        list.insertBefore(li, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
      };
      const onUp = () => {
        li.classList.remove('dragging');
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        const ids = [...list.children].map((x) => x.dataset.id);
        if (ids.join() !== buttons.map((b) => b.id).join()) {
          buttons = ids.map((id) => buttons.find((b) => b.id === id));
          saveOrder();
        }
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  }
}

function companionCard(title, url, text, bg, fg, extra) {
  const line = (label, value) => [h('span', { class: 'muted' }, label), h('code', {}, value), h('button', { class: 'btn small', type: 'button', onclick: () => copy(value) }, 'Kopieer')];
  return h('div', { class: 'companion' },
    h('div', { class: 'row', style: { alignItems: 'center', marginBottom: '8px' } },
      h('strong', {}, title),
      h('div', { style: { flex: '0 0 auto' } }, h('button', { class: 'btn small primary', type: 'button', onclick: () => copy(url) }, 'Kopieer URL'))),
    h('div', { class: 'kv' },
      line('Verbinding', 'Generic: HTTP Requests'),
      line('Actie', 'GET'),
      line('URL', url),
      line('Knoptekst', text),
      line('Achtergrond', String(bg).toUpperCase()),
      line('Tekstkleur', String(fg).toUpperCase())),
    extra ? h('p', { class: 'muted', style: { marginBottom: 0 } }, extra) : null);
}
