import { esc, clock, logo, button, problems, keys } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { sources } from './sources.js';
import { practiceSetup } from './practice.js';
import {
  stateHeader,
  stateBody,
  resultCard,
  pending,
  attention,
  canStart,
  currentCard,
} from './tray-states.js';

export function permissions(s) {
  return /* HTML */ `<div class="panel-permissions">
    ${[
      ['screen', 'Screen and system audio'],
      ['mic', 'Microphone'],
    ]
      .map(
        ([key, label]) =>
          /* HTML */ `<div class="perm">
            <div>
              <b>${label}</b
              ><small
                >${
                  key === 'screen'
                    ? 'One macOS permission; system audio stays optional.'
                    : 'Optional, for your narration.'
                }</small
              >
            </div>
            ${
              s.permissions[key]
                ? '<span class="chip ok">Allowed</span>'
                : button(
                    'setPermission',
                    'Allow',
                    `data-key="${key}" data-value="true"`,
                    s.account.status !== 'signed-in',
                  )
            }
          </div>`,
      )
      .join('')}${button('checkPermission', 'Check again')}<button
      class="btn quiet"
      data-ui="open-settings"
    >
      System Settings
    </button>
  </div>`;
}

// Ready to record: what will be captured, Practice mode, then Start.
function ready(s) {
  const blocked =
    !s.permissions.screen || (s.sources.mic && !s.permissions.mic);
  return /* HTML */ `${sources(s)}${practiceSetup(s)}${blocked ? permissions(s) : ''}
    <button
      class="btn pri capture-start"
      data-command="start"
      ${s.account.status !== 'signed-in' || blocked || s.reselect ? 'disabled' : ''}
    >
      <span class="brandname">${logo}<span>Record</span></span>
    </button>`;
}

// The two latest recordings, one click from the tray.
function recent(s, needsSetup) {
  // Only what can be opened and played; a recording still being processed has its own card.
  const ready = s.recordings.filter((r) => r.status === 'ready').slice(0, 2);
  if (needsSetup || !canStart(s) || !ready.length) return '';
  return /* HTML */ `<span class="label">Recent</span> ${ready
      .map(
        (r) =>
          /* HTML */ `<button
            class="rc"
            data-ui="open-main"
            data-id="${esc(r.id)}"
          >
            <span class="shot"></span
            ><span class="rc-copy"
              ><b>${esc(r.title)}</b><small>${clock(r.duration)}</small></span
            >
          </button>`,
      )
      .join('')}`;
}

export function panel(s) {
  const needsSetup =
    s.account.status !== 'signed-in' && ['idle', 'finished'].includes(s.phase);
  // Out of reach is not signed out: someone who has signed in is told what is wrong.
  const unreachable = s.account.status === 'offline';
  const setup = /* HTML */ `<div class="panel-setup">
    <p class="soft" role="status">
      ${
        s.account.status === 'checking'
          ? 'Checking your connection…'
          : unreachable
            ? 'Record.md can’t reach VideoDB. Check your connection.'
            : 'Finish setup to start recording.'
      }
    </p>
    <button class="btn capture-start" disabled>Record</button>
    ${
      unreachable
        ? '<button class="btn" data-command="checkConnection">Try again</button>'
        : '<button class="btn" data-ui="open-onboarding">Finish setup</button>'
    }
  </div>`;
  const between = canStart(s);
  return /* HTML */ `<section class="panel">
    <h1 class="sr-only">Record.md</h1>
    <header class="ph ${attention(s) ? 'warn' : ''}">
      ${stateHeader(s) || `<span class="brandname">${logo} Record.md</span>`}<button
        class="panel-open"
        data-ui="open-main"
        data-view="home"
        aria-label="Open Home"
        title="Open Home"
        ${s.account.status !== 'signed-in' ? 'disabled' : ''}
      >
        ${icon('window')}
      </button>
    </header>
    <div class="pb">
      ${problems(s)}${
        s.hint === 'first-recording' && s.phase === 'idle' && !needsSetup
          ? `<p class="panel-hint" role="status">Start your first recording here. ${keys.record} works from anywhere.</p>`
          : ''
      }${resultCard(s)}${currentCard(s)}${
        needsSetup ? setup : between ? ready(s) : stateBody(s)
      }${recent(s, needsSetup)}${pending(s)}
    </div>
    <footer class="pf">
      <button class="link" data-ui="quit">Quit</button
      ><button
        class="panel-gear"
        data-ui="open-preferences"
        aria-label="Settings"
        title="Settings"
        ${s.account.status !== 'signed-in' ? 'disabled' : ''}
      >
        ${icon('settings')}
      </button>
    </footer>
  </section>`;
}
