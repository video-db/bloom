// One text from VideoDB's model, for the summary, Turn into, the Make agent and the practice
// review, asked the same way everywhere:
// - A free plan may not use the larger model: when VideoDB refuses the model itself, the same
//   prompt goes once to the basic one. No other failure leads to the basic model.
// - No length limit is sent: the larger model thinks before it writes and a limit counts both,
//   so a limit used up by the thinking leaves an empty answer.
// - An empty answer is a failure, never a text.
// - When VideoDB says a second try may work (operation_failed, or its sentence for a text it did
//   not write) or the answer was empty, the same request is sent once more after a moment.
//   Never a third time.
const { ServiceError, safeError } = require('./errors');

const BASIC = 'basic';
const RETRY_MS = 3000;

const blank = (out) =>
  out == null ||
  (typeof out === 'string' && !out.trim()) ||
  (Array.isArray(out) && !out.length) ||
  (typeof out === 'object' && !Array.isArray(out) && !Object.keys(out).length);

function emptyAnswer() {
  const error = new ServiceError(
    'empty-answer',
    'VideoDB could not complete the request. Check your connection and try again.',
  );
  error.again = true;
  return error;
}

/**
 * ask(model) -> the model's output, already unwrapped. Resolves { output, model }: the model
 * that really wrote it. Rejects with a ServiceError, whose code says why (errors.js).
 * goOn(): whether the text is still wanted before a second request; when it is not, resolves null.
 * wait(ms): the pause before a second try.
 */
async function writeText(ask, {
  model,
  what = 'text',
  goOn = () => true,
  retryMs = RETRY_MS,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const attempt = async (name) => {
    const output = await ask(name);
    if (blank(output)) throw emptyAnswer();
    return output;
  };
  const twice = async (name) => {
    try {
      return { output: await attempt(name) };
    } catch (error) {
      const safe = safeError(error);
      if (!safe.again) throw safe;
      console.warn(`[ai] the ${what} is asked for once more: ${safe.code}`);
      if (retryMs > 0) await wait(retryMs);
      if (!(await goOn())) return null;
      try {
        return { output: await attempt(name) };
      } catch (second) {
        throw safeError(second);
      }
    }
  };
  try {
    const written = await twice(model);
    return written && { output: written.output, model };
  } catch (error) {
    if (error.code !== 'model-refused' || model === BASIC) throw error;
    console.warn(`[ai] VideoDB refused the larger model; the basic one writes the ${what}`);
    if (!(await goOn())) return null;
    const written = await twice(BASIC);
    return written && { output: written.output, model: BASIC };
  }
}

module.exports = { writeText, BASIC, RETRY_MS, blank };
