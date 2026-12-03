// The recorder bar's ⋮ menu: what the menu-bar icon offers, for when that icon cannot be seen
// (a MacBook's notch can hide it), kept short. Adding a note is here rather than a button.
// state: the app's state. canStart(state): a recording may start. act: what each item does.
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
    { label: 'Open Record.md', click: act.open },
    { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: act.settings },
    { type: 'separator' },
    { label: 'Quit Record.md', accelerator: 'CmdOrCtrl+Q', click: act.quit },
  ];
}

module.exports = { barMenu };
