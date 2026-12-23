// Recording a single window instead of a display: which windows there are, which one is
// chosen, and what happens when it has gone. A chosen window that is no longer there is
// never replaced by the whole display; the person is asked again.
const { canStart } = require('./model');

const GONE = 'That window has closed. Choose what to record.';

function createWindowSource(ctx, recorder) {
  // Whenever a recording may start, as for the other sources (engine.js).
  const between = () => canStart(ctx.get());
  const chosen = () => ctx.get().sources.window;
  const recording = () => ['recording', 'paused'].includes(ctx.get().phase);

  // Read the open windows afresh. Their ids last only as long as the recorder process.
  // Resolves true only when the list was read for the account that is still signed in.
  async function refresh(currentStart = () => true) {
    if (typeof recorder.windows !== 'function') return false;
    const scope = ctx.scope();
    const found = await recorder.windows();
    if (!currentStart() || scope !== ctx.scope()) return false;
    // The window being recorded stays in the list even if it is off screen for a moment,
    // so its name stays on the panel.
    const current =
      !between() && ctx.get().windows.list.find((w) => w.id === chosen());
    const list =
      current && !found.windows.some((w) => w.id === current.id)
        ? [current, ...found.windows]
        : found.windows;
    ctx.set({ windows: { supported: found.supported, list } });
    if (chosen() && !found.windows.some((w) => w.id === chosen()) && between())
      ctx.set({
        reselect: GONE,
        problem: { kind: 'source', message: GONE },
      });
    return true;
  }

  return {
    refresh,
    // True when Start may go ahead: no window is chosen, or the chosen one is still there.
    async ready(currentStart) {
      if (ctx.get().reselect) return false;
      if (!chosen()) return true;
      // A window that could not be checked is not recorded.
      return (await refresh(currentStart)) && !!chosen() && !ctx.get().reselect;
    },
    commands: {
      // While recording a window: carry on with another one, without stopping.
      async switchWindow({ id }) {
        if (!recording() || !chosen() || id === chosen()) return;
        await refresh();
        if (!ctx.get().windows.list.some((w) => w.id === id)) {
          ctx.set({
            problem: {
              kind: 'source',
              message: 'That window is not open any more. Choose another.',
            },
          });
          return;
        }
        await recorder.switchWindow(id);
        // Stopped while the switch was under way: the next recording keeps its own choice.
        if (!recording()) return;
        ctx.set({
          sources: { ...ctx.get().sources, window: id },
          problem: null,
        });
      },
      // Hidden: the recording shows a plain card instead of the window until it is shown again.
      async setWindowHidden({ value }) {
        if (!recording() || !chosen()) return;
        await recorder.setWindowEnabled(!value);
        ctx.set({ windowHidden: value });
      },
      refreshWindows: () => refresh(),
      // '' goes back to recording the display.
      chooseWindow({ id }) {
        if (!between()) return;
        const { channels, sources, reselect } = ctx.get();
        if (!id && (reselect || !channels.displays.some((d) => d.id === sources.screen)))
          return;
        if (id && !ctx.get().windows.list.some((w) => w.id === id)) return;
        ctx.set({
          sources: { ...ctx.get().sources, window: id },
          reselect: '',
          ...(ctx.get().problem?.kind === 'source' ? { problem: null } : {}),
        });
      },
    },
  };
}

module.exports = { createWindowSource, GONE };
