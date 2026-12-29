// AI Assist's goal is the engine's, so each keystroke in it comes back as a new state. When
// that is all that changed (app.js checks), the page is brought up to date in place: the field
// already shows what was typed, and only the presets that match it light. A whole redraw would
// rebuild the page under the keyboard on every key.
import { PRESETS } from '../panel/practice.js';

// End the edit before a redraw can preserve the focused field or its typed value.
export function resetGoal(root) {
  for (const field of root.querySelectorAll('[data-practice-goal]')) {
    field.value = '';
    field.remove();
  }
}

// True when it was done: the goal field has the keyboard and shows this goal.
export function typedGoal(root, goal) {
  if (typeof goal !== 'string') return false;
  const field = root.ownerDocument?.activeElement;
  if (!field || !root.contains(field) || field.dataset?.practiceGoal === undefined) return false;
  if (field.value.slice(0, 500) !== goal) return false;
  for (const chip of root.querySelectorAll('[data-preset]')) {
    const on = PRESETS[chip.dataset.preset]?.[1] === goal;
    chip.classList.toggle('on', on);
    chip.setAttribute('aria-pressed', String(on));
  }
  field.setAttribute('value', goal); // as a redraw would write it
  return true;
}
