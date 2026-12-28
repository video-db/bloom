// SDK errors can contain headers and signed URLs; only these safe errors cross the boundary.
class ServiceError extends Error {
  constructor(code, message, { uncertain = false } = {}) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.uncertain = uncertain;
  }
}

// VideoDB's account refusals, as Call.md reads them: the Free plan's limit is reached
// (usage_limit_reached, "free plan includes N recordings", a paid-only feature), or there is
// no credit left (402, "insufficient credit", "add credits"). VideoDB words both with "add
// credits", so the limit is looked for first. 'plan-limit', 'insufficient-credit' or null.
// For counting only: what the person reads is unchanged.
const CREDIT = /insufficient (?:credit|balance)|add credits|out of credits|not enough credits/i;
const PLAN_LIMIT = /free plan (?:includes|allows) \d+ recordings\b|usage_limit_reached/i;
const MODEL = /invalid model tier|model '[^']*' is not supported/i;
function refusalReason(error) {
  if (!error || typeof error !== 'object') return null;
  const body = [error.data, error.response?.data].find(
    (d) => d && typeof d === 'object' && !Array.isArray(d),
  ) || {};
  const raw = error.code ?? body.error_code;
  const code = typeof raw === 'string' ? raw : '';
  // The capture program passes VideoDB's refusal on as words only.
  const cause = typeof error.cause === 'string' ? error.cause : error.cause?.message;
  const words = [error.message, body.message, body.error, cause]
    .filter((w) => typeof w === 'string')
    .join(' ')
    .slice(0, 2000);
  const status = Number(error.status ?? error.response?.status);
  if (code === 'usage_limit_reached' || PLAN_LIMIT.test(words)) return 'plan-limit';
  if (code === 'feature_requires_pro' && (body.data?.feature ?? 'model') !== 'model') return 'plan-limit';
  if (code === 'feature_requires_pro' || MODEL.test(words)) return null;
  if (code === 'insufficient_credit' || status === 402 || CREDIT.test(words)) return 'insufficient-credit';
  return null;
}

function safeError(error) {
  if (error instanceof ServiceError) return error;
  const reason = refusalReason(error);
  const safe = plainError(error);
  if (reason) safe.reason = reason;
  return safe;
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
