const text = (value, limit) =>
  typeof value === 'string' && value.length <= limit;
const id = (value) => text(value, 180) && value.length > 0;
const { MIN_HIDE } = require('./focus');

const none = (args) => Object.keys(args).length === 0;
// A box: how much to take off each side, as parts of the frame, leaving at least `min` of
// it each way. The margins allow for sizes worked out in floating point; the engine takes a
// side a hair below 0 as 0 (make-commands.js).
const box = (c, min) =>
  c !== null &&
  typeof c === 'object' &&
  ['top', 'right', 'bottom', 'left'].every(
    (side) => Number.isFinite(c[side]) && c[side] >= -1e-9 && c[side] < 1,
  ) &&
  1 - c.left - c.right >= min - 1e-9 &&
  1 - c.top - c.bottom >= min - 1e-9;
// Look's crop leaves at least a tenth of the picture; a hidden part can be smaller.
const crop = (c) => box(c, 0.1);

// Focus: a stretch of the original, at most fifty of each kind.
const stretch = (f) =>
  f !== null &&
  typeof f === 'object' &&
  Number.isFinite(f.from) &&
  Number.isFinite(f.to) &&
  f.from >= 0 &&
  f.to > f.from;
const part = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const zooms = (list) =>
  Array.isArray(list) &&
  list.length <= 50 &&
  list.every(
    (z) =>
      stretch(z) &&
      [1.5, 2, 2.5].includes(z.amount) &&
      ['smooth', 'quick'].includes(z.speed) &&
      part(z.x) &&
      part(z.y),
  );
const hides = (list) =>
  Array.isArray(list) &&
  list.length <= 50 &&
  list.every((h) => stretch(h) && box(h.box, MIN_HIDE));

