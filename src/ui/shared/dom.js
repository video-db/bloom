import { mark } from './mark.js';
export const esc = (value = '') =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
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
export const keys = MAC
  ? { record: '⇧⌘R', mark: '⇧⌘M', settings: '⌘,', agent: '⌘K' }
  : {
      record: 'Ctrl+Shift+R',
      mark: 'Ctrl+Shift+M',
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
export const problems = (s) =>
  `${s.problem ? /* HTML */ `<div class="note" role="alert">${esc(s.problem.message)}</div>` : ''}${s.notice ? /* HTML */ `<div class="note" role="status">${esc(s.notice)}</div>` : ''}${s.prefError ? /* HTML */ `<div class="note" role="alert">${esc(s.prefError)}</div>` : ''}`;
