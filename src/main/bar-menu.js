// The recorder bar's ⋮ menu: what the menu-bar icon offers, for when that icon cannot be seen
// (a MacBook's notch can hide it), kept short. Adding a note is here rather than a button.
// state: the app's state. canStart(state): a recording may start. act: what each item does.
// Returns the menu's template.
function barMenu(state, { canStart, act }) {
  const recording = ['recording', 'paused'].includes(state.phase);
  const assist = state.practice; // only with an engine that has AI Assist mode
  return [
    ...(recording
      ? [{ label: 'Add a note…', accelerator: 'Shift+CmdOrCtrl+M', click: act.note }]
      : []),
    ...(assist
      ? [
          {
            label: 'AI Assist mode',
            type: 'checkbox',
            checked: !!assist.on,
            // For the next recording: chosen before it starts.
            enabled: canStart(state),
            click: () => act.assist(!assist.on),
          },
        ]
      : []),
    { label: 'Speaker notes', click: act.notes },
    { type: 'separator' },
    { label: 'Open Home', click: act.open },
    { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: act.settings },
    { type: 'separator' },
    { label: 'Quit Record.md', accelerator: 'CmdOrCtrl+Q', click: act.quit },
  ];
}

// Where the menu opens: clear of the bar, so it never covers ⋮ or Record.
// at: the ⋮ button in its window: { x, top, bottom, below } (below: the bar is at the top of
// the screen or in the title bar, so the menu hangs under it). Returns popup()'s options.
const GAP = 6;
// The system draws the menu, so its height is the system's: these are close, not exact.
const ROW = { darwin: 22, other: 26 };
const SEPARATOR = { darwin: 11, other: 9 };
const EDGE = 5; // the padding inside the menu's own border
function menuAt(menu, at, platform = process.platform) {
  const ok = ['x', 'top', 'bottom'].every((k) => Number.isFinite(at?.[k]));
  if (!ok) return {}; // at the pointer, as the system does by default
  const x = Math.round(at.x);
  if (at.below) return { x, y: Math.round(at.bottom + GAP) };
  // Above the bar. macOS can put a named item at a point: the last one, just over the bar.
  if (platform === 'darwin')
    return {
      x,
      y: Math.round(at.top - GAP - EDGE - ROW.darwin),
      positioningItem: menu.length - 1,
    };
  const separators = menu.filter((item) => item.type === 'separator').length;
  const height =
    (menu.length - separators) * ROW.other + separators * SEPARATOR.other + 2 * EDGE;
  return { x, y: Math.round(at.top - GAP - height) };
}

module.exports = { barMenu, menuAt };
