// First run: Connect, Permissions, Ready. This file owns the flow: which step is showing,
// what moves on by itself, and what this window has asked macOS for. Views draw it
// (views.js); the engine owns the account, permissions and recorder.
import { connect, permissions, ready } from './views.js';
import { createPreviews } from './previews.js';
import { watchStatus } from '../shared/announce.js';
import { focusMark, findAgain } from '../shared/keep-focus.js';

const CONNECTED_PAUSE_MS = 650; // long enough to read "Connected", short enough not to wait

export function createOnboarding(root) {
  const previews = createPreviews();
  const sayStatus = watchStatus(); // each step is drawn whole (shared/announce.js)
  const flow = {
    step: 0,
    attempted: false, // this window started a sign-in
    screenAsked: false,
    screenReturned: false,
    micAsking: false,
    micAskedAt: 0,
    micDenied: false,
    browser: false, // this window started Sign in with VideoDB
    usageNotice: false, // Ready shows the line about usage data (noticeUsage)
  };
  let state = null;
  let shape = '';
  let advancing = null;
  let settle = false; // the next state answers a question this window asked macOS

  const signedIn = () => state?.account.status === 'signed-in';

  function draw() {
    if (flow.step === 0) return connect(state, flow);
    return flow.step === 1 ? permissions(state, flow) : ready(state, flow);
  }

  // When usage data is sent (a build that can send it, with Share usage data not switched off),
  // the Ready step says so once: it stays while this setup is open, and is remembered so it is
  // not shown again.
  const usageUnsaid = () =>
    !!state?.usageData && state.prefs.shareUsage !== false && !state.prefs.usageNoticeShown;
  function noticeUsage() {
    if (flow.step !== 2 || flow.usageNotice || !usageUnsaid()) return;
    flow.usageNotice = true;
    window.bloom.ui('set-pref', { key: 'usageNoticeShown', value: true });
  }

  function render() {
    if (!state) return;
    noticeUsage();
    const next = JSON.stringify([
      flow,
      state.account.status,
      state.account.method,
      state.problem,
      state.recorder,
      state.permissions,
      state.loginSupported,
      state.livePreviews,
      state.updated,
      state.prefs.openAtLogin,
      state.prefError,
    ]);
    if (next !== shape) {
      const doc = root.ownerDocument || document;
      const focused = root.contains(doc.activeElement) ? doc.activeElement : null;
      const mark = focusMark(focused);
      const step = drawnStep;
      root.innerHTML = draw();
      keepFocus(focused, mark, step !== flow.step);
      sayStatus(root);
      shape = next;
      drawnStep = flow.step;
    }
    const live = flow.step === 1 && state.livePreviews;
    previews.sync(root, {
      screen: live && state.permissions.screen,
      mic: live && state.permissions.mic,
    });
  }

  // Each step is drawn whole, so the keyboard is put back: on the same control (the Open at
  // login switch, a button that is still there), or, on a new step or when the control has
  // gone, on the step's heading, which takes the focus without becoming a Tab stop, as a new
  // page's does in the main window (shared/landing.js). The first step drawn is left alone.
  let drawnStep = null;
  function keepFocus(focused, mark, newStep) {
    if (!focused && !(newStep && drawnStep !== null)) return;
    const again = newStep ? null : findAgain(root, mark);
    const target = again || root.querySelector('h1');
    if (!target) return;
    if (target.tagName === 'H1' && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }

  function goTo(step) {
    flow.step = step;
    render();
  }

  // A sign-in that is accepted moves on by itself: there is nothing to decide.
  function followAccount() {
    if (signedIn() && flow.step === 0 && !advancing) {
      const pause = flow.attempted ? CONNECTED_PAUSE_MS : 0; // a restored sign-in has nothing to read
      advancing = setTimeout(() => {
        advancing = null;
        if (!signedIn()) return;
        flow.attempted = false;
        flow.browser = false;
        goTo(1);
      }, pause);
    }
    // Signed out, or the sign-in was refused: only the Connect step makes sense.
    if (!signedIn() && state.account.status !== 'checking' && flow.step > 0)
      flow.step = 0;
  }

  const actions = {
    browser() {
      // Clicked again while waiting: the engine opens the same page again.
      flow.browser = true;
      flow.attempted = true;
      window.bloom.command('signInWithBrowser');
      render();
    },
    'cancel-sign-in'() {
      window.bloom.command('cancelSignIn');
    },
    retry() {
      if (flow.browser) return actions.browser();
      window.bloom.command('checkConnection');
    },
    screen() {
      flow.screenAsked = true;
      flow.screenReturned = false;
      window.bloom.command('setPermission', { key: 'screen', value: true });
      window.bloom.ui('open-settings', { key: 'screen' });
      render();
    },
    mic() {
      flow.micAsking = true;
      flow.micAskedAt = Date.now();
      window.bloom.command('setPermission', { key: 'mic', value: true });
      watchMic();
      render();
    },
    'change-account'() {
      // A deliberate sign-out is not a failed sign-in: nothing to explain.
      flow.attempted = false;
      flow.browser = false;
      window.bloom.command('signOut');
    },
    continue() {
      // Recording without a microphone is a choice, so the default follows it.
      if (!state.permissions.mic && state.prefs.defaultMic)
        window.bloom.ui('set-pref', { key: 'defaultMic', value: false });
      // Someone who has been through setup before does not need the tour again, unless the
      // line about usage data has not been shown yet.
      if (state.prefs.onboardingComplete && !usageUnsaid())
        return window.bloom.ui('onboarding-done');
      goTo(2);
    },
    back: () => goTo(1),
  };

  root.addEventListener('click', (event) => {
    const target = event.target.closest('[data-act]');
    if (target && !target.disabled) actions[target.dataset.act]?.();
  });
  // A switch in setup is a checkbox: it saves its preference when it changes.
  root.addEventListener('change', (event) => {
    const { pref } = event.target.dataset;
    if (pref && event.target.type === 'checkbox')
      window.bloom.ui('set-pref', { key: pref, value: event.target.checked });
  });

  // Coming back to the window is when a macOS answer can have changed.
  window.addEventListener('focus', () => {
    if (flow.step !== 1) return;
    settle = flow.screenAsked || flow.micAsking;
    window.bloom.command('checkPermission');
  });
  // The macOS microphone question does not always take focus away, so its answer may come
  // with no focus change. Look once a second while the question is open, and only then.
  let micWatch = null;
  const stopMicWatch = () => {
    clearInterval(micWatch);
    micWatch = null;
  };
  function watchMic() {
    if (micWatch) return;
    micWatch = setInterval(() => {
      if (flow.step === 1 && flow.micAsking) window.bloom.command('checkPermission');
      else stopMicWatch();
    }, 1000);
  }
  window.addEventListener('beforeunload', () => {
    previews.stop();
    stopMicWatch();
  });

  return {
    receive(next) {
      state = next;
      // The macOS microphone question takes focus; an update that arrives once this
      // window has it back is the answer.
      // While macOS is still asking, there is no answer to show yet.
      const decided =
        state.permissions.mic || state.permissions.micDecided !== false;
      const answered =
        flow.micAsking &&
        decided &&
        (state.permissions.mic ||
          (document.hasFocus() && Date.now() - flow.micAskedAt > 800));
      if (settle || answered) {
        settle = false;
        flow.screenReturned = flow.screenAsked && !state.permissions.screen;
        if (flow.micAsking && decided) {
          flow.micAsking = false;
          flow.micDenied = !state.permissions.mic;
        }
      }
      followAccount();
      render();
    },
  };
}