const commandArgs = {
  signIn: (a) => text(a.key, 4096) && !!a.key.trim(),
  signInWithBrowser: none,
  cancelSignIn: none,
  signOut: none,
  checkConnection: none,
  refresh: none,
  checkPermission: none,
  prepareRecorder: none,
  refreshSources: none,
  refreshWindows: none,
  setCamera: (a) => typeof a.value === 'boolean',
  setMuted: (a) =>
    ['mic', 'systemAudio'].includes(a.key) && typeof a.value === 'boolean',
  switchWindow: (a) => id(a.id),
  setWindowHidden: (a) => typeof a.value === 'boolean',
  chooseWindow: (a) => a.id === '' || id(a.id),
  start: none,
  stop: none,
  pause: none,
  resume: none,
  newRecording: none,
  discardRecording: (a) =>
    Object.keys(a).length === 0 ||
    (Object.keys(a).length === 2 && id(a.sessionId) && id(a.requestId)),
  restoreDiscarded: (a) => id(a.id),
  setPermission: (a) =>
    ['screen', 'mic'].includes(a.key) && typeof a.value === 'boolean',
  setSource: (a) =>
    ['screen', 'microphone'].includes(a.key)
      ? id(a.value)
      : ['mic', 'systemAudio'].includes(a.key) && typeof a.value === 'boolean',
  configure: (a) =>
    a.sources &&
    typeof a.sources === 'object' &&
    !Array.isArray(a.sources) &&
    Object.entries(a.sources).every(
      ([key, value]) =>
        ['mic', 'systemAudio', 'camera'].includes(key) &&
        typeof value === 'boolean',
    ) &&
    (a.autoTranscribe === undefined || typeof a.autoTranscribe === 'boolean') &&
    (a.quality === undefined || ['720p', '1080p'].includes(a.quality)) &&
    (a.practiceGoal === undefined || text(a.practiceGoal, 500)) &&
    (a.lastDisplay === undefined ||
      (!!a.lastDisplay &&
        text(a.lastDisplay.id, 180) &&
        text(a.lastDisplay.name, 200))),
  setPurpose: (a) => text(a.text, 180),
  setPractice: (a) => typeof a.on === 'boolean',
  setPracticeGoal: (a) => text(a.text, 500),
  muteCoach: (a) => typeof a.value === 'boolean',
  showLastTip: none,
  seenCoach: none,
  recordAnotherTake: (a) => id(a.id),
  mark: (a) =>
    (a.text === undefined || text(a.text, 500)) &&
    (a.at === undefined || (Number.isFinite(a.at) && a.at >= 0)) &&
    (a.sessionId === undefined || id(a.sessionId)) &&
    (a.markId === undefined || id(a.markId)),
  openRecording: (a) => id(a.id),
  openCollection: (a) => id(a.id),
  closeCollection: none,
  renameCollection: (a) => id(a.id) && text(a.text, 120) && !!a.text.trim(),
  deleteCollection: (a) => id(a.id),
  reconcileCollectionAction: (a) => id(a.id),
  search: (a) => text(a.text, 300),
  renameRecording: (a) => id(a.id) && text(a.text, 180) && !!a.text.trim(),
  deleteRecording: (a) => id(a.id),
  reconcileRecording: (a) => id(a.id),
  requestTranscript: (a) => id(a.id),
  summarise: (a) => id(a.id),
  makeVersion: (a) =>
    id(a.id) &&
    (a.recipe === undefined || ['walkthrough', 'tidy'].includes(a.recipe)) &&
    ['silences', 'subtitles', 'title', 'chapters'].every(
      (key) => typeof a[key] === 'boolean',
    ) &&
    (a.text === undefined || text(a.text, 80)) &&
    (a.titleStyle === undefined ||
      ['over', 'card', 'third'].includes(a.titleStyle)) &&
    (a.end === undefined || typeof a.end === 'boolean') &&
    (a.captionStyle === undefined ||
      ['clean', 'boxed', 'karaoke', 'highlight', 'pop', 'supersize'].includes(
        a.captionStyle,
      )) &&
    (a.captionSize === undefined || ['S', 'M', 'L'].includes(a.captionSize)) &&
    (a.captionPosition === undefined ||
      ['top', 'middle', 'bottom'].includes(a.captionPosition)) &&
    (a.highlight === undefined ||
      ['yellow', 'orange', 'green', 'blue', 'pink', 'white'].includes(
        a.highlight,
      )) &&
    (a.frame === undefined || typeof a.frame === 'boolean') &&
    (a.padding === undefined || ['S', 'M', 'L'].includes(a.padding)) &&
    (a.background === undefined ||
      ['graphite', 'cream', 'navy', 'plum', 'ember', 'white'].includes(
        a.background,
      )) &&
    (a.crop === undefined || crop(a.crop)) &&
    (a.zooms === undefined || zooms(a.zooms)) &&
    (a.hides === undefined || hides(a.hides)) &&
    (a.manual === undefined ||
      (Array.isArray(a.manual) &&
        a.manual.length <= 100 &&
        a.manual.every(stretch))) &&
    (a.trim === undefined || stretch(a.trim)) &&
    (a.onTake === undefined || typeof a.onTake === 'boolean') &&
    (a.keep === undefined ||
      (Array.isArray(a.keep) &&
        a.keep.length <= 400 &&
        a.keep.every((at) => Number.isFinite(at) && at >= 0))) &&
    (a.endText === undefined || text(a.endText, 80)),
  removeVersion: (a) => id(a.id) && id(a.version),
  recordTake: (a) =>
    id(a.id) &&
    Number.isFinite(a.from) &&
    a.from >= 0 &&
    (a.onTake === undefined || typeof a.onTake === 'boolean'),
  useOriginal: (a) => id(a.id),
  askAgent: (a) =>
    id(a.id) &&
    text(a.request, 1000) &&
    !!a.request.trim() &&
    a.current !== null &&
    typeof a.current === 'object' &&
    JSON.stringify(a.current).length < 20000 &&
    (a.playhead === undefined || (Number.isFinite(a.playhead) && a.playhead >= 0)) &&
    (a.onTake === undefined || typeof a.onTake === 'boolean'),
  closeAgent: (a) => id(a.id),
  turnInto: (a) =>
    id(a.id) && ['guide', 'bug', 'pr', 'message', 'agent'].includes(a.kind),
  prepareScreen: (a) => id(a.id),
  retryTake: (a) => id(a.id),
  retryRecording: (a) => id(a.id),
};

function validCommand(name, args) {
  return (
    typeof name === 'string' &&
    Object.hasOwn(commandArgs, name) &&
    args !== null &&
    typeof args === 'object' &&
    !Array.isArray(args) &&
    commandArgs[name](args)
  );
}

module.exports = { validCommand };
