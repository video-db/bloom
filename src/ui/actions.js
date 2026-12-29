// Every click, form, field and key in the tray panel and the main window, as one delegated
// handler per event: markup names what it does (data-command, data-ui, data-view, …) and
// this file turns that into a command for the engine or a change to what the window shows.
import {
  bindCollectionActions,
  openCollection,
} from './workspace/collection-actions.js';
import { toast } from './shared/toast.js';
import { pendingEdits } from './shared/keep-focus.js';
import { settler } from './shared/settle.js';
import { announce } from './shared/announce.js';
import { chooser } from './panel/sources.js';
import { loadPreviews } from './shared/source-previews.js';
import {
  seek,
  startAt,
  playFrom,
  playhead,
  pausePlayer,
} from './workspace/player.js';
import {
  confirmRecordingAction,
  confirmRemoveVersion,
} from './workspace/dialogs.js';
import { cropForMake } from './workspace/make-look.js';
import { changesSomething, chosen, RECIPES } from './workspace/make.js';
import { PRESETS } from './panel/practice.js';
import { adjustCrop, bindCropDrag, editInset, withInset, STEP } from './workspace/crop-drag.js';
import { bindLaneDrag } from './workspace/lane-drag.js';
import { bindMakeSplit } from './workspace/make-split.js';
import { configOf, applyPlan, undoPlan, followUp } from './workspace/make-agent.js';
import { working } from './workspace/versions.js';
import {
  addZoom,
  addHide,
  zoomMarks,
  selected,
  setAmount,
  focusArgs,
} from './workspace/make-focus.js';
import { bindFocusKeys } from './workspace/focus-keys.js';
import { closeMenus, MENUS } from './shared/menus.js';
import { tabKey } from './shared/tabs.js';

