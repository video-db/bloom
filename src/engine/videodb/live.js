// Practice mode's VideoDB side: a live capture session, a live transcript of the microphone and
// the coach's text requests. A practice take records as a live session (Call.md's path), since
// the recorder's managed recordings have no live streams; its file still reaches VideoDB after
// Stop, sent by the recorder. Everything here runs on the signed-in account and is billed to it.
const { ServiceError, request } = require('./errors');

const SOCKET_OPEN_MS = 15000;
const TRANSCRIPT_STOP_MS = 60000;
const TOKEN_SECONDS = 6 * 60 * 60;
const PING_EVERY_MS = 15000;
const PING_DEAD_MS = 45000; // no answer for this long: the connection is gone (a Wi-Fi or VPN switch)
const STORED_PAGE = 200; // stored lines asked for at once
const STORED_ANSWERS = 20; // answers at most for one stretch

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

// Pings a live connection and calls onDead(lastSeen) when it stops answering, so one left
// half-open by a dropped network is noticed. It judges only once a pong has come back, so a
// server that never answers pings is never cut. Returns { stop }, or null when the SDK's
// connection cannot be pinged.
function watchSocket(ws, { everyMs = PING_EVERY_MS, deadAfterMs = PING_DEAD_MS, onDead = () => {}, timers = globalThis, clock = () => Date.now() } = {}) {
  const raw = ws?._connection;
  if (!raw || typeof raw.ping !== 'function' || typeof raw.on !== 'function') return null;
  let lastSeen = clock();
  let pongs = 0;
  const seen = () => {
    lastSeen = clock();
  };
  const onPong = () => {
    pongs += 1;
    seen();
  };
  raw.on('pong', onPong);
  raw.on('message', seen);
  const watcher = {
    stop() {
      timers.clearInterval(timer);
      raw.off?.('pong', onPong);
      raw.off?.('message', seen);
    },
    get lastSeen() {
      return lastSeen;
    },
  };
  const timer = timers.setInterval(() => {
    if (raw.readyState !== undefined && raw.readyState !== 1) return; // only an open one
    if (pongs > 0 && clock() - lastSeen > deadAfterMs) {
      watcher.stop();
      onDead(lastSeen);
      return;
    }
    try {
      raw.ping();
    } catch {
      // a failing ping shows up as a close
    }
  }, everyMs);
  timer?.unref?.();
  return watcher;
}

// Epoch seconds from VideoDB's seconds or milliseconds; anything else is not a time.
const epochSeconds = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n > 1e12 ? n / 1000 : n > 1e9 ? n : null;
};

// The lines in an answer of the stream's transcription store: the SDK names its list
// transcriptionRecords; any list of lines with text is read. [{ text, start, end }], epoch s.
function storedLinesOf(response) {
  const lists = [];
  const visit = (value, depth) => {
    if (depth > 4 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      if (value.some((v) => v && typeof v === 'object' && typeof (v.text ?? v.transcript) === 'string')) lists.push(value);
      return;
    }
    for (const v of Object.values(value)) visit(v, depth + 1);
  };
  visit(response, 0);
  const out = [];
  for (const item of lists.flat()) {
    if (!item || typeof item !== 'object') continue;
    if (item.is_final === false || item.isFinal === false) continue;
    const text = String(item.text ?? item.transcript ?? '').replace(/\s+/g, ' ').trim();
    const start = epochSeconds(item.start ?? item.startTime ?? item.start_time);
    const end = epochSeconds(item.end ?? item.endTime ?? item.end_time) ?? start;
    if (!text || start === null) continue;
    out.push({ text, start, end: Math.max(start, end) });
  }
  return out.sort((a, b) => a.start - b.start);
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

function createLive({ account, read, assertCurrent, ensureCollection, stopTimeoutMs = TRANSCRIPT_STOP_MS }) {
  // A take can finish after sign-out or an account switch.
  const streamClients = new WeakMap();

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
      const stream = micStream(session.rtstreams);
      if (stream) streamClients.set(stream, scope.conn.vhttp);
      return stream;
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
    // The final lines VideoDB stored for the stream between two times (epoch s), for what the
    // live connection missed. VideoDB answers with the first lines from a time on, so the next
    // ones are asked for from the last line's start; an answer with nothing new is the end.
    async storedLines(stream, { from, to }) {
      if (typeof stream?.getTranscript !== 'function') return [];
      const scope = account();
      const lines = new Map();
      let start = Math.max(0, Math.floor(from));
      const end = Math.ceil(to);
      for (let n = 0; n < STORED_ANSWERS; n++) {
        const answer = await read(scope, () =>
          stream.getTranscript({ start, end, page: 1, pageSize: STORED_PAGE }),
        );
        const part = storedLinesOf(answer);
        const before = lines.size;
        for (const l of part) lines.set(`${l.start}|${l.end}|${l.text}`, l);
        if (lines.size === before) break;
        const last = part[part.length - 1].start;
        if (last >= end || part.length < STORED_PAGE) break;
        start = Math.max(start + 1, Math.floor(last));
      }
      return [...lines.values()]
        .filter((l) => l.end >= from - 1 && l.start <= to + 1)
        .sort((a, b) => a.start - b.start);
    },
    watchSocket,
    async stopTranscript(stream) {
      const client = streamClients.get(stream);
      if (!client) return;
      try {
        // SDK 0.4.3's graceful stop has no signal. Cancel the POST at the deadline
        // and treat a processing response as accepted without polling its result.
        await client.post(
          ['rtstream', stream.id, 'transcription'],
          { action: 'stop', mode: 'graceful', engine: 'assemblyai' },
          { signal: AbortSignal.timeout(stopTimeoutMs) },
          { wait: false },
        );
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

module.exports = { createLive, micStream, watchSocket, storedLinesOf };
