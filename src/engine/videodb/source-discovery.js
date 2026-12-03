const { safeError } = require('./errors');
const { canStart } = require('./model');

// The display a recording starts on: the one chosen last time when it is connected (same id
// and name, else the same name, else the same id, since ids may follow the order displays are
// found in on Windows and Linux), else the current choice, else the first.
function pickDisplay(displays, current, last) {
  const one = (test) => {
    const found = displays.filter(test);
    return found.length === 1 ? found[0] : null;
  };
  const remembered =
    (last?.id &&
      (one((d) => d.id === last.id && d.name === last.name) ||
        (last.name && one((d) => d.name === last.name)) ||
        one((d) => d.id === last.id))) ||
    null;
  if (remembered) return remembered.id;
  if (displays.some((d) => d.id === current)) return current;
  return displays[0]?.id || '';
}

// Device discovery may outlive a tray opening, account switch or recording start.
// Only update choices while the same account is still between recordings.
function createSourceDiscovery(ctx, recorder) {
  let pending = null;
  const available = () =>
    ctx.get().account.status === 'signed-in' &&
    canStart(ctx.get()); // the last recording being processed is no reason to wait

  function refresh({ preparing = false, fresh = false } = {}) {
    if (!available()) return Promise.resolve(false);
    const scope = ctx.scope();
    if (pending?.scope === scope) {
      return fresh
        ? pending.promise.then(() => refresh({ preparing }))
        : pending.promise;
    }
    const current = () => available() && ctx.scope() === scope;
    if (preparing) ctx.set({ recorder: { status: 'preparing', message: '' } });
    const promise = Promise.resolve()
      .then(async () => {
        try {
          const channels = await recorder.channels();
          if (!current()) return false;
          const sources = ctx.get().sources;
          const missing =
            recorder.permissions().screen && !channels.displays.length;
          const message =
            'No displays are available. Quit and reopen Record.md after allowing screen recording.';
          ctx.set({
            channels,
            permissions: recorder.permissions(),
            sources: {
              ...sources,
              screen: pickDisplay(
                channels.displays,
                sources.screen,
                ctx.lastDisplay?.(),
              ),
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
            ...(missing
              ? { problem: { kind: 'source', message } }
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

module.exports = { createSourceDiscovery, pickDisplay };
