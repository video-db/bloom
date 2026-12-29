const { ServiceError } = require('./errors');
const { canSignOut, canStart } = require('./model');
const { createSourceDiscovery } = require('./source-discovery');

// Who is signed in, what macOS allows, and whether the recorder is ready. These are three
// separate answers: a key that VideoDB accepted stays accepted even if the recorder or the
// library then fails, so neither failure is ever reported as a bad key.
function createAccess(
  ctx,
  {
    service,
    recorder,
    library,
    recover,
    restoreLive = () => {},
    leave = () => {},
    stay = () => {},
    browserSignIn = null,
    busyRetryMs = 15000,
    beforeLibrary = null, // see engine.js
  },
) {
  let checking = false;
  const discovery = createSourceDiscovery(ctx, recorder);

  // Starts the recorder and finds what it can capture. Runs only after sign-in. When another
  // VideoDB app holds the recorder, it is tried again every so often, so Record.md is ready by
  // itself once that app closes.
  let busyTimer = null;
  let reconnect = 0;
  async function prepareRecorder() {
    const ready = await discovery.refresh({ preparing: true });
    if (!ready && ctx.get().recorder.busy) whenFree();
    return ready;
  }
  async function resumeRecorder(current) {
    try {
      const ready = await discovery.refresh({
        preparing: true, fresh: true, currentStart: current, keepProblem: true,
      });
      if (!current()) return;
      if (ready) await recover();
      else if (ctx.get().recorder.busy) whenFree(current);
    } catch {
      // Keep the sign-out refusal visible if listing the recordings also fails.
      if (current()) console.warn('[record] could not check saved recordings after sign-out was refused');
    }
  }
  function whenFree(resuming) {
    if (busyTimer) return;
    busyTimer = setTimeout(() => {
      busyTimer = null;
      const state = ctx.get();
      if (state.account.status !== 'signed-in' || !state.recorder.busy) return;
      if (resuming) return resumeRecorder(resuming);
      // A timer has no caller to hear a failure: it is shown as any command's would be.
      ctx.run(async () => {
        if (await prepareRecorder()) await recover();
      });
    }, busyRetryMs);
    busyTimer.unref?.();
  }
  function cancelReconnect() {
    reconnect++;
    clearTimeout(busyTimer);
    busyTimer = null;
  }

  async function checkPermission() {
    const previous = ctx.get().permissions;
    if (ctx.get().account.status === 'signed-in') await recorder.refreshNativePermissions?.();
    const permissions = recorder.permissions();
    ctx.set({ permissions });
    if (
      permissions.screen &&
      (!previous.screen ||
        !ctx.get().channels.displays.length ||
        (permissions.mic && !previous.mic))
    ) {
      await discovery.refresh({ preparing: true, fresh: true });
    }
  }

  async function connected(identity) {
    const changing = ctx.scope() && ctx.scope() !== identity.scopeId;
    if (changing) leave();
    ctx.switchScope(identity.scopeId);
    if (changing) {
      ctx.set({
        phase: 'idle', sessionId: null, elapsed: 0, upload: null, result: null, purpose: '',
      });
      // A fresh recorder asks again about retained live takes at startup.
      try {
        await recorder.shutdown();
      } catch {
        // Sign-in succeeded. Preparing the recorder below reports any startup problem.
        console.warn('[record] the recorder did not confirm shutdown');
      }
      stay();
    }
    restoreLive();
    recorder.restore?.(ctx.get().recordings, identity.scopeId);
    ctx.set({
      account: { status: 'signed-in', label: 'VideoDB account' },
      online: true,
      problem: null,
      permissions: recorder.permissions(),
    });
    const ready = await prepareRecorder();
    await library.refresh();
    // Recovery is background work; signing in and launching do not wait for it.
    if (ready) ctx.run(recover);
    // So is deleting what was discarded 7 days ago or more.
    if (library.clearDiscarded) ctx.run(library.clearDiscarded);
  }

  // `method` tells setup how the saved sign-in was made, so it can ask for the same again.
  const rejected = (error) =>
    ctx.set({
      account: {
        status: error.code === 'authentication' ? 'invalid' : 'offline',
        label: '',
        method: service.signInMethod?.() || null,
      },
    });
  async function bootstrap() {
    if (checking || !canStart(ctx.get())) return;
    checking = true;
    try {
      const cached = service.cachedIdentity?.();
      if (!cached) return;
      if (beforeLibrary && !ctx.scope()) {
        // Checking from now, so the first window waits for the answer as before; the library
        // and VideoDB's SDK are read once that window is under way.
        ctx.set({ account: { status: 'checking', label: '' } });
        await beforeLibrary();
        if (ctx.scope() || ctx.get().account.status !== 'checking') return;
      }
      if (!ctx.scope()) ctx.switchScope(cached.scopeId);
      ctx.set({ account: { status: 'checking', label: '' } });
      let identity;
      try {
        identity = await service.restore();
      } catch (error) {
        rejected(error);
        ctx.set({ online: false });
        throw error;
      }
      if (identity) await connected(identity);
    } finally {
      checking = false;
    }
  }
  // A saved recording may need sign-in before processing can continue.
  async function signInWith(work) {
    const state = ctx.get();
    const switching = state.account.status === 'signed-in';
    const allowed = switching ? canSignOut(state) : canStart(state);
    if (checking || !allowed)
      throw new ServiceError(
        'busy',
        'Changing accounts is available once the recording has been processed.',
      );
    cancelReconnect();
    checking = true;
    ctx.set({ account: { status: 'checking', label: '' }, problem: null });
    try {
      let identity;
      try {
        identity = await work();
      } catch (error) {
        if (!switching && ctx.scope()) ctx.set({ account: state.account });
        else if (error.browser && error.code !== 'network')
          ctx.set({ account: { status: 'signed-out', label: '' } });
        else rejected(error);
        throw error;
      }
      await connected(identity);
    } finally {
      checking = false;
    }
  }
  const commands = {
    refreshSources: () => discovery.refresh(),
    async signIn({ key }) {
      return signInWith(() => service.signIn(key));
    },
    // Sign in with VideoDB: the console's page opens in the browser and Record.md waits for it.
    async signInWithBrowser() {
      if (!browserSignIn?.available())
        throw new ServiceError(
          'unavailable',
          'Sign in with VideoDB isn’t available right now. Try again in a moment.',
        );
      // Clicked again while waiting: the same page opens again.
      if (browserSignIn.pending()) return browserSignIn.start();
      return signInWith(async () =>
        service.signInWithToken(await browserSignIn.start()),
      );
    },
    cancelSignIn() {
      browserSignIn?.cancel();
    },
    // Retry after the recorder failed to start. The account is untouched.
    async prepareRecorder() {
      if (
        ctx.get().account.status !== 'signed-in' ||
        ctx.get().recorder.status === 'preparing'
      )
        return;
      if (await prepareRecorder()) await recover();
    },
    async signOut() {
      if (checking || !canSignOut(ctx.get()))
        throw new ServiceError(
          'busy',
          'Sign out is available once the recording has been processed.',
        );
      // The recorder's waits end with it; nothing has failed.
      cancelReconnect();
      const attempt = reconnect;
      leave();
      try {
        await recorder.shutdown();
        await service.signOut();
      } catch (error) {
        if (attempt !== reconnect) return;
        stay({ resume: true });
        recorder.restore?.(ctx.get().recordings, ctx.scope());
        // The recorder can ask for a take as soon as it starts.
        void resumeRecorder(() => attempt === reconnect);
        throw error;
      }
      stay();
      ctx.switchScope(null);
      ctx.set({
        account: { status: 'signed-out', label: '' },
        sources: { ...ctx.get().sources, camera: false },
        recorder: { status: 'idle', message: '' },
        phase: 'idle',
        result: null,
        sessionId: null,
        problem: null,
      });
    },
    async checkConnection() {
      if (ctx.get().account.status !== 'signed-in') return bootstrap();
      const pending = service.pendingOperations();
      if (pending.some((op) => op.kind === 'collection'))
        await service.reconcileCollection();
      if (pending.some((op) => op.kind === 'session'))
        await service.reconcileSession();
      await library.refresh();
      ctx.set({ permissions: recorder.permissions() });
      await discovery.refresh();
      await recover();
    },
    checkPermission,
    async setPermission({ key, value }) {
      if (value) await recorder.requestPermission(key);
      await checkPermission();
    },
  };
  return {
    commands, bootstrap, cancelReconnect, dispose: cancelReconnect,
    displayRemoved: discovery.displayRemoved,
    checkDisplay: (currentStart) => discovery.refresh({ fresh: true, currentStart }),
  };
}

module.exports = { createAccess };
