import { mark } from './mark.js';
export const esc = (value = '') =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
// Markup where every value is escaped unless it is markup already: html`…` itself, or raw()
// for markup made here (icons). A value cannot be left unescaped by forgetting esc().
class Markup {
  constructor(text) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
}
export const raw = (text) => new Markup(String(text));
const part = (value) =>
  value instanceof Markup
    ? value.text
    : Array.isArray(value)
      ? value.map(part).join('')
      : value == null
        ? ''
        : esc(value);
export const html = (strings, ...values) =>
  new Markup(strings.reduce((out, text, i) => out + text + (i < values.length ? part(values[i]) : ''), ''));
export const clock = (seconds = 0) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
// Shortcut names as this computer writes them: the Mac's symbols, or Ctrl on Windows and Linux.
const PLATFORM = globalThis.navigator?.platform || '';
export const MAC = /Mac/i.test(PLATFORM);
// Where Record.md's icon sits: the Mac's menu bar, Windows' taskbar, Ubuntu's top bar.
export const trayPlace = MAC
  ? 'menu bar'
  : /Win/i.test(PLATFORM)
    ? 'taskbar'
    : 'top bar';
// The tray panel's shortcut where Settings and setup list the keys. Linux sets no key for it, as
// GNOME records the screen with Ctrl+Alt+Shift+R (main/shortcuts.js): the person adds their own,
// which docs/guide.md walks through.
export const panelKey = MAC
  ? { name: 'Open the menu-bar panel', key: '⌥⇧⌘R' }
  : /Win/i.test(PLATFORM)
    ? { name: 'Open the panel', key: 'Ctrl+Alt+Shift+R' }
    : { name: 'Open the panel', key: '', hint: 'add a keyboard shortcut that runs record-md --toggle-panel' };
export const keys = MAC
  ? { record: '⇧⌘R', mark: '⇧⌘M', tray: '⌥⇧⌘R', settings: '⌘,', agent: '⌘K' }
  : {
      record: 'Ctrl+Shift+R',
      mark: 'Ctrl+Shift+M',
      tray: 'Ctrl+Alt+Shift+R',
      settings: 'Ctrl+,',
      agent: 'Ctrl+K',
    };

// The Record.md mark, drawn inline so the letter takes the text colour of where it sits.
export const logo = mark('', 'bloom-logo');
export const button = (command, label, args = '', disabled = false) =>
  /* HTML */ `<button
    class="btn"
    data-command="${command}"
    ${args}
    ${disabled ? 'disabled' : ''}
  >
    ${label}
  </button>`;
// inPlace: a page updated in place (the recorder bar) keeps role="alert"; a page drawn whole
// marks its alerts data-alert, and the page's announcer says them (announce.js).
export const problems = (s, { inPlace = false } = {}) => {
  const alert = inPlace ? 'role="alert"' : 'data-alert';
  return `${s.problem ? /* HTML */ `<div class="note" ${alert}>${esc(s.problem.message)}</div>` : ''}${s.notice ? /* HTML */ `<div class="note" role="status">${esc(s.notice)}</div>` : ''}${s.prefError ? /* HTML */ `<div class="note" ${alert}>${esc(s.prefError)}</div>` : ''}`;
};
