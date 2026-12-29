// The recorder bar's own behaviour, apart from drawing it (bar.js): its buttons, the chooser,
// arriving and leaving, the count-in, notes, speaker notes, the microphone level's life and
// the chooser's pictures. app.js creates one for the bar's window, and one for the bar docked
// in the main window's title bar, and passes each what main says and each new
// state. Its click listener runs before the shared one in actions.js and stops there for the
// chooser, so that is handled once, here. The floating bar's window takes the keyboard only
// while something is being typed (main/bar-window.js); everything else is done with the
// pointer.
import { closeMenus } from '../shared/menus.js';
import { chooser } from '../panel/sources.js';
import { foldChooser, stopFolding } from './bar.js';
import { listen, stop as stopListening } from './level.js';
import { countIn, counting, cancelCount, endCount, sawProblem, STARTING } from './countdown.js';
import { chime, CHIME_MS } from './chime.js';
import { bindBarPointer, bindHover } from './pointer.js';
import { loadPreviews } from '../shared/source-previews.js';
import { loadCameras } from './cameras.js';
import { PRESETS } from '../panel/practice.js';
import { clock } from '../shared/dom.js';
import { tooltipFor } from './tooltip.js';
import { canStart } from '../panel/tray-states.js';

// Phases in which the microphone is the recorder's and the bar shows the recording's controls.
const BUSY = ['starting', 'recording', 'paused', 'stopping'];
const LIVE = ['recording', 'paused'];
// The cards that ask before a recording is thrown away (bar.js askPop).
const ASKS = ['discard', 'restart'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// state(): the latest app state. render(force): redraw the bar. docked: in the main window.
export function createBarController(root, { state, render, docked = false }) {
  let shown = false;
  // Where the capsule's centre is in the window, from its top (main/bar-window.js): the
  // middle, except near the top of the screen, where the window can go no higher.
  let barY = 440;
  let barX = 400;
  // On Linux main says how much room there is above the bar on its display (its window is
  // fitted round the bar, so the window's top says nothing about it); 0 on Wayland,
  // where everything opens below. Elsewhere it is not said and the window's top is used.
  let room = null;
  const roomAbove = () => room ?? barY;
  // What shows beside the bar needs this much room above it; otherwise it goes below.
  const ROOM = 400;
  let reached = ''; // how far the page draws from the capsule's middle, as last said
  let windowsShown = ''; // the open windows the chooser's pictures were asked for
  const redraw = () => render(true);
  let dragging = false; // while dragged, what shows beside the bar does not change sides
  // A short line above the bar saying what just happened; it goes by itself.
  let said = '';
  let saidTimer = 0;
  let receiving = 0; // the timer that ends the title bar's arrival animation
  function say(text, ms = 3200) {
    said = text;
    clearTimeout(saidTimer);
    saidTimer = setTimeout(() => {
      said = '';
      redraw();
    }, ms);
    redraw();
  }
  // The session and moment belong to the field, even if Stop has already moved on.
  let note = null;
  let pendingNote = null;
  function endNote(action, field = root.querySelector('.rb-note input')) {
    if (!note) return;
    const { at, sessionId } = note;
    note = null;
    const text = field?.value.trim() || '';
    if (sessionId && (action === 'save' || (action === 'leave' && text))) {
      const markId = crypto.randomUUID();
      pendingNote = { markId, sessionId, at, written: !!text };
      window.bloom.command('mark', { text, at, sessionId, markId });
    }
    keyboard();
    redraw();
  }
  // The speaker notes: open or not, and their words kept as they are typed.
  let notesOpen = false;
  let notesKeys = false; // open and typed in: Esc gives the keyboard back, a press takes it again
  let saving = 0;
  function showNotes(open) {
    notesOpen = open;
    notesKeys = open;
    keyboard();
    redraw();
    if (open) root.querySelector('[data-speaker-notes]')?.focus();
  }
  // The floating bar's window takes the keyboard only while something is being typed; the
  // main window has it anyway.
  function keyboard() {
    if (!docked)
      window.bloom.ui('bar-keyboard', { on: note !== null || (notesOpen && notesKeys) || typingGoal });
  }
  // AI Assist's goal is being typed: the bar takes the keyboard from a press on the field
  // until the field is left or its card closes.
  let typingGoal = false;
  function typeGoal(on) {
    if (typingGoal === on) return;
    typingGoal = on;
    keyboard();
  }
  const busy = () => BUSY.includes(state()?.phase);

  // The level is heard only while the bar is up between recordings with the microphone on
  // and allowed, and never in an automated run (livePreviews) or once the count is done.
  function syncLevel() {
    const s = state();
    const wanted =
      !docked &&
      shown &&
      !!s?.livePreviews &&
      s.sources.mic &&
      s.permissions?.mic !== false &&
      !busy() &&
      counting() !== STARTING;
    if (wanted) listen(redraw);
    else stopListening();
  }
  // Main is told whether a count is running, so the record shortcut stops it rather than start
  // a second way at once (main/shortcuts.js).
  let countSaid = false;
  function sayCount() {
    const on = counting() !== 0;
    if (on === countSaid) return;
    countSaid = on;
    window.bloom.ui('bar-count', { on });
  }
  // A count that moves or ends: the bar is redrawn, and the level follows.
  const counted = () => {
    redraw();
    syncLevel();
    sayCount();
  };

  // name: 'display' (what to record), 'camera' (which camera, or none) or 'menu' (⋮).
  function openChooser(name) {
    typeGoal(false);
    stopFolding(root);
    chooser.close();
    chooser.toggle(name);
    if (name === 'camera') loadCameras(redraw);
    // Asking: Keep recording has the keyboard where the bar has it (docked), so Enter keeps it.
    if (ASKS.includes(name)) {
      redraw();
      root.querySelector('[data-confirm="keep"]')?.focus({ preventScroll: true });
      return;
    }
    if (name === 'display') {
      // It opens on what is being recorded now, with fresh windows and their pictures.
      chooser.show(state()?.sources.window ? 'windows' : 'displays');
      window.bloom.command('refreshWindows');
      loadPreviews(redraw);
    }
    redraw();
  }
  // wait: how long a pick stays lit before the chooser folds away.
  function closeChooser(wait = 0) {
    typeGoal(false);
    if (chooser.isOpen()) foldChooser(root, render, wait);
  }

  // Only this bar's own Discard or Start over can complete its request.
  let pendingDiscard = null;
  const discarded = (s, sessionId) =>
    s.recordings.some((r) => r.sessionId === sessionId && Number.isFinite(r.discardedAt));

  // Closing lets the bar slide away first.
  function close() {
    endCount(counted); // a count must not start a recording behind a bar that has gone
    const gone = () => window.bloom.ui('bar-close');
    if (reduced()) return gone();
    root.classList.add('leaving');
    setTimeout(gone, 150);
  }
  // Record counts in on its own button, chimes (unless Settings turned it off) and starts;
  // the bar stays as the recording's controls. Pressed during the count, it stops the count,
  // unless that press is the second click of the one that began it.
  const DOUBLE_CLICK_MS = 300;
  function record(detail = 0) {
    // Keyboard and assistive clicks have no pointer click count.
    if (cancelCount(counted, { notWithin: detail > 0 ? DOUBLE_CLICK_MS : 0 })) return;
    countIn(counted, {
      chime() {
        stopListening(); // the microphone is the recorder's from here
        if (state()?.prefs?.startChime === false) return 0;
        chime();
        return CHIME_MS;
      },
      canRecord: () => !state()?.reselect,
      start() {
        window.bloom.command('start');
        if (docked) redraw(); // no longer cancellable
      },
      problem: () => state()?.problem,
    });
  }

  let pointer = null; // the floating bar's pointer (pointer.js)
  if (docked) bindHover(root, '.rb-dock');
  else
    pointer = bindBarPointer(root, {
      // Dragging folds the chooser; once dropped the bar is redrawn, as what shows beside it
      // may now belong on its other side.
      dragStart() {
        dragging = true;
        closeChooser();
      },
      dragEnd() {
        dragging = false;
        redraw();
      },
    });
  root.addEventListener('input', (event) => {
    if (event.target.dataset.speakerNotes === undefined) return;
    clearTimeout(saving);
    const value = event.target.value;
    saving = setTimeout(() => window.bloom.ui('set-pref', { key: 'speakerNotes', value }), 400);
  });

  // Enter clicks on each keydown. Space already clicks just once on release.
  root.addEventListener('keydown', (event) => {
    if (event.repeat && event.key === 'Enter' && event.target.dataset?.bar === 'start')
      event.preventDefault();
  });

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button');
      if (!target || target.disabled) return;
      tooltipFor(null); // a press needs no name
      const { bar, chooser: opens, pick, id, camera, cameraOff } = target.dataset;
      if (bar === 'close') close();
      if (target.dataset.pad === 'close') showNotes(false);
      // Stop with a note open: the note is saved first (commands arrive in order).
      if (target.dataset.command === 'stop') endNote('save');
      // AI Assist's sparkle: off before a recording; during one, what it is doing.
      const { assist } = target.dataset;
      if (assist === 'status')
        say('AI Assist is listening: tips appear here as you speak', 4200);
      if (target.closest('.rb-note-save')) {
        event.preventDefault();
        endNote('save');
      }
      // The ⋮ menu's own rows; Open Home, Settings and Quit are actions.js's.
      const { menu } = target.dataset;
      if (menu === 'note') window.bloom.ui('bar-note');
      // AI Assist from the menu, a checkbox: off when it is on; when off, on, with its goal and
      // presets open to choose from.
      if (menu === 'assist') {
        if (state()?.practice?.on) {
          window.bloom.command('setPractice', { revision: state().practiceRevision, on: false });
          closeChooser();
        } else {
          window.bloom.command('setPractice', { revision: state().practiceRevision, on: true });
          openChooser('assist');
        }
      }
      // A preset fills the goal (actions.js); a field already typed in shows it too.
      if (target.dataset.preset !== undefined) {
        const field = root.querySelector('[data-practice-goal]');
        if (field) field.value = PRESETS[target.dataset.preset]?.[1] ?? field.value;
      }
      if (menu === 'notes') showNotes(!notesOpen);
      if (target.closest('.rb-pop.menu') && menu !== 'assist') closeChooser();
      if (bar === 'start') record(event.detail);
      // The ask's answers: keep recording, or throw this one away (engine: discardRecording).
      // data-confirm, not data-ask: docked in the main window, data-ask is Ask AI (actions.js).
      const { confirm: answer } = target.dataset;
      if (answer === 'keep') closeChooser();
      if (answer === 'discard' || answer === 'restart') {
        closeChooser();
        const { sessionId, phase } = state();
        if (sessionId && LIVE.includes(phase) && !pendingDiscard) {
          const requestId = crypto.randomUUID();
          pendingDiscard = { sessionId, requestId, answer };
          window.bloom.command('discardRecording', { sessionId, requestId });
        }
      }
      if (opens) {
        if (chooser.current() === opens) closeChooser();
        else openChooser(opens);
      }
      // The picture's shape, size or mirroring: the list stays open for the next choice.
      const { camSet, value, camCorner } = target.dataset;
      if (camCorner) window.bloom.ui('camera-place', { corner: camCorner });
      if (camSet) window.bloom.ui('camera-set', { key: camSet, value: camSet === 'camMirror' ? value === 'true' : value });
      // A camera turns the picture on with that camera; "Camera off" takes it away.
      if (camera !== undefined) window.bloom.ui('camera-pick', { id: camera });
      if (cameraOff !== undefined) window.bloom.command('setCamera', { value: false });
      if (camera !== undefined || cameraOff !== undefined) closeChooser(350);
      if (pick) {
        if (pick === 'window') window.bloom.command('chooseWindow', { id });
        else window.bloom.command('setSource', { key: pick, value: id });
        closeChooser(550); // the choice lights first
      }
      if (opens || pick) event.stopPropagation(); // not for actions.js as well
    },
    true,
  );

  // Writing a note: Enter saves (the form), Esc leaves it, and a click away keeps what was
  // typed.
  root.addEventListener('submit', (event) => {
    if (event.target.dataset.form !== 'bar-note') return;
    event.preventDefault();
    event.stopPropagation();
    endNote('save');
  }, true);
  root.addEventListener('keydown', (event) => {
    if (!event.target.dataset?.camCorner || event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 96 : 24;
    const move = {
      ArrowLeft: { dx: -step, dy: 0 },
      ArrowRight: { dx: step, dy: 0 },
      ArrowUp: { dx: 0, dy: -step },
      ArrowDown: { dx: 0, dy: step },
    }[event.key];
    if (!move) return;
    event.preventDefault();
    window.bloom.ui('camera-place', move);
  });

  // The ⋮ menu's rows take the arrow keys as well as Tab: Down and Up move from row to row,
  // round from the last to the first, Home and End go to either end. From ⋮ itself, with the
  // menu open, Down goes to the first row and Up to the last.
  root.addEventListener('keydown', (event) => {
    const more = event.target.closest?.('[data-chooser="menu"]');
    if (!more && !event.target.closest?.('.rb-pop.menu')) return;
    const menu = root.querySelector('.rb-pop.menu');
    const rows = [...(menu?.querySelectorAll('.rbp-row') || [])].filter((row) => !row.disabled);
    if (!rows.length) return;
    const at = more ? -1 : rows.indexOf(event.target.closest('.rbp-row'));
    const to = more
      ? { ArrowDown: 0, ArrowUp: rows.length - 1 }[event.key]
      : { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    rows[(to + rows.length) % rows.length].focus();
  });
  // cancelCount clears the start timer before we dismiss anything or redraw.
  function cancelledByEscape() {
    document.body.querySelector('dialog[open]')?.close('cancel');
    closeMenus(root);
    if (chooser.isOpen()) {
      stopFolding(root);
      typeGoal(false);
      chooser.close();
    }
    counted();
    root.querySelector('[data-bar="start"]')?.focus({ preventScroll: true });
  }
  // A redraw can leave focus on the body, outside the bar's key handler.
  if (docked)
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      if (!cancelCount(cancelledByEscape)) {
        if (event.target !== document.body || !ASKS.includes(chooser.current()) ||
            document.body.querySelector('dialog[open]')) return;
        // Folding returns focus to the opener only when focus is inside the card.
        root.querySelector('[data-confirm="keep"]')?.focus({ preventScroll: true });
        closeChooser();
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  // Esc, while the bar has the keyboard (a note, the speaker notes, AI Assist's goal; the main
  // window for the docked controls): leaves a note unwritten, folds what is open, in the
  // title bar stops a count, and in the floating bar's speaker notes gives the keyboard back to
  // the app it was in, with the notes left open.
  root.addEventListener('keydown', (event) => {
    if (docked && event.key === 'Tab' && ASKS.includes(chooser.current())) {
      const buttons = [...root.querySelectorAll('[data-confirm]')];
      if (!buttons.length) return;
      event.preventDefault();
      const at = buttons.indexOf(event.target);
      const step = event.shiftKey ? -1 : 1;
      buttons[(at + step + buttons.length) % buttons.length].focus();
      return;
    }
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
    if (!docked && event.target.dataset?.speakerNotes !== undefined) {
      notesKeys = false;
      keyboard();
      event.target.blur();
      return;
    }
    if (note !== null && !ASKS.includes(chooser.current())) endNote('cancel');
    else if (chooser.isOpen()) {
      event.preventDefault(); // the document handler must not close it a second time
      closeChooser();
    }
  });
  // A press on AI Assist's goal, or on speaker notes left with Esc: the keyboard is taken, then
  // the field is given it.
  root.addEventListener(
    'pointerdown',
    (event) => {
      const pad = event.target.closest?.('[data-speaker-notes]');
      if (pad && notesOpen && !notesKeys) {
        notesKeys = true;
        keyboard();
        setTimeout(() => pad.focus(), 0);
        return;
      }
      const field = event.target.closest?.('[data-practice-goal]');
      if (!field || typingGoal) return;
      typeGoal(true);
      setTimeout(() => field.focus(), 0);
    },
    true,
  );
  root.addEventListener('focusout', (event) => {
    if (event.target.dataset?.practiceGoal !== undefined) typeGoal(false);
  });
  root.addEventListener('focusout', (event) => {
    const row = event.target.closest?.('.rb-note');
    if (!row || !note) return;
    // Focus moving within the field's own row is not leaving it.
    if (event.relatedTarget?.closest?.('.rb-note') === row) return;
    endNote('leave', row.querySelector('input'));
  });

  // The ask's card points at its button: its right end a little past it, inside the window.
  // Laid out from its place in the page (offsetLeft), not its box, which grows as it enters.
  function placeAsk() {
    const pop = root.querySelector('.rb-pop.ask');
    const button = pop && root.querySelector(`.rb[data-chooser="${chooser.current()}"]`);
    if (!button) return;
    pop.style.left = '0px';
    const box = button.getBoundingClientRect();
    const centre = box.left + box.width / 2;
    const width = pop.offsetWidth;
    const left = Math.max(8, Math.min(centre + 40 - width, window.innerWidth - 8 - width));
    pop.style.left = `${Math.round(left - pop.offsetLeft)}px`;
    pop.style.setProperty('--tail', `${Math.round(centre - left)}px`);
  }

  return {
    // How the bar is drawn now: which side things open on, what was just said, the note being
    // written, the speaker notes.
    options: () => ({
      below: docked || roomAbove() < ROOM,
      said,
      note: note?.at ?? null,
      notes: notesOpen,
      docked,
    }),
    // What main says about the window: 'shown' each time it appears, 'hidden' when it goes,
    // and 'pose' with where the capsule sits in it, how big and how solid.
    message({ type, x, y, scale, opacity, text, at, entrance, room: above, mid, dragRegion }) {
      // On Wayland the compositor moves the bar's window by the capsule.
      if (type === 'system') document.body.classList.toggle('bar-region', !!dragRegion);
      // The main window's title bar is about to receive the floating bar: its controls fade
      // in as it arrives.
      if (type === 'handoff' && docked && !reduced()) {
        root.classList.remove('receiving');
        void root.offsetWidth;
        root.classList.add('receiving');
        clearTimeout(receiving);
        receiving = setTimeout(() => root.classList.remove('receiving'), 420);
      }
      if (type === 'say' && typeof text === 'string') say(text);
      // Where the pointer is, when main could not be sure the page heard it arrive.
      if (type === 'pointer' && Number.isFinite(x) && Number.isFinite(y)) pointer?.at(x, y);
      // The record shortcut, pressed during the count.
      if (type === 'cancel-count') cancelCount(counted);
      if (type === 'notes') showNotes(!notesOpen);
      // The camera picture's ⋯ or right-click: its options are in the camera list.
      if (type === 'cameras' && chooser.current() !== 'camera') openChooser('camera');
      // Add a note: the moment is kept from now; the field opens and takes the keyboard.
      if (type === 'note' && Number.isFinite(at)) {
        if (!note || !root.querySelector('.rb-note input')?.value.trim())
          note = { at, sessionId: state().sessionId };
        redraw();
        root.querySelector('.rb-note input')?.focus();
      }
      // The bar's whole pose, every time any of it changes (main/bar-window.js): where the
      // capsule sits in the window, its size and how solid it is. Nothing is kept from before.
      if (type === 'pose') {
        const wasBelow = roomAbove() < ROOM;
        barY = y;
        barX = x;
        room = Number.isFinite(above) ? above : null;
        if (Number.isFinite(mid)) root.style.setProperty('--stack-mid', `${mid}px`);
        root.style.setProperty('--bar-x', `${x}px`);
        root.style.setProperty('--bar-y', `${y}px`);
        root.style.setProperty('--bar-scale', String(scale));
        root.style.setProperty('--bar-opacity', String(opacity));
        // Redrawn only when what shows beside it has to change sides.
        if (!dragging && wasBelow !== roomAbove() < ROOM) redraw();
      }
      if (type === 'shown') {
        shown = true;
        redraw();
        if (!reduced() && entrance) {
          root.classList.remove('arriving');
          void root.offsetWidth; // play the entrance again
          root.classList.add('arriving');
          setTimeout(() => root.classList.remove('arriving'), 460);
        }
        syncLevel();
      }
      // Hidden, the page is left at rest, so nothing stale shows when it next appears.
      if (type === 'hidden') {
        if (note) endNote('leave');
        pendingNote = null;
        pendingDiscard = null;
        notesOpen = false;
        said = '';
        shown = false;
        endCount(counted);
        chooser.close();
        root.classList.remove('leaving', 'arriving');
        root.querySelector('.is-hover')?.classList.remove('is-hover');
        syncLevel();
        redraw();
        window.bloom.ui('bar-hidden'); // main lets the chooser's pictures go
      }
    },
    // After each redraw: how far the bar and what it has open reach from the capsule's middle,
    // said when it changes. On Linux main fits the window round it; everywhere the tip card
    // keeps clear of it.
    drawn() {
      if (docked) {
        // The workspace replaces the whole tree on each redraw. Disable only siblings
        // along the path to the confirmation, leaving the dialog itself interactive.
        const ask = root.querySelector('.rb-pop.ask');
        if (!ask) return;
        ask.setAttribute('aria-modal', 'true');
        for (let node = ask; node !== root; node = node.parentElement)
          for (const sibling of node.parentElement.children)
            if (sibling !== node) sibling.inert = true;
        return;
      }
      placeAsk();
      const boxes = [...root.querySelectorAll('.rbar, .rb-above > *, .rb-below > *')]
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width && box.height);
      if (!boxes.length) return;
      const reach = {
        up: barY - Math.min(...boxes.map((b) => b.top)),
        down: Math.max(...boxes.map((b) => b.bottom)) - barY,
        left: barX - Math.min(...boxes.map((b) => b.left)),
        right: Math.max(...boxes.map((b) => b.right)) - barX,
      };
      for (const key in reach) reach[key] = Math.ceil(reach[key]);
      const key = JSON.stringify(reach);
      if (key === reached) return;
      reached = key;
      window.bloom.ui('bar-reach', reach);
    },
    // Called with each new state, before it is drawn.
    stateChanged() {
      const s = state();
      if (!s.practice?.on) typeGoal(false);
      // The recording ended while a note was open: the moment and its words are kept.
      if (note && (!LIVE.includes(s.phase) || s.sessionId !== note.sessionId)) endNote('save');
      if (pendingNote && s.lastMarkId === pendingNote.markId) {
        const { written, at, sessionId } = pendingNote;
        pendingNote = null;
        if (!discarded(s, sessionId))
          say(written ? `Note at ${clock(at)} saved` : `Moment at ${clock(at)} kept`);
      }
      // The recording ended some other way while an ask was open: there is nothing to ask.
      if (!LIVE.includes(s.phase) && ASKS.includes(chooser.current())) chooser.close();
      if (pendingDiscard) {
        const { sessionId, requestId, answer } = pendingDiscard;
        const result = s.discardResult;
        const matched = result?.requestId === requestId;
        if (
          s.phase === 'stopped' ||
          (s.sessionId && s.sessionId !== sessionId) ||
          (s.phase === 'stopping' && !discarded(s, sessionId)) ||
          (matched && result.sessionId !== sessionId)
        ) {
          pendingDiscard = null;
        } else if (matched && (answer === 'discard' || canStart(s))) {
          pendingDiscard = null;
          if (discarded(s, sessionId)) {
            if (answer === 'discard') say('Recording discarded');
            else if (!counting()) record();
          }
        }
      }
      if (s.reselect) endCount();
      if (busy()) {
        // The recording began: the button is Stop now, and the screen chooser has gone.
        endCount();
        if (['display', 'assist'].includes(chooser.current())) chooser.close();
      }
      // A start that was refused: the reason shows, so the button comes back with it. Only a
      // problem that came after the start was sent says so (countdown.js).
      sawProblem(s.problem);
      syncLevel();
      sayCount();
      // New windows while the chooser is open: their pictures are asked for.
      const windows = s.windows.list.map((w) => w.id).join();
      if (chooser.isOpen() && windows !== windowsShown) {
        windowsShown = windows;
        loadPreviews(redraw);
      }
    },
  };
}
