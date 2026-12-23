// Practice mode's VideoDB side: a live capture session, a live transcript of the microphone and
// the coach's text requests. A practice take records as a live session (Call.md's path), since
// the recorder's managed recordings have no live streams; its file still reaches VideoDB after
// Stop, sent by the recorder. Everything here runs on the signed-in account and is billed to it.
const { ServiceError, request } = require('./errors');

const SOCKET_OPEN_MS = 15000;
const TOKEN_SECONDS = 6 * 60 * 60;

function withDeadline(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new ServiceError('timeout', message)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

function closeSocket(ws) {
  try {
    Promise.resolve(ws?.close?.()).catch(() => {});
  } catch {
    // already closed
  }
}

// The microphone's stream among a session's live streams: the newest, after a capture restart.
function micStream(streams = []) {
  let found = null;
  for (const s of streams) {
    const id = String(s?.channelId || s?.channel_id || s?.name || '').toLowerCase();
    if (!id.startsWith('mic')) continue;
    if (!found || Number(s.createdAt) > Number(found.createdAt)) found = s;
  }
  return found;
}

function createLive({ account, read, assertCurrent, ensureCollection }) {
  async function collection(scope, collectionId, current = () => true) {
    if (scope.collection?.id === collectionId && scope.collection.createCaptureSession)
      return scope.collection;
    return read(scope, () => current() ? scope.conn.getCollection(collectionId) : null);
  }

  async function openSocket(scope, collectionId, current = () => true) {
    let ws = null;
    let gaveUp = false;
    const open = (async () => {
      ws = await scope.conn.connectWebsocket(collectionId);
      if (gaveUp || !current()) {
        closeSocket(ws);
        return null;
      }
      const connected = await ws.connect();
      if (gaveUp) closeSocket(connected);
      return connected;
    })();
    open.catch(() => {});
    try {
      const connected = await withDeadline(
        open,
        SOCKET_OPEN_MS,
        'VideoDB did not open the live connection in time.',
      );
      if (!current()) {
        closeSocket(connected);
        return null;
      }
      if (!connected?.connectionId)
        throw new ServiceError('invalid-response', 'VideoDB opened no live connection.');
      return connected;
    } catch (error) {
      gaveUp = true;
      if (ws) closeSocket(ws);
      throw error;
    }
  }

  return {
    // A capture session for one practice take, and the token the recorder starts it with.
    // endUserId is the recorder's owner name for this account: a hash, never a person's details.
    async practiceSession({ endUserId, title, current = () => true }) {
      const scope = account();
      if (typeof endUserId !== 'string' || !endUserId)
        throw new ServiceError('signed-out', 'Connect your VideoDB account first.');
      if (!current()) return null;
      const collectionId = await ensureCollection();
      if (!current()) return null;
      const socket = await openSocket(scope, collectionId, current);
      let handedOff = false;
      try {
        if (!current()) return null;
        const coll = await collection(scope, collectionId, current);
        if (!current()) return null;
        const session = await read(scope, () =>
          current() ? coll.createCaptureSession({
            endUserId,
            wsConnectionId: socket.connectionId,
            metadata: { app: 'record-md', practice: true, ...(title ? { title } : {}) },
          }) : null,
        );
        if (!current()) return null;
        const token = await this.clientToken(endUserId, current);
        if (!current()) return null;
        handedOff = true;
        return { collectionId, captureSessionId: session.id, token, socket };
      } finally {
        if (!handedOff) closeSocket(socket);
      }
    },
    // For the same end user as the session: VideoDB refuses a file whose token is another's.
    async clientToken(endUserId, current = () => true) {
      const scope = account();
      const token = await read(scope, () =>
        current() ? scope.conn.generateClientToken(TOKEN_SECONDS, endUserId) : null,
      );
      if (!current()) return null;
      if (typeof token !== 'string' || !token)
        throw new ServiceError('authentication', 'VideoDB issued no recorder token.');
      return token;
    },
    // The microphone's live stream once VideoDB has opened it, or null.
    async liveMic({ captureSessionId, collectionId }) {
      const scope = account();
      const session = await read(scope, () =>
        scope.conn.getCaptureSession(captureSessionId, collectionId),
      );
      await read(scope, () => session.refresh());
      return micStream(session.rtstreams);
    },
    // Opens a connection and starts transcribing the stream into it. Returns the connection;
    // the caller reads its messages and closes it.
    async transcribe(stream, collectionId) {
      const scope = account();
      const socket = await openSocket(scope, collectionId);
      try {
        await read(scope, () => stream.startTranscript(socket.connectionId));
        return socket;
      } catch (error) {
        closeSocket(socket);
        throw error;
      }
    },
    async stopTranscript(stream) {
      try {
        await stream?.stopTranscript?.('graceful');
      } catch {
        // the session may have ended already
      }
    },
    closeSocket,
    // A text answer from VideoDB's model, billed to the account.
    // A review of a whole take can take longer than other requests: timeoutMs allows for it.
    async generateText(prompt, { model = 'basic', json = true, maxTokens, temperature, timeoutMs = 30000 } = {}) {
      const scope = account();
      const collectionId = await ensureCollection();
      const coll = await collection(scope, collectionId);
      if (typeof coll?.generateText !== 'function')
        throw new ServiceError('unsupported', 'This VideoDB SDK cannot generate text.');
      const out = await request(
        () =>
          coll.generateText(prompt, model, json ? 'json' : 'text', {
            ...(maxTokens ? { maxTokens } : {}),
            ...(temperature !== undefined ? { temperature } : {}),
          }),
        { timeoutMs },
      );
      assertCurrent(scope);
      return out && typeof out === 'object' && !Array.isArray(out) && 'output' in out
        ? out.output
        : out;
    },
  };
}

module.exports = { createLive, micStream };
