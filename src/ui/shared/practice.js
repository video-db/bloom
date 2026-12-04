// Practice mode pieces shown in more than one window: a goal check's status mark, and the
// pace range a reading is measured against.
import { icon } from './icons.js';

const SAID = { met: 'Met', missed: 'Missed', pending: 'To come' };

// ✓ met, ! missed, · still to come.
export const checkMark = (status) =>
  /* HTML */ `<span
    class="check-mark ${status}"
    role="img"
    aria-label="${SAID[status] || SAID.pending}"
    >${status === 'met' ? icon('check') : status === 'missed' ? '!' : '·'}</span
  >`;

// The goal's pace range in words a minute; the coach's usual one when the engine gives none.
export const paceRange = (range) =>
  Array.isArray(range) && range.length === 2 ? range : [130, 170];

// A check's name as a tag: what comes before "in the first …", "within …" and the like.
export const shortCheck = (label = '') =>
  label.split(/\s+(?:in|within|before|after|by)\s+/i)[0];
