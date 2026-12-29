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

const NO_DISPLAYS =
  'No displays are available. Quit and reopen Record.md after allowing screen recording.';

function sourceWarning({ permissions, channels, reselect }) {
  return permissions.screen && !channels.displays.length ? NO_DISPLAYS : reselect;
}

// The recorder can renumber identical monitors after an unplug. An unchanged
// pair is useful only if it still identifies a single display across the change.
function displayLost(before, after, id, removals) {
  const selected = before.find((d) => d.id === id);
  if (!selected) return false;
  const matches = (a, b) => a.id === b.id && a.name === b.name;
  if (!after.some((d) => matches(d, selected))) return true;
  const subset = after.every((d) => before.some((old) => matches(old, d)));
  // A known removal must be accounted for by other displays disappearing.
  if (removals && (!subset || before.length - after.length < removals)) return true;
  if (subset && before.length === after.length) return false;
  const ambiguous = (list) =>
    list.filter((d) => d.name === selected.name || d.id === id).length > 1;
  return ambiguous(before) || ambiguous(after);
}

// Device discovery may outlive a tray opening, account switch or recording start.
// Only update choices while the same account is still between recordings.
function createSourceDiscovery(ctx, recorder) {
  let pending = null;
  let removals = 0;
  const available = () =>
    ctx.get().account.status === 'signed-in' &&
    canStart(ctx.get()); // the last recording being processed is no reason to wait

  function refresh({
    preparing = false, fresh = false, currentStart = () => true, keepProblem = false,
  } = {}) {
    if (!available() || !currentStart()) return Promise.resolve(false);
    const scope = ctx.scope();
    if (pending?.scope === scope && pending.currentStart()) {
      return fresh
        ? pending.promise.then(() => refresh({ preparing, currentStart, keepProblem }))
        : pending.promise;
    }
    // A list requested before a removal cannot settle the new display set.
    const observed = removals;
    const current = () =>
      observed === removals && currentStart() && available() && ctx.scope() === scope;
    if (preparing) ctx.set({ recorder: { status: 'preparing', message: '' } });
    const promise = Promise.resolve()
      .then(async () => {
        try {
          if (!current()) return false;
          const channels = await recorder.channels();
          if (!current()) return false;
          const state = ctx.get();
          const { sources } = state;
          const last = ctx.lastDisplay?.();
          const screen = pickDisplay(channels.displays, sources.screen, last);
          const lost = !sources.window && (
            (!screen && (sources.screen || last?.id)) ||
            displayLost(state.channels.displays, channels.displays, sources.screen, observed)
          );
          // Refreshes, including a reconnect with a reused id, cannot grant consent.
          const reselect = state.reselect || (lost ? UNAVAILABLE : '');
          const permissions = recorder.permissions();
          const missing = permissions.screen && !channels.displays.length;
          const message = sourceWarning({ permissions, channels, reselect });
          removals = 0;
          ctx.set({
            channels,
            permissions,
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
            ...(!keepProblem && (message
              ? { problem: { kind: 'source', message } }
              : ['source', 'recorder-busy'].includes(ctx.get().problem?.kind)
                ? { problem: null } // the recorder is free again: its warning goes
                : {})),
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
    pending = { scope, promise, currentStart };
    return promise;
  }
  return {
    refresh,
    displayRemoved() {
      removals++;
    },
  };
}

module.exports = { createSourceDiscovery, pickDisplay, sourceWarning, UNAVAILABLE };
