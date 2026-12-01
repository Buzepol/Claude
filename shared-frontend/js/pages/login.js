import { h, toast } from '../ui.js';
import { post, message } from '../api.js';
import { refreshInfo, go } from '../app.js';

export function render(view, { state }) {
  const info = state.info;
  const box = h('div', { class: 'panel login' });
  view.append(box);

  if (info.needsSetup && info.localhost) {
    const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
    const pw2 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
    box.append(
      h('h1', {}, 'Welkom'),
      h('p', {}, 'Kies een admin-wachtwoord. Daarmee beheer je knoppen en instellingen. Tikken en sessies starten kan op deze Mac ook zonder inloggen.'),
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          if (pw.value !== pw2.value) return toast('De wachtwoorden zijn niet gelijk.', { error: true });
          try {
            await post('setup', { password: pw.value });
            await refreshInfo();
            go('#/live');
          } catch (err) { toast(message(err), { error: true }); }
        },
      }, h('label', {}, 'Wachtwoord (min. 8 tekens)', pw), h('label', {}, 'Herhaal wachtwoord', pw2),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Wachtwoord instellen'))),
    );
    return;
  }

  let modePin = info.instance === 'local' && !info.localhost;
  const body = h('div');
  const tabs = h('div', { class: 'tabs' });
  const draw = () => {
    tabs.replaceChildren(
      h('button', { class: 'btn', type: 'button', 'aria-pressed': String(modePin), onclick: () => { modePin = true; draw(); } }, 'Apparaat (PIN)'),
      h('button', { class: 'btn', type: 'button', 'aria-pressed': String(!modePin), onclick: () => { modePin = false; draw(); } }, 'Admin'),
    );
    const secret = h('input', modePin
      ? { type: 'password', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]*', required: true }
      : { type: 'password', autocomplete: 'current-password', required: true });
    const name = h('input', { type: 'text', maxlength: 40, placeholder: 'bijv. iPhone regie', value: localStorage.getItem('bm-device') || '' });
    body.replaceChildren(h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          if (name.value) { try { localStorage.setItem('bm-device', name.value); } catch { /* privémodus */ } }
          await post('login', modePin ? { pin: secret.value, deviceName: name.value } : { password: secret.value, deviceName: name.value || undefined });
          await refreshInfo();
          go('#/live');
        } catch (err) { toast(message(err), { error: true }); }
      },
    },
    h('label', {}, modePin ? 'PIN' : 'Wachtwoord', secret),
    h('label', {}, 'Naam van dit apparaat (zichtbaar als bron van markers)', name),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Inloggen'))));
    secret.focus();
  };
  box.append(h('h1', {}, 'Inloggen'), tabs, body);
  draw();
}
