// User preferences for the new interface. Stored as JSON in this entry's own user-data folder.
const fs = require('node:fs');
const path = require('node:path');
const { atomicWrite, pinFolder } = require('../engine/videodb/files');

const DEFAULTS = {
  onboardingComplete: false,
  lastVersion: '', // the version that ran last, to tell when Record.md has been updated
  appearance: 'system', // system | light | dark
  floatingControl: true, // show the recording control on screen while recording
  recordingQuality: '720p', // the height recordings are made at: 720p | 1080p
  startChime: true, // a short chime as a recording starts, after the count-in
  whenFinished: 'card', // after Stop: show the corner card | copy the link when ready | open the recording
  controlsInRecording: false, // the recording controls are kept out of the video unless this is on
  camSize: 'm', // the floating camera's size: s | m | l
  camShape: 'circle', // its shape: circle | rounded | wide | tall
  camMirror: true, // shown as in a mirror
  camDevice: '', // which camera it shows, by the device's ID; '' is the system's default
  camAt: { x: -1, y: -1 }, // where the camera picture was last dragged to
  barAt: null, // the centre of the recorder bar where it was last left; null until it is moved
  openAtLogin: true, // a menu-bar app that is gone after a restart is confusing; setup shows the switch
  defaultMic: true,
  autoTranscribe: true, // transcribe a new recording once it has been processed
  defaultSystemAudio: false,
  defaultCamera: false,
  notifyLinkReady: true,
  notifyMeetingEnded: true,
  nudgeMinutes: 45, // 0 turns the long-recording reminder off
  lastDisplay: { id: '', name: '' }, // the display chosen last, used again when it is connected
  practiceTips: 'control', // where Practice mode's live tips show: beside the control | in the panel
  practiceGoal: '', // the last practice goal, for the next take (at most 500 characters)
  speakerNotes: '', // the recorder bar's speaker notes (at most 5000 characters)
  shareUsage: true, // Settings › General › Share usage data, in a build that can send it
  usageGeneration: '', // a random ID for this consent, made again at each opt-out (main/usage-data.js)
  usageNoticeShown: false, // setup's one line about usage data has been shown, in a build that sends it
};

const CHOICES = {
  appearance: ['system', 'light', 'dark'],
  recordingQuality: ['720p', '1080p'],
  whenFinished: ['card', 'copy', 'open'],
  camSize: ['s', 'm', 'l'],
  camShape: ['circle', 'rounded', 'wide', 'tall'],
  nudgeMinutes: [0, 30, 45, 60],
  practiceTips: ['control', 'panel'],
};

// file: where to persist, or null to keep preferences in memory only (used by automation).
function createPrefs(file) {
  let values = { ...DEFAULTS };
  let goalScope = '';
  let activeScope = '';
  if (file) pinFolder(path.dirname(file));
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof saved.practiceGoalScope === 'string' && /^(?:[a-f0-9]{64}|sample)$/.test(saved.practiceGoalScope))
        goalScope = saved.practiceGoalScope;
      for (const key of Object.keys(DEFAULTS))
        if (valid(key, saved[key])) values[key] = saved[key];
    } catch {
      /* first run or unreadable file: defaults stand */
    }
  }

  function valid(key, value) {
    if (!Object.hasOwn(DEFAULTS, key)) return false;
    if (CHOICES[key]) return CHOICES[key].includes(value);
    if (key === 'barAt' && value === null) return true;
    if (key === 'camAt' || key === 'barAt')
      return !!value && Number.isFinite(value.x) && Number.isFinite(value.y);
    if (key === 'lastDisplay')
      return (
        !!value &&
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        value.id.length <= 180 &&
        value.name.length <= 200
      );
    if (key === 'practiceGoal')
      return typeof value === 'string' && value.length <= 500;
    if (key === 'speakerNotes')
      return typeof value === 'string' && value.length <= 5000;
    if (key === 'usageGeneration')
      return typeof value === 'string' && /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/.test(value);
    if (key === 'camDevice')
      return typeof value === 'string' && value.length <= 200;
    return typeof value === typeof DEFAULTS[key];
  }

  const prefs = {
    all: () => ({ ...values, practiceGoal: activeScope ? values.practiceGoal : '' }),
    goals: {
      open(scope) {
        activeScope = scope || '';
        if (activeScope && activeScope === goalScope) return values.practiceGoal;
        if (values.practiceGoal || goalScope) {
          // A failed clear is retried with the next preference write.
          values.practiceGoal = '';
          goalScope = '';
          prefs.set('practiceGoal', '');
        }
        return '';
      },
      save: (text) => prefs.set('practiceGoal', text),
    },
    set(key, value) {
      if (!valid(key, value)) return false;
      if (key === 'practiceGoal' && value && !activeScope) return false;
      if ((key === 'camAt' || key === 'barAt') && value)
        value = { x: value.x, y: value.y };
      if (key === 'lastDisplay') value = { id: value.id, name: value.name };
      const next = { ...values, [key]: value };
      const scope = key === 'practiceGoal' ? (value ? activeScope : '') : goalScope;
      // Written as the sign-in and library are (engine/videodb/files.js): a unique temporary
      // file only this user can read, synced and renamed into place, never through a link
      // left at a fixed name, and never into a data folder replaced while Record.md runs.
      if (file) {
        try {
          const saved = scope ? { ...next, practiceGoalScope: scope } : next;
          atomicWrite(file, JSON.stringify(saved, null, 2));
        } catch {
          return false;
        }
      }
      goalScope = scope;
      values = next;
      return true;
    },
  };
  if (values.practiceGoal && !goalScope) prefs.goals.open(null);
  return prefs;
}

module.exports = { createPrefs, DEFAULTS, CHOICES };
