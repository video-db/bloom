// Settings in the main window: grouped cards of rows, each a name, a one-line hint and its
// control. Only rows the running app can honour are shown.
import { esc, keys, MAC, panelKey } from '../shared/dom.js';
import { icon } from '../shared/icons.js';

// Linux has no login item Record.md can set, so the switch is not shown there.
const LINUX = /Linux/i.test(globalThis.navigator?.platform || '') && !MAC;

// A switch's hint is its description, so a screen reader reads it after the switch's name; a
// row with no hint describes nothing. status: the hint is said when it changes (the Version
// row's answer to Check for updates).
const row = (name, hint, control, { status = false } = {}) => {
  const described = /aria-describedby="(hint-[\w-]+)"/.exec(control)?.[1];
  const shown = hint
    ? control
    : control.replace(/\s*aria-describedby="hint-[\w-]+"/, '');
  const attrs = `${described ? ` id="${described}"` : ''}${status ? ' role="status"' : ''}`;
  return /* HTML */ `<div class="srow">
    <div><b>${name}</b>${hint ? `<small${attrs}>${hint}</small>` : ''}</div>
    ${shown}
  </div>`;
};

// A switch: role="switch" with aria-checked, as every switch in Record.md. data-value is what the
// next press sets, so it changes with each press; data-focus does not, so the keyboard stays
// on the switch when Settings is drawn again (shared/keep-focus.js).
const toggle = (s, key, label) =>
  /* HTML */ `<button
    class="tgl"
    role="switch"
    aria-checked="${!!s.prefs[key]}"
    data-pref="${key}"
    data-value="${!s.prefs[key]}"
    data-focus="pref-${key}"
    aria-label="${label}"
    aria-describedby="hint-${key}"
  ></button>`;

const choice = (s, key, label, options) =>
  /* HTML */ `<span class="seg" role="group" aria-label="${label}"
    >${options
      .map(
        ([value, text]) =>
          /* HTML */ `<button
            class="${s.prefs[key] === value ? 'on' : ''}"
            aria-pressed="${s.prefs[key] === value}"
            data-pref="${key}"
            data-value="${value}"
          >
            ${text}
          </button>`,
      )
      .join('')}</span
  >`;

const permission = (allowed) =>
  `<span class="chip ${allowed ? 'ok' : 'warn'}">${allowed ? 'Allowed' : 'Not allowed'}</span>`;

const recording = (s) =>
  /* HTML */ `<h2>Recording</h2>
    <div class="card">
      ${row(
        'Microphone on by default',
        'Your narration. You can still turn it off for one recording in the tray panel.',
        toggle(s, 'defaultMic', 'Microphone on by default'),
      )}
      ${row(
        'Include system audio by default',
        MAC
          ? 'Meetings and app sound. Covered by the same macOS permission as the screen.'
          : 'Meetings and app sound.',
        toggle(s, 'defaultSystemAudio', 'Include system audio by default'),
      )}
      ${row(
        'Recording quality',
        '720p is lighter and is ready sooner. 1080p keeps small text sharper. Used from your next recording.',
        choice(s, 'recordingQuality', 'Recording quality', [
          ['720p', '720p'],
          ['1080p', '1080p'],
        ]),
      )}
      ${row(
        'Transcribe new recordings',
        'Once a recording has been processed, so it can be read, summarised and searched. Uses VideoDB credits.',
        toggle(s, 'autoTranscribe', 'Transcribe new recordings'),
      )}
      ${row(
        'Show controls on screen while recording',
        'While recording, the recorder bar stays as Stop with the time, Pause, the microphone and the camera.',
        toggle(s, 'floatingControl', 'Show controls on screen while recording'),
      )}${row(
        'Chime when recording starts',
        'After the 3, 2, 1 on Record, a short chime says the recording has begun.',
        toggle(s, 'startChime', 'Chime when recording starts'),
      )}${row(
        'Show the controls in recordings',
        'Off: the controls stay out of the video and screenshots. On: they are recorded with the screen.',
        toggle(s, 'controlsInRecording', 'Show the controls in recordings'),
      )}
      ${row(
        'When a recording finishes',
        'What happens after Stop.',
        choice(s, 'whenFinished', 'When a recording finishes', [
          ['card', 'Show the card'],
          ['copy', 'Copy the link when ready'],
          ['open', 'Open the recording'],
        ]),
      )}
      ${row(
        'Shortcuts',
        `Start or stop <kbd>${keys.record}</kbd> · Add a note <kbd>${keys.mark}</kbd> · ${panelKey.name} ${
          panelKey.key ? `<kbd>${panelKey.key}</kbd>` : `(${panelKey.hint})`
        }`,
        '<span class="soft">Fixed for now</span>',
      )}
    </div>`;

