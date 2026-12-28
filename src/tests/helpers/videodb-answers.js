// VideoDB's answers to a text request that did not work, as the vendored SDK raises them: with an
// HTTP status when the refusal came at once (InvalidRequestError), and without one when it came
// while the SDK waited for the text (VideodbError, the body on .data).
const { InvalidRequestError, VideodbError } = require('videodb-capture');

const BILLING = 'https://console.example/billing';

// A free account asked for the larger model.
const modelBody = (model = 'pro') => ({
  success: false,
  error_code: 'feature_requires_pro',
  min_topup: 5,
  message: `The '${model}' model is available once you add credits (from $5). On the free plan, use 'basic' or 'mini': ${BILLING}`,
  data: { feature: 'model', model, allowed_models: ['basic', 'mini'], billing_url: BILLING },
});
const modelRefusedAtOnce = (model) =>
  new InvalidRequestError({ status: 403, statusText: 'FORBIDDEN', data: modelBody(model) });
const modelRefusedWaiting = (model) =>
  new VideodbError(modelBody(model).message, undefined, { code: 'feature_requires_pro', data: modelBody(model) });

// A paid-only feature that is not the model.
const featureRefused = () =>
  new InvalidRequestError({
    status: 403,
    statusText: 'FORBIDDEN',
    data: {
      success: false,
      error_code: 'feature_requires_pro',
      message: `Downloading and exporting is available once you add credits (from $5): ${BILLING}`,
      data: { feature: 'download', billing_url: BILLING },
    },
  });

// The free plan's share is used up.
const planLimit = (limit = 4) =>
  new InvalidRequestError({
    status: 429,
    statusText: 'TOO MANY REQUESTS',
    data: {
      success: false,
      error_code: 'usage_limit_reached',
      min_topup: 5,
      message: `Your free plan includes ${limit} recordings, and they are used up. Add credits (from $5) to keep going: ${BILLING}`,
      data: { action: 'capture_session', window: 'total', limit, resets_at: null, billing_url: BILLING },
    },
  });

const noCredit = () =>
  new InvalidRequestError({
    status: 402,
    statusText: 'PAYMENT REQUIRED',
    data: { success: false, message: 'Insufficient credit balance' },
  });

// The model wrote nothing ("empty answer") or broke off: no code and no status.
const EMPTY = 'Failed to generate text response';
const BROKEN = 'Failed to generate text.';
const unwritten = (message = EMPTY) =>
  new VideodbError(message, undefined, { data: { success: false, message } });

const operationFailed = () =>
  new VideodbError('The operation failed. Try again.', undefined, {
    code: 'operation_failed',
    data: { success: false, error_code: 'operation_failed', message: 'The operation failed. Try again.' },
  });

module.exports = {
  modelRefusedAtOnce,
  modelRefusedWaiting,
  featureRefused,
  planLimit,
  noCredit,
  unwritten,
  operationFailed,
  EMPTY,
  BROKEN,
};
