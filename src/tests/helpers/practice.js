// Practice mode tests: timers the test moves by hand, and live connections it speaks into.
const { flush } = require('./fixture');

// Timers the test moves by hand, and a wall clock that moves with them.
function manualTime() {
  let now = 1_700_000_000_000;
  let serial = 0;
  const pending = new Map();
  const timers = {
    setTimeout(fn, ms) {
      const id = ++serial;
      pending.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (id) => pending.delete(id),
    setInterval(fn, ms) {
      const id = ++serial;
      const run = () => {
        pending.set(id, { fn: () => (run(), fn()), at: now + ms });
      };
      run();
      return id;
    },
    clearInterval: (id) => pending.delete(id),
  };
  async function advance(ms) {
    const until = now + ms;
    await flush();
    await flush();
    for (;;) {
      const next = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      pending.delete(next[0]);
      now = next[1].at;
      next[1].fn();
      await flush();
      await flush();
    }
    now = until;
    await flush();
  }
  return { clock: () => now, timers, advance, now: () => now };
}

// A live connection the test speaks into.
function socket() {
  const queue = [];
  let wake = null;
  return {
    connectionId: 'ws-1',
    closed: false,
    say(msg) {
      queue.push(msg);
      wake?.();
    },
    async *receive() {
      while (!this.closed) {
        if (!queue.length) await new Promise((r) => (wake = r));
        wake = null;
        while (queue.length) yield queue.shift();
      }
    },
    close() {
      this.closed = true;
      wake?.();
    },
  };
}

module.exports = { manualTime, socket };