// AI apps: VideoDB in Claude, ChatGPT and Cursor through their own pages, and in Claude Code
// and Codex through a command the person runs once. Record.md opens or copies; it writes no
// file of another app's. Main holds the addresses and the commands (main/links.js).
export const AI_COMMANDS = {
  'claude-code': 'claude mcp add --transport http --scope user videodb https://mcp.videodb.io/mcp',
  codex: 'codex mcp add videodb --url https://mcp.videodb.io/mcp',
};
const aiRow = (glyph, name, hint, action, command = '') =>
  /* HTML */ `<div class="srow ai-row">
    <span class="ai-ico">${icon(glyph)}</span>
    <div>
      <b>${name}</b><small>${hint}</small>${command
        ? `<code class="ai-cmd">${esc(command)}</code>`
        : ''}
    </div>
    ${action}
  </div>`;
const addTo = (key, app) =>
  /* HTML */ `<button class="btn sm ai-add" data-ui="open-link" data-key="${key}" aria-label="Add to ${app}">
    Add ${icon('external')}
  </button>`;
const copyCommand = (key, app) =>
  /* HTML */ `<button class="btn sm ai-copy" data-ui="copy-command" data-key="${key}" aria-label="Copy the command for ${app}">
    ${icon('copy')}<span>Copy command</span>
  </button>`;
const aiApps = () =>
  /* HTML */ `<h2 id="ai-apps" data-section="ai-apps">AI apps</h2>
    <div class="card">
      ${aiRow('chat', 'Claude', 'Ask about your recordings in Claude.', addTo('add-claude', 'Claude'))}
      ${aiRow('chat', 'ChatGPT', 'Ask about your recordings in ChatGPT.', addTo('add-chatgpt', 'ChatGPT'))}
      ${aiRow(
        'terminal',
        'Claude Code',
        'Run once in Terminal, then sign in from /mcp.',
        copyCommand('claude-code', 'Claude Code'),
        AI_COMMANDS['claude-code'],
      )}
      ${aiRow(
        'terminal',
        'Codex',
        'Run once in Terminal, then sign in from Codex.',
        copyCommand('codex', 'Codex'),
        AI_COMMANDS.codex,
      )}
      ${aiRow('code', 'Cursor', 'Use your recordings in Cursor.', addTo('add-cursor', 'Cursor'))}
    </div>
    <span class="soft ai-foot">Your recordings are in the Record.md Recordings collection in VideoDB.</span>`;

// Practice mode: where live tips appear, and what live transcription costs. The switch
// itself is in the tray panel, per recording. Only with an engine that has Practice mode.
const practice = (s) =>
  s.practice
    ? /* HTML */ `<h2>AI Assist mode</h2>
        <div class="card">
          ${row(
            'Show tips',
            'Where live tips appear. Only you see them.',
            choice(s, 'practiceTips', 'Show tips', [
              ['control', 'Beside the controls'],
              ['panel', 'In the panel'],
            ]),
          )}
          ${row(
            'Live transcription uses more credit',
            'AI Assist recordings are transcribed while you speak.',
            '<button class="page-link set-link" data-ui="get-api-key">Credit use</button>',
          )}
        </div>`
    : '';

const notifications = (s) =>
  /* HTML */ `<h2>Notifications</h2>
    <div class="card">
      ${row(
        'Link ready',
        'Only when Record.md is out of sight.',
        toggle(s, 'notifyLinkReady', 'Link ready notifications'),
      )}
      ${row(
        'Remind me about a long recording',
        'One reminder, so a forgotten recording does not keep running.',
        choice(s, 'nudgeMinutes', 'Reminder interval', [
          [0, 'Off'],
          [30, '30 min'],
          [45, '45 min'],
          [60, '1 hour'],
        ]),
      )}
    </div>`;

const permissions = (s) =>
  /* HTML */ `<h2>Permissions</h2>
    <div class="card">
      ${row(
        'Screen and system audio',
        'macOS permission. Needed to record.',
        permission(s.permissions.screen),
      )}
      ${row('Microphone', 'macOS permission.', permission(s.permissions.mic))}
      ${row(
        'Change permissions',
        'Opens System Settings, Privacy &amp; Security.',
        /* HTML */ `<span class="set-actions"
          ><button class="btn sm quiet" data-command="checkPermission">
            Check again</button
          ><button class="btn sm" data-ui="open-settings">
            Open System Settings
          </button></span
        >`,
      )}
    </div>`;

