const { safeError } = require('./errors');
const { canStart } = require('./model');

// Display names need not be unique. A remembered choice must still have
// its original id and name. Only a first launch without a choice defaults.
function pickDisplay(displays, current, last) {
  if (current) return displays.some((d) => d.id === current) ? current : '';
  if (!last?.id) return displays[0]?.id || '';
  const exact = displays.find((d) => d.id === last.id && d.name === last.name);
  return exact?.id || '';
}

const UNAVAILABLE = 'A selected recording source is unavailable. Choose it again.';

// Device discovery may outlive a tray opening, account switch or recording start.
// Only update choices while the same account is still between recordings.
function createSourceDiscovery(ctx, recorder) {
  let pending = null;
  const available = () =>
    ctx.get().account.status === 'signed-in' &&
    canStart(ctx.get()); // the last recording being processed is no reason to wait

  function refresh({ preparing = false, fresh = false, currentStart = () => true } = {}) {
    if (!available() || !currentStart()) return Promise.resolve(false);
    const scope = ctx.scope();
    if (pending?.scope === scope) {
      return fresh
        ? pending.promise.then(() => refresh({ preparing, currentStart }))
        : pending.promise;
    }
    const current = () => currentStart() && available() && ctx.scope() === scope;
    if (preparing) ctx.set({ recorder: { status: 'preparing', message: '' } });
    const promise = Promise.resolve()
      .then(async () => {
        try {
          if (!current()) return false;
          const channels = await recorder.channels();
          if (!current()) return false;
          const state = ctx.get();
          const { sources } = state;
          const previous = state.channels.displays.find((d) => d.id === sources.screen);
          const last = ctx.lastDisplay?.();
          const screen = pickDisplay(channels.displays, sources.screen, last);
          const changed = previous && !channels.displays.some(
            (d) => d.id === previous.id && d.name === previous.name,
          );
          const lost = !sources.window && (
            changed || (!screen && (sources.screen || last?.id))
          );
          // Refreshes, including a reconnect with a reused id, cannot grant consent.
          const reselect = state.reselect || (lost ? UNAVAILABLE : '');
          const missing =
            recorder.permissions().screen && !channels.displays.length;
          const message =
            'No displays are available. Quit and reopen Record.md after allowing screen recording.';
          ctx.set({
            channels,
            permissions: recorder.permissions(),
            sources: {
              ...sources,
              screen: sources.screen || screen,
              microphone: channels.mics.some((c) => c.id === sources.microphone)
                ? sources.microphone
                : channels.mics[0]?.id || '',
            },
            recorder: missing
              ? {
                  status: 'failed',
                  message,
                }
              : { status: 'ready', message: '' },
            reselect,
            ...(reselect || missing
              ? { problem: { kind: 'source', message: reselect || message } }
              : ['source', 'recorder-busy'].includes(ctx.get().problem?.kind)
                ? { problem: null } // the recorder is free again: its warning goes
                : {}),
          });
          return !missing;
        } catch (error) {
          const safe = safeError(error);
          if (current())
            ctx.set({
              recorder: {
                status: 'failed',
                message: safe.message,
                // Another app holds the recorder: tried again until it lets go (access.js).
                ...(safe.code === 'recorder-busy' ? { busy: true } : {}),
              },
            });
          return false;
        }
      })
      .finally(() => {
        if (pending?.promise === promise) pending = null;
      });
    pending = { scope, promise };
    return promise;
  }
  return { refresh };
}

module.exports = { createSourceDiscovery, pickDisplay, UNAVAILABLE };