// state: () => latest app state. browse: how Recordings is looked at. go: change view.
// render(force): redraw this window. onRecording(): the recording's page is the one shown.
export function bindActions(
  root,
  { state, browse, go, setTab, page, activeId, onRecording, render, closeOnEscape = false },
) {
  const openRecord = () =>
    state()?.recordings.find((r) => r.id === activeId()) || null;
  bindCollectionActions(root, { state, go });
  // The length of what Make shows: the recording, or its joined take.
  const duration = () => {
    const r = openRecord();
    return (r?.take?.status === 'ready' ? r.take.duration : r?.duration) || 0;
  };
  const finishCrop = () => {
    page.look.crop = cropForMake(page);
    page.cropping = null;
  };
  bindCropDrag(root, { page, render, now: playhead, duration });
  bindMakeSplit(root, { render });
  // Zooms, hidden parts and the person's own cuts are blocks on the lanes.
  const findSpan = (id) =>
    [...page.zooms, ...page.hides, ...page.manual].find((item) => item.id === id);
  const openSpan = (id, at) => {
    // The person's own cut opens its card under the lanes; Focus opens in its card.
    if (id.startsWith('cut')) page.selected = id;
    else {
      page.focus = id;
      page.open = 'focus';
    }
    page.tool = null;
    pausePlayer();
    seek(at);
  };
  let cuts = 0;
  const addCut = (from, to) => {
    const end = duration();
    const start = Math.max(0, Math.min(from, end - 0.5));
    const cut = {
      id: `cut-${++cuts}`,
      from: start,
      to: Math.min(to ?? start + 3, end),
    };
    page.manual = [...page.manual, cut].sort((a, b) => a.from - b.from);
    page.selected = cut.id;
  };
  bindLaneDrag(root, {
    find: findSpan,
    pick: openSpan,
    add(kind, at, to) {
      if (kind === 'zoom') addZoom(page, at, duration());
      if (kind === 'hide') addHide(page, at, duration());
      if (kind === 'cut') addCut(at, to);
      pausePlayer();
      seek(at);
    },
    trim: () => page.trim,
    setTrim: (next) => {
      page.trim = next;
    },
    remove: (id) => removeSpan(id),
    render,
  });
  // A zoom's frame and a hidden part's box on the video, from the keyboard.
  bindFocusKeys(root, { page, render, now: playhead, duration });
  // A block taken off its lane: a zoom, a hidden part or the person's own cut.
  const removeSpan = (id) => {
    if (id.startsWith('cut')) {
      page.manual = page.manual.filter((c) => c.id !== id);
      if (page.selected === id) page.selected = null;
      return;
    }
    page.zooms = page.zooms.filter((z) => z.id !== id);
    page.hides = page.hides.filter((h) => h.id !== id);
    if (page.focus === id) page.focus = null;
  };
  // One redraw after the last switch pressed, however many are pressed.
  let recheck = null;
  root.addEventListener('click', async (event) => {
    const target = event.target.closest('button');
    // aria-disabled: off, but still reached by the keyboard so its reason can be read.
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    // A switch shows its new state at once; the state that comes back confirms it. It says
    // its state with aria-checked (role="switch") or aria-pressed (a toggle button).
    if (target.hasAttribute('data-optimistic')) {
      const said = target.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed';
      const on = target.getAttribute(said) !== 'true';
      target.classList.toggle('on', on);
      target.classList.toggle('off', !on);
      target.setAttribute(said, String(on));
      // If the engine refuses, no state comes back: a redraw puts the truth back.
      clearTimeout(recheck);
      recheck = setTimeout(() => render(true), 600);
    }
    if (target.dataset.command) {
      const args = {};
      // data-flag carries a plain true/false for commands that take only that.
      if (target.dataset.flag !== undefined)
        args.value = target.dataset.flag === 'true';
      if (target.dataset.id) args.id = target.dataset.id;
      if (target.dataset.key) {
        args.key = target.dataset.key;
        args.value = target.dataset.value === 'true';
      }
      window.bloom.command(target.dataset.command, args);
    }
    if (target.dataset.ui) {
      const result = window.bloom.ui(target.dataset.ui, {
        ...(target.dataset.id ? { id: target.dataset.id } : {}),
        ...(target.dataset.key ? { key: target.dataset.key } : {}),
        ...(target.dataset.view ? { view: target.dataset.view } : {}),
        ...(target.dataset.version ? { version: target.dataset.version } : {}),
      });
      if (target.dataset.ui === 'copy-command' && (await result)) {
        const label = target.querySelector('span');
        // The new label is said too: a label changed in place is not read out.
        announce('Command copied');
        if (label) {
          label.textContent = 'Command copied';
          setTimeout(() => {
            if (label.isConnected) label.textContent = 'Copy command';
          }, 2000);
        }
      }
    }
    if (target.dataset.pref) {
      const { pref, value } = target.dataset;
      window.bloom.ui('set-pref', {
        key: pref,
        value:
          value === 'true' || value === 'false'
            ? value === 'true'
            : pref === 'nudgeMinutes'
              ? Number(value)
              : value,
      });
    }
    // Practice mode: the switch, and a preset that fills the goal.
    if (target.dataset.practice)
      window.bloom.command('setPractice', {
        revision: state().practiceRevision,
        on: target.dataset.practice === 'true',
      });
    if (target.dataset.preset && PRESETS[target.dataset.preset])
      window.bloom.command('setPracticeGoal', {
        revision: state().practiceRevision,
        text: PRESETS[target.dataset.preset][1],
      });
    // (The recorder bar opens, folds and picks from its own chooser: bar/controller.js.)
    if (target.dataset.chooser) {
      chooser.toggle(target.dataset.chooser);
      // The list of open windows is read fresh each time the chooser opens.
      // The list of open windows is read fresh, with pictures of each screen and window.
      if (chooser.isOpen()) {
        window.bloom.command('refreshWindows');
        loadPreviews(() => render(true));
      }
      render(true);
    }
    if (target.dataset.switchWindow) {
      window.bloom.command('switchWindow', { id: target.dataset.switchWindow });
      chooser.dismiss(root, render);
    }
    if (target.dataset.sourceTab) {
      chooser.show(target.dataset.sourceTab);
      render(true);
    }
    if (target.dataset.pick) {
      if (target.dataset.pick === 'window')
        window.bloom.command('chooseWindow', { id: target.dataset.id });
      else
        window.bloom.command('setSource', {
          key: target.dataset.pick,
          value: target.dataset.id,
        });
      chooser.dismiss(root, render);
    }
    if (target.dataset.record) {
      // A search result opens its recording at the moment it found.
      if (target.dataset.at !== undefined)
        startAt(target.dataset.record, Number(target.dataset.at));
      go(`recording/${target.dataset.record}`);
    }
    if (target.dataset.tab) setTab(target.dataset.tab);
    // The recording page: Watch or Make, which version plays, and the Make choices.
    if (target.dataset.mode) {
      page.mode = target.dataset.mode;
      render(true);
    }
    if (target.dataset.play) {
      page.playing = target.dataset.play;
      render(true);
    }
    if (target.dataset.choice) {
      page.choices[target.dataset.choice] =
        !page.choices[target.dataset.choice];
      render(true);
    }
    if (target.dataset.recipe && RECIPES[target.dataset.recipe]) {
      page.recipe = target.dataset.recipe;
      Object.assign(page.choices, RECIPES[page.recipe].choices);
      render(true);
    }
    // A cut on the Cuts lane: its card, then keep it or cut it again.
    if (target.dataset.cut !== undefined) {
      const at = Number(target.dataset.cut);
      page.selected = page.selected === at ? null : at;
      render(true);
    }
    if (target.dataset.keepCut !== undefined) {
      page.kept = [...page.kept, Number(target.dataset.keepCut)];
      render(true);
    }
    if (target.dataset.uncut !== undefined) {
      page.kept = page.kept.filter((at) => at !== Number(target.dataset.uncut));
      render(true);
    }
    if (target.dataset.playFrom !== undefined)
      playFrom(Number(target.dataset.playFrom));
    // How subtitles look.
    for (const [attr, key] of [
      ['captionStyle', 'style'],
      ['captionSize', 'size'],
      ['captionPosition', 'position'],
      ['highlight', 'colour'],
    ])
      if (target.dataset[attr]) {
        page.caption[key] = target.dataset[attr];
        render(true);
      }
    // How the recording looks: frame and crop.
    if (target.dataset.lookFrame !== undefined) {
      page.look.frame = !page.look.frame;
      render(true);
    }
    for (const [attr, key] of [
      ['padding', 'padding'],
      ['backdrop', 'background'],
    ])
      if (target.dataset[attr]) {
        page.look[key] = target.dataset[attr];
        render(true);
      }
    const { cropIn, cropOut } = target.dataset;
    if (page.cropping && (cropIn || cropOut)) {
      page.cropping = adjustCrop(page.cropping, cropIn || cropOut, cropIn ? STEP : -STEP);
      return render(true);
    }
    if (target.dataset.crop) {
      const step = target.dataset.crop;
      const none = { top: 0, right: 0, bottom: 0, left: 0 };
      if (step === 'start')
        page.cropping = page.look.crop || {
          top: 0.1,
          right: 0.1,
          bottom: 0.1,
          left: 0.1,
        };
      if (step === 'reset') page.cropping = none;
      if (step === 'done') finishCrop();
      if (step === 'remove') page.look.crop = null;
      render(true);
      if (step === 'start') root.querySelector('.crop-box')?.focus();
      if (step === 'done') root.querySelector('[data-crop="start"]')?.focus();
    }
    // Focus: the tools, the list, and each zoom or hidden part's settings.
    if (target.dataset.focusTool) {
      const tool = target.dataset.focusTool;
      page.tool = page.tool === tool ? null : tool;
      // Drawing needs a still picture.
      if (page.tool) pausePlayer();
      render(true);
      if (page.tool) root.querySelector('[data-draw]')?.focus();
    }
    if (target.dataset.focusAdd === 'marks') {
      const record = openRecord();
      if (record) zoomMarks(page, record);
      render(true);
    }
    if (target.dataset.focusPick) {
      const item = findSpan(target.dataset.focusPick);
      if (page.focus === item?.id) page.focus = null;
      else if (item) openSpan(item.id, item.from);
      render(true);
    }
    const item = selected(page);
    if (item && target.dataset.zoomAmount) {
      setAmount(item, Number(target.dataset.zoomAmount));
      render(true);
    }
    if (item && target.dataset.zoomSpeed) {
      item.speed = target.dataset.zoomSpeed;
      render(true);
    }
    if (target.dataset.focusRemove) {
      page.zooms = page.zooms.filter((z) => z.id !== target.dataset.focusRemove);
      page.hides = page.hides.filter((h) => h.id !== target.dataset.focusRemove);
      page.focus = null;
      render(true);
    }
    // The Make column: the cards, or the Agent.
    if (target.dataset.makePanel) {
      page.panel = target.dataset.makePanel;
      // The screen is read once, in the background, the first time the Agent opens.
      const record = openRecord();
      if (page.panel === 'agent' && record && !record.screen)
        window.bloom.command('prepareScreen', { id: record.id });
      render(true);
    }
    // The Agent: ask, put a plan away, leave a row out, apply, undo.
    if (target.dataset.agentAsk !== undefined || target.dataset.agentSend !== undefined) {
      const record = openRecord();
      const box = root.querySelector('[data-agent-input]');
      const request = (target.dataset.agentAsk ?? box?.value ?? '').trim();
      if (record && record.agent?.status !== 'working' && request) {
        const at = playhead();
        page.agentDraft = '';
        // A redraw restores a focused field's live value as well as the draft.
        if (box) box.value = '';
        page.agentSkip = [];
        const earlier = record.agent?.status === 'ready' ? record.agent.request : '';
        window.bloom.command('askAgent', {
          id: record.id,
          request: followUp(earlier, request),
          playhead: Math.round(at * 10) / 10,
          current: configOf(working(record), page),
          onTake: record.take?.status === 'ready',
        });
        render(true);
      }
    }
    if (target.dataset.agentClose !== undefined) {
      const record = openRecord();
      if (record) window.bloom.command('closeAgent', { id: record.id });
      page.agentSkip = [];
    }
    if (target.dataset.agentSkip) {
      const key = target.dataset.agentSkip;
      page.agentSkip = page.agentSkip.includes(key)
        ? page.agentSkip.filter((k) => k !== key)
        : [...page.agentSkip, key];
      render(true);
    }
    if (target.dataset.agentApply !== undefined) {
      const record = openRecord();
      if (record?.agent?.status === 'ready') {
        page.agentUndo = applyPlan(working(record), page, record.agent.plan);
        window.bloom.command('closeAgent', { id: record.id });
        render(true);
      }
    }
    if (target.dataset.agentUndo !== undefined) {
      undoPlan(page);
      render(true);
    }
    // Re-record from the playhead: a take of the recording, or of the joined take Make shows.
    if (target.dataset.takeRecord !== undefined) {
      const record = openRecord();
      if (record) {
        pausePlayer();
        window.bloom.command('recordTake', {
          id: record.id,
          from: Math.round(playhead() * 100) / 100,
          onTake: record.take?.status === 'ready',
        });
      }
    }
    // The person's own cuts and the trim.
    if (target.dataset.cutAdd !== undefined) {
      addCut(playhead());
      render(true);
    }
    if (target.dataset.manualRemove) {
      page.manual = page.manual.filter((c) => c.id !== target.dataset.manualRemove);
      page.selected = null;
      render(true);
    }
    if (target.dataset.trimReset !== undefined) {
      page.trim = null;
      render(true);
    }
    // One section is open at a time; its heading closes it again.
    if (target.dataset.section) {
      page.open =
        page.open === target.dataset.section ? null : target.dataset.section;
      render(true);
    }
    if (target.dataset.titleStyle) {
      page.titleStyle = target.dataset.titleStyle;
      render(true);
    }
    if (target.dataset.make) {
      if (page.cropping) {
        finishCrop();
        render(true);
      }
      const record = openRecord();
      if (record) {
        const on = chosen(record, page);
        window.bloom.command('makeVersion', {
          id: record.id,
          onTake: record.take?.status === 'ready',
          recipe: page.recipe,
          silences: on.silences,
          keep: page.kept,
          captionStyle: page.caption.style,
          captionSize: page.caption.size,
          captionPosition: page.caption.position,
          highlight: page.caption.colour,
          frame: page.look.frame,
          padding: page.look.padding,
          background: page.look.background,
          ...(page.look.crop ? { crop: page.look.crop } : {}),
          ...focusArgs(page),
          manual: page.manual.map(({ from, to }) => ({ from, to })),
          ...(page.trim ? { trim: page.trim } : {}),
          subtitles: on.subtitles,
          title: on.title,
          chapters: on.chapters,
          ...(on.title ? { text: on.text, titleStyle: on.titleStyle } : {}),
          ...(on.end ? { end: true, endText: on.endText } : {}),
        });
      }
    }
    if (target.dataset.removeVersion) {
      const record = openRecord();
      const version = record?.versions?.find(
        (v) => v.id === target.dataset.removeVersion,
      );
      if (version)
        confirmRemoveVersion(record, version, () => {
          page.playing = 'original';
        });
    }
    if (target.dataset.place) {
      // Every place in the sidebar is Record.md's own; a collection being browsed is left.
      if (state()?.browsing) window.bloom.command('closeCollection');
      go(target.dataset.place);
    }
    if (target.dataset.collection)
      openCollection(target.dataset.collection, { state, go });
    if (target.dataset.browse) {
      browse[target.dataset.browse] = target.dataset.value;
      render(true);
    }
    if (target.dataset.view && !target.dataset.ui) go(target.dataset.view);
    if (target.dataset.find !== undefined)
      root.querySelector('[data-focus="search"]')?.focus();
    if (target.dataset.seek !== undefined) seek(Number(target.dataset.seek));
    if (target.dataset.dialog) {
      const record = state().recordings.find((r) => r.id === target.dataset.id);
      if (record) confirmRecordingAction(target.dataset.dialog, record);
    }
    // Turn into: open a kind (written once, then kept), go back, write it again, copy it.
    if (target.dataset.turn) {
      const record = openRecord();
      const kind = target.dataset.turn;
      if (record) {
        page.turn = kind;
        const kept = record.turns?.[kind];
        if (!kept || kept.status === 'error')
          window.bloom.command('turnInto', { id: record.id, kind });
        render(true);
      }
    }
    if (target.dataset.turnBack !== undefined) {
      page.turn = null;
      render(true);
    }
    if (target.dataset.turnAgain) {
      const record = openRecord();
      if (record) window.bloom.command('turnInto', { id: record.id, kind: target.dataset.turnAgain });
    }
    if (target.dataset.turnCopy) {
      if (!(await window.bloom.ui('copy-turn', { id: target.dataset.id, kind: target.dataset.turnCopy }))) return;
      announce('Copied');
      const label = target.querySelector('span');
      if (label) {
        label.textContent = 'Copied';
        setTimeout(() => {
          if (label.isConnected) label.textContent = 'Copy';
        }, 2000);
      }
    }
    // The corner card's buttons: main does what they say.
    if (target.dataset.card) {
      window.bloom.ui('card', { action: target.dataset.card });
      closeMenus(root);
    }
    // Ask AI and Copy for AI: main copies and opens; this window says what happened.
    if (target.dataset.ask) {
      const copied = window.bloom.ui('ask-ai', { id: target.dataset.id, app: target.dataset.ask });
      closeMenus(root);
      const [said, then] = {
        copy: ['Copied for AI', 'paste into any assistant'],
        claude: ['Request copied', 'paste it in Claude'],
        chatgpt: ['Request copied', 'paste it in ChatGPT'],
      }[target.dataset.ask] || [];
      if (said && (await copied)) toast(said, then);
    }
  });
  // A menu (Ask AI, a recording's •••, Filter and sort, the card's ⋯) closes when something
  // else is clicked.
  document.addEventListener('click', (event) => {
    closeMenus(root, { except: event.target });
  });
  root.addEventListener('submit', (event) => {
    event.preventDefault();
    if (event.target.dataset.form === 'search')
      window.bloom.command('search', { text: event.target.elements.q.value });
    if (event.target.dataset.form === 'mark') {
      const note = event.target.elements.note;
      window.bloom.command('mark', { text: note.value });
      note.value = ''; // the note became a mark
    }
  });
  // After Reset a typed crop can be the only edit. Enable Make before the click
  // that commits the field, including when focus returns after a redraw.
  const previewInset = ({ target }) => {
    if (!target.dataset.inset || !page.cropping) return;
    const button = root.querySelector('[data-make]');
    const record = openRecord();
    if (!button || !record || record.making?.status === 'working') return;
    const cropping = withInset(page.cropping, target);
    button.disabled = !changesSomething(chosen(record, page), { ...page, cropping });
  };
  root.addEventListener('focusin', previewInset);
  // The title's and the end card's words are kept as they are typed; nothing is redrawn.
  root.addEventListener('input', (event) => {
    if (event.target.dataset.inset) {
      pendingEdits.set(event.target, 'typed');
      previewInset(event);
    }
    if (event.target.dataset.titleText !== undefined)
      page.titleText = event.target.value;
    if (event.target.dataset.endText !== undefined)
      page.endText = event.target.value;
    if (event.target.dataset.agentInput !== undefined)
      page.agentDraft = event.target.value;
    // The goal is the engine's, so the next take and the coach use what was typed.
    if (event.target.dataset.practiceGoal !== undefined && root.contains(event.target))
      window.bloom.command('setPracticeGoal', {
        revision: state().practiceRevision,
        text: event.target.value.slice(0, 500),
      });
  });
  const settleInset = settler(render);
  const commitInset = (el) => {
    if (page.cropping && el.dataset.inset) {
      const requested = Number(el.value);
      const alreadyLimited = !root.querySelector('.crop-limit').hasAttribute('hidden');
      editInset(root, page, el);
      // A new minimum is read by watchStatus. Other clamps need their own feedback.
      if (requested !== Number(el.value) && (requested < 0 || alreadyLimited))
        announce(`${el.getAttribute('aria-label')}, ${el.value}`);
      // Let the next click land before redrawing and announcing a new minimum.
      settleInset();
    }
  };
  // A value restored by script doesn't fire change if no more keys are typed.
  const commitRestored = ({ target }) => {
    if (pendingEdits.get(target) === 'restored') commitInset(target);
  };
  root.addEventListener('focusout', (event) => {
    commitRestored(event);
    // Typing the original value again can leave the field without a change event.
    pendingEdits.delete(event.target);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229)
      commitRestored(event);
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    commitInset(el);
    if (el.dataset.browse) {
      browse[el.dataset.browse] = el.value;
      render(true);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (root.querySelector('.rb-pop.ask')) return;
    // ⌘K opens the Agent in Make, with the cursor in its box. Make keeps its mode while
    // another page is shown (Settings and back), so the recording's page must be the one shown.
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key === 'k' &&
      page.mode === 'make' &&
      onRecording()
    ) {
      event.preventDefault();
      page.panel = 'agent';
      const record = openRecord();
      if (record && !record.screen)
        window.bloom.command('prepareScreen', { id: record.id });
      render(true);
      root.querySelector('[data-agent-input]')?.focus();
    }
    // Enter sends what is typed to the Agent; Shift+Enter starts a new line. Enter that ends
    // an input method's composition (Japanese, Chinese, …) only ends it.
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      event.target?.dataset?.agentInput !== undefined &&
      !event.target.readOnly
    ) {
      event.preventDefault();
      root.querySelector('[data-agent-send]')?.click();
    }
    // Tabs: the arrow keys, Home and End move between them (shared/tabs.js).
    if (tabKey(event)) return;
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
      // Esc closes an open menu and gives the keyboard back to its button; that needs no redraw.
      if (root.querySelector(MENUS)) {
        closeMenus(root, { refocus: true });
        return;
      }
      // Esc puts a Zoom or Hide tool down, and closes the chooser. With neither open there is
      // nothing to redraw, and the tray panel closes, as a popover does.
      if (!chooser.isOpen() && !page.tool) {
        if (closeOnEscape) window.bloom.ui('close-panel');
        return;
      }
      if (chooser.isOpen()) return chooser.dismiss(root, render);
      const tool = event.target?.closest?.('[data-draw]') && page.tool;
      page.tool = null;
      render(true);
      if (tool) root.querySelector(`[data-focus-tool="${tool}"]`)?.focus();
    }
    if ((event.metaKey || event.ctrlKey) && event.key === ',') {
      event.preventDefault();
      window.bloom.ui('open-preferences');
    }
  });
}