function account(s) {
  // Held back only while a recording is being made, or being processed right now. One
  // that needs recovery will not finish by itself, so it never stands in the way.
  const recording = !['idle', 'finished', 'processing-error'].includes(s.phase);
  const processing = s.pending.some((p) => p.status === 'processing');
  const busy = recording || processing;
  return /* HTML */ `<h2>Account</h2>
    <div class="card">
      ${row(
        'VideoDB account',
        busy
          ? `Connected. Sign out is available once the recording has ${recording && s.phase !== 'saving' ? 'stopped' : 'been processed'}.`
          : `Connected to VideoDB. After you sign out, this account’s notes and versions stay on ${MAC ? 'this Mac' : 'this computer'}.`,
        `<button class="btn sm" data-command="signOut" ${busy ? 'disabled' : ''}>Sign out</button>`,
      )}
    </div>`;
}

// The version and, in an installed Record.md, its updates: Check for updates, then Restart to
// update once a newer Record.md is downloaded and checked. Updates still install by themselves.
function version(s) {
  const u = s.update;
  const current = `Record.md ${esc(s.version)}`;
  if (!u) return row('Version', '', `<span class="soft">${current}</span>`);
  const next = u.version ? `Record.md ${esc(u.version)}` : 'A new Record.md';
  const at = u.checkedAt
    ? new Date(u.checkedAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';
  // The same moments that hold back Sign out: a recording being made or processed.
  const recording = !['idle', 'finished', 'processing-error'].includes(s.phase);
  const processing = s.pending.some((p) => p.status === 'processing');
  // A held-back button is described by the hint, so a screen reader landing on it says why.
  const described = 'aria-describedby="hint-update"';
  // Keep the same focus key as Check becomes Restart. Temporary holds use the click guard.
  const check = (label = 'Check for updates', disabled = false) =>
    `<button class="btn sm" data-focus="version-action" ${disabled ? `${described} ` : ''}data-ui="check-update" ${disabled ? 'aria-disabled="true"' : ''}>${label}</button>`;
  // Restart to update chosen while other work was under way: Record.md restarts once it ends,
  // so the button is off (still reached by the keyboard) and the hint says why.
  const waiting = u.waiting && !recording && !processing;
  const [hint, control] = {
    idle: [current, check()],
    checking: [current, check('Checking…', true)],
    current: [`${current} · Up to date${at ? ` · ${at}` : ''}`, check()],
    downloading: [`Downloading ${next}…`, check(undefined, true)],
    ready: [
      recording || processing
        ? `${next} is ready · after this recording`
        : waiting
          ? `${next} is ready · restarts when current work finishes`
          : `${next} is ready`,
      `<button class="btn sm pri" data-focus="version-action" ${described} data-ui="install-update" ${recording || processing || waiting ? 'aria-disabled="true"' : ''}>Restart to update</button>`,
    ],
    failed: [`${current} · Couldn’t check`, check()],
    // Moving the app is the Mac's remedy; on Windows and Linux it is installing again.
    unavailable: MAC
      ? [`${current} · Move Record.md to Applications to update`, '']
      : [`${current} · Record.md can’t update itself in this folder. Reinstall it to get updates.`, ''],
  }[u.state] || [current, check()];
  // After a check the hint is its answer ("Up to date", "Couldn’t check"), said when it comes;
  // before one it is only the version, which is not said each time Settings opens.
  return row('Version', hint, control, { status: !['idle', 'checking', 'unavailable'].includes(u.state) });
}

const general = (s) =>
  /* HTML */ `<h2>General</h2>
    <div class="card">
      ${row(
        'Appearance',
        MAC
          ? 'Follows macOS unless you choose.'
          : 'Follows the system unless you choose.',
        choice(s, 'appearance', 'Appearance', [
          ['system', 'System'],
          ['light', 'Light'],
          ['dark', 'Dark'],
        ]),
      )}
      ${LINUX ? '' : row(
        'Open Record.md when I log in',
        s.loginSupported ? '' : 'Available in the installed app.',
        s.loginSupported
          ? toggle(s, 'openAtLogin', 'Open Record.md when I log in')
          : '<span class="soft">Not available</span>',
      )}
      ${s.usageData
        ? row(
            'Share usage data',
            'Which features are used, never what you record.',
            toggle(s, 'shareUsage', 'Share usage data'),
          )
        : ''}
      ${s.version ? version(s) : ''}
    </div>`;

export function settings(s) {
  return /* HTML */ `<section class="set">
    <div class="settings-heading">
      <button
        class="icon-button"
        data-view="back"
        aria-label="Back"
        title="Back"
      >
        ←
      </button>
      <h1>Settings</h1>
    </div>
    <span class="soft set-note">Changes are saved as you make them.</span>
    ${recording(s)}${aiApps()}${practice(s)}${notifications(s)}${MAC ? permissions(s) : ''}${account(s)}${general(s)}
  </section>`;
}
