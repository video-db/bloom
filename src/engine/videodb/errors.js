// SDK errors can contain headers and signed URLs; only these safe errors cross the boundary.
class ServiceError extends Error {
  constructor(code, message, { uncertain = false } = {}) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.uncertain = uncertain;
    this.again = false; // VideoDB said a second try may well work (see transient)
  }
}

// VideoDB's own answer, wherever the SDK put it: InvalidRequestError has it on data and
// response.data, an answer that came while waiting (no HTTP status) only on data.
function answerOf(error) {
  const body =
    [error?.data, error?.response?.data].find(
      (d) => d && typeof d === 'object' && !Array.isArray(d),
    ) || {};
  const code = error?.code ?? body.error_code;
  const message = typeof body.message === 'string' ? body.message : String(error?.message || '');
  return { body, code: typeof code === 'string' ? code : null, message };
}

const CREDIT_PATTERN = /insufficient (?:credit|balance)|add credits|out of credits|not enough credits/i;
const MODEL_PATTERN = /invalid model tier|model '[^']*' is not supported/i;
const LIMIT_PATTERN = /free plan (?:includes|allows) \d+ \w+/i;
// VideoDB's two sentences for a text its model did not write. They come with no code and no
// status, and nothing is charged; the same request may well work a moment later.
const UNWRITTEN = new Set(['Failed to generate text response', 'Failed to generate text.']);

// Why VideoDB refused, when it said so: 'model-refused' (this account may not use the model
// asked for: a free plan has only the smaller ones), 'plan-limit' (the plan has no more of
// something, or does not have it, whatever the balance) or 'insufficient-credit'. Or null.
// A refused model's and a paid feature's answers also say "once you add credits", so they are
// told apart by their code first.
function refusalOf(error) {
  const { body, code, message } = answerOf(error);
  const status = Number(error?.status ?? error?.response?.status);
  if (code === 'feature_requires_pro')
    return (body.data?.feature ?? 'model') === 'model' ? 'model-refused' : 'plan-limit';
  if (MODEL_PATTERN.test(message)) return 'model-refused';
  if (code === 'usage_limit_reached' || code === 'plan_limit' || (!code && LIMIT_PATTERN.test(message)))
    return 'plan-limit';
  if (status === 402 || CREDIT_PATTERN.test(message)) return 'insufficient-credit';
  return null;
}

// VideoDB could not do it this time, and said so in a way that a second try may well fix:
// its operation_failed code, or one of its two sentences for an unwritten text.
function transient(error) {
  const { body, code } = answerOf(error);
  if (code) return code === 'operation_failed';
  const status = error?.status ?? error?.response?.status;
  return body.success === false && status == null && UNWRITTEN.has(body.message);
}

function safeError(error) {
  if (error instanceof ServiceError) return error;
  const safe = plainError(error);
  if (safe.code === 'authentication') return safe;
  // Their own kinds, with the words each surface already shows for a failure.
  const refusal = refusalOf(error);
  if (refusal) return new ServiceError(refusal, safe.message);
  if (transient(error)) safe.again = true;
  return safe;
}

// Why VideoDB refused, for usage data only: 'plan-limit', 'insufficient-credit' or null (a
// refused model is not a refusal to record). From an error safeError already made (its kind, or
// the reason a recorder refusal keeps), or from VideoDB's own answer. The capture program
// passes VideoDB's refusal on as words only, under a code of its own.
function refusalReason(error) {
  if (error instanceof ServiceError)
    return ['plan-limit', 'insufficient-credit'].includes(error.code) ? error.code : error.reason || null;
  const refusal = refusalOf(error);
  if (refusal === 'model-refused') return null;
  // The limit's words say "add credits" too: the limit first, as Call.md reads them.
  return LIMIT_PATTERN.test(answerOf(error).message) ? 'plan-limit' : refusal;
}

function plainError(error) {
  const status = Number(error?.status ?? error?.response?.status);
  if (status === 401 || error?.constructor?.name === 'AuthenticationError')
    return new ServiceError(
      'authentication',
      'Reconnect your VideoDB account and try again.',
    );
  if (status === 403)
    return new ServiceError(
      'forbidden',
      'This account cannot access that recording.',
    );
  if (status === 404)
    return new ServiceError(
      'not-found',
      'This recording is no longer available.',
    );
  // One recorder may run per person: another VideoDB app (Call.md) has it. Not a connection problem.
  if (error?.code === 'INSTANCE_ALREADY_RUNNING')
    return new ServiceError(
      'recorder-busy',
      'Another recording app is running. Quit it to record.',
    );
  if (error?.name === 'RequestTimeoutError')
    return new ServiceError(
      'timeout',
      'VideoDB took too long to respond. Check the result before trying again.',
    );
  return new ServiceError(
    'unavailable',
    'VideoDB could not complete the request. Check your connection and try again.',
  );
}

// A deadline bounds the host wait, not the underlying SDK request or its remote effect.
function request(work, { timeoutMs = 30000, mutation = false } = {}) {
  let timer;
  return Promise.race([
    Promise.resolve()
      .then(work)
      .catch((error) => {
        const safe = safeError(error);
        if (mutation && ['unavailable', 'timeout'].includes(safe.code))
          safe.uncertain = true;
        throw safe;
      }),
    new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new ServiceError(
              'timeout',
              mutation
                ? 'The response was delayed. Check the result before trying again.'
                : 'The request took too long. Try again when connected.',
              { uncertain: mutation },
            ),
          ),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

module.exports = { ServiceError, safeError, refusalReason, request };
