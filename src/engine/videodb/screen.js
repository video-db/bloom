// What is on screen in a recording, for the agent to place zooms and blurs: VideoDB reads the
// text on screen and lists what is where, every 10 seconds, at 480p. Tested on dev 2 Dec: the
// places are right for large things (a dialog, a panel, a message) and a few per cent off, so
// the person checks each place (docs/research/2026-12-02-make-agent/screen-test).
const { ServiceError } = require('./errors');

const MAX_TEXT = 20000; // characters of screen notes given to the agent
const PROMPT =
  'This is a frame of a screen recording. List the main things on screen a viewer might want to zoom into (windows, dialogs, panels, buttons, tables, messages) and anything private that should be blurred (email addresses, names, keys, phone numbers). For each, a short label and its box as [x0, y0, x1, y1], fractions of the frame from the top-left.';

function createScreen({ account, read }) {
  const video = async (scope, id) => {
    const coll = scope.collection || (await scope.conn.getCollection());
    return coll.getVideo(id);
  };
  return {
    // Starts the run; -> its id.
    async startScreenMap(videoId) {
      const scope = account();
      const item = await read(scope, () => video(scope, videoId));
      const run = await read(scope, () =>
        item.understand(
          [
            { type: 'ocr', name: 'text', config: { model: 'basic' } },
            {
              type: 'vlm',
              name: 'screen',
              config: {
                model: 'pro',
                prompt: PROMPT,
                schema: {
                  summary: 'string',
                  elements: [{ label: 'string', box: ['number'] }],
                  private: [{ what: 'string', box: ['number'] }],
                },
              },
            },
          ],
          {
            segmentation: { type: 'time', seconds: 10 },
            sampling: { strategy: 'uniform', frame_count: 1 },
            transform: { resolution: '480p' },
          },
        ),
      );
      if (!run?.id)
        throw new ServiceError(
          'invalid-response',
          'VideoDB did not start reading the screen.',
        );
      return run.id;
    },
    // -> { status: 'working' | 'ready' | 'error', text } with text the notes, once ready.
    async readScreenMap(videoId, runId) {
      const scope = account();
      const item = await read(scope, () => video(scope, videoId));
      const run = await read(scope, () => item.getUnderstanding(runId));
      const analyzers = run?.listAnalyzers?.() || [];
      const states = analyzers.map((a) => a.status);
      if (states.some((s) => s === 'failed'))
        return { status: 'error', text: '' };
      if (!analyzers.length || states.some((s) => s !== 'done'))
        return { status: 'working', text: '' };
      const out = {};
      for (const a of analyzers)
        out[a.name] = await read(scope, () => a.getOutput());
      const words = new Map(
        (out.text?.scenes || []).map((s) => [s.start, s.data?.text || '']),
      );
      const box = (b) =>
        Array.isArray(b)
          ? `[${b.map((n) => Number(n).toFixed(2)).join(',')}]`
          : '';
      let text = '';
      for (const s of out.screen?.scenes || []) {
        const d = s.data || {};
        const line = `${s.start}-${s.end} s: ${d.summary || ''}
  places: ${(d.elements || []).map((e) => `${e.label} ${box(e.box)}`).join('; ')}
  private: ${(d.private || []).map((p) => `${p.what} ${box(p.box)}`).join('; ') || 'none'}
  text on screen: ${String(words.get(s.start) || '')
    .replace(/\s+/g, ' ')
    .slice(0, 300)}\n`;
        if (text.length + line.length > MAX_TEXT) break;
        text += line;
      }
      return { status: 'ready', text };
    },
  };
}

module.exports = { createScreen };
