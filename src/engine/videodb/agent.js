// The VideoDB agent in Make: a request in plain words becomes a plan, the editor's own
// settings, which the person checks and applies in the window. The plan is worked out by
// VideoDB's model from what was said (timed lines), what is on screen when that is known, and
// the settings as they are now. Nothing is changed here: the window applies the plan.
// Tried on VideoDB's development servers on 2 Dec 2026, with real recordings.
const { safeError } = require('./errors');
const { writeText } = require('./ai-text');
const { MIN_HIDE } = require('./focus');

const MODEL = 'pro'; // the basic model inverted a request on a 33-minute meeting
const MAX_PROMPT_LINES = 60000; // characters of timed lines; longer recordings get coarser lines
const TIMEOUT = 150000;
const STYLES = ['clean', 'boxed', 'karaoke', 'highlight', 'pop', 'supersize'];
const COLOURS = ['yellow', 'orange', 'green', 'blue', 'pink', 'white'];
const BACKDROPS = ['graphite', 'cream', 'navy', 'plum', 'ember', 'white'];
const MAX_ITEMS = 40; // stretches, zooms or hidden parts in one plan
const SCREEN_LIMIT = 30 * 60; // seconds: longer recordings are not read for the screen
const SCREEN_POLL = 15000;
const SCREEN_TRIES = 60; // fifteen minutes

// words: [{ word, start, end }] -> [{ start, end, text }], a line per phrase: a pause, a
// sentence end or 12 seconds ends one. Long recordings are merged until they fit.
function linesOf(words) {
  const lines = [];
  let line = null;
  for (const w of words || []) {
    if (!line || w.start - line.end > 0.6 || line.end - line.start > 12) {
      if (line) lines.push(line);
      line = { start: w.start, end: w.end, text: w.word };
    } else {
      line.text += ` ${w.word}`;
      line.end = w.end;
    }
    if (/[.?!]$/.test(w.word)) {
      lines.push(line);
      line = null;
    }
  }
  if (line) lines.push(line);
  let merged = lines;
  const size = (list) => list.reduce((n, l) => n + l.text.length + 14, 0);
  // Fewer, longer lines first (down to about one a minute for two hours of talk) ...
  while (size(merged) > MAX_PROMPT_LINES && merged.length > 150) {
    const next = [];
    for (let i = 0; i < merged.length; i += 2) {
      const a = merged[i];
      const b = merged[i + 1];
      next.push(
        b ? { start: a.start, end: b.end, text: `${a.text} ${b.text}` } : a,
      );
    }
    merged = next;
  }
  // ... then each line keeps its start, so every moment can still be found.
  if (size(merged) > MAX_PROMPT_LINES) {
    const room = Math.max(
      40,
      Math.floor(MAX_PROMPT_LINES / merged.length) - 14,
    );
    merged = merged.map((l) =>
      l.text.length > room
        ? { ...l, text: `${l.text.slice(0, room - 1)}…` }
        : l,
    );
  }
  return merged;
}

const SCHEMA = `{
  "summary": "one short sentence for the person: what this plan does",
  "cut": {
    "silences": true or false (remove pauses where nothing is said),
    "trim": null, or { "from": seconds, "to": seconds } to keep only that stretch,
    "stretches": [ { "from": seconds, "to": seconds, "why": "a few words: what is said there" } ]
  },
  "captions": { "on": true or false, "style": one of ${STYLES.join('|')}, "size": "S"|"M"|"L", "position": "top"|"middle"|"bottom", "highlight": one of ${COLOURS.join('|')} },
  "text": { "title": words or null, "titleStyle": "over"|"card"|"third", "endCard": words or null },
  "look": { "frame": true or false (the recording smaller on a solid background), "background": one of ${BACKDROPS.join('|')} },
  "zooms": [ { "from": seconds, "to": seconds, "box": [x0, y0, x1, y1] fractions of the frame from the top-left, "why": "what is shown" } ],
  "hides": [ { "from": seconds, "to": seconds, "box": [x0, y0, x1, y1], "why": "what is blurred" } ],
  "notes": [ "anything asked for that this editor cannot do, or that the person should check" ]
}`;

// The prompt: what the editor can do, the recording, the settings now and the request.
function promptFor({
  title,
  duration,
  lines,
  screen,
  current,
  request,
  playhead,
}) {
  return `You turn a request about a screen recording into a plan for a simple video editor. Reply with JSON only, in this shape:
${SCHEMA}

Rules:
- Times are seconds of the recording (0 to ${duration.toFixed(1)}). Use the timed lines to find moments, and cut on line boundaries so no word is clipped.
- Change only what the request asks for; keep everything else exactly as in the current settings.
- A zoom or a blur needs a place on screen. Use the screen notes when they say where something is; otherwise use the middle of the frame and say in "notes" that the place should be checked.
- The editor cannot add music, change voices, translate, make vertical or square videos, or speed up. Put such parts of the request in "notes" and do not attempt them.
- If the request is vague, choose sensible settings and say so in "summary".
- "notes" is for the person, at most two short sentences: what was asked that the editor cannot do, or a place they should check. Leave it empty otherwise; do not repeat the summary or list what the editor cannot do unless it was asked for.
- A zoom lasts at least 2 seconds, so it can be seen.

Recording: "${title}", ${duration.toFixed(1)} s long.
What was said (start-end seconds: words):
${lines.map((l) => `${l.start.toFixed(1)}-${l.end.toFixed(1)}: ${l.text}`).join('\n') || '(nothing said)'}
${screen ? `\nWhat is on screen:\n${screen}\n` : ''}
Current settings:
${JSON.stringify(current)}

Request: ${request}${Number.isFinite(playhead) ? `\n(The video is paused at ${playhead.toFixed(1)} s. Only if the request says "here" or "this", it means this moment; otherwise ignore it.)` : ''}`;
}

// The model's reply, held to what the editor can do; anything else is dropped.
const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : null);
const pick = (value, list, fallback) =>
  list.includes(value) ? value : fallback;
const text = (value, limit = 80) =>
  typeof value === 'string' && value.trim()
    ? value.trim().slice(0, limit)
    : null;
function stretch(item, duration) {
  const from = num(item?.from);
  const to = num(item?.to);
  if (from === null || to === null) return null;
  const a = Math.max(0, Math.min(from, duration));
  const b = Math.max(0, Math.min(to, duration));
  return b - a >= 0.3
    ? { from: Math.round(a * 100) / 100, to: Math.round(b * 100) / 100 }
    : null;
}
function box(value) {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [x0, y0, x1, y1] = value.map((n) =>
    Math.max(0, Math.min(1, num(n) ?? -1)),
  );
  // No smaller than Make lets a person draw, so the engine takes what the plan offers.
  return x1 - x0 >= MIN_HIDE && y1 - y0 >= MIN_HIDE ? [x0, y0, x1, y1] : null;
}
function checkPlan(raw, duration, current) {
  const plan =
    typeof raw === 'string'
      ? JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || raw)
      : raw;
  if (!plan || typeof plan !== 'object') throw new Error('no plan');
  const c = current;
  const timed = (list, extra) =>
    (Array.isArray(list) ? list : [])
      .map((item) => {
        const span = stretch(item, duration);
        const more = extra(item);
        return span && more
          ? { ...span, ...more, why: text(item.why, 120) || '' }
          : null;
      })
      .filter(Boolean)
      .slice(0, MAX_ITEMS);
  const trim = plan.cut?.trim ? stretch(plan.cut.trim, duration) : null;
  return {
    summary: text(plan.summary, 300) || '',
    cut: {
      silences:
        typeof plan.cut?.silences === 'boolean'
          ? plan.cut.silences
          : c.cut.silences,
      trim,
      stretches: timed(plan.cut?.stretches, () => ({})),
    },
    captions: {
      on:
        typeof plan.captions?.on === 'boolean'
          ? plan.captions.on
          : c.captions.on,
      style: pick(plan.captions?.style, STYLES, c.captions.style),
      size: pick(plan.captions?.size, ['S', 'M', 'L'], c.captions.size),
      position: pick(
        plan.captions?.position,
        ['top', 'middle', 'bottom'],
        c.captions.position,
      ),
      highlight: pick(plan.captions?.highlight, COLOURS, c.captions.highlight),
    },
    text: {
      title:
        plan.text && 'title' in plan.text
          ? text(plan.text.title)
          : c.text.title,
      titleStyle: pick(
        plan.text?.titleStyle,
        ['over', 'card', 'third'],
        c.text.titleStyle,
      ),
      endCard:
        plan.text && 'endCard' in plan.text
          ? text(plan.text.endCard)
          : c.text.endCard,
    },
    look: {
      frame:
        typeof plan.look?.frame === 'boolean' ? plan.look.frame : c.look.frame,
      background: pick(plan.look?.background, BACKDROPS, c.look.background),
    },
    zooms: timed(plan.zooms, (z) => (box(z.box) ? { box: box(z.box) } : null)),
    hides: timed(plan.hides, (h) => (box(h.box) ? { box: box(h.box) } : null)),
    notes: (Array.isArray(plan.notes) ? plan.notes : [])
      .map((n) => text(n, 300))
      .filter(Boolean)
      .slice(0, 3),
  };
}

// The settings the window sends, held to the same shape before they reach the prompt.
function checkCurrent(current, title) {
  const c = current || {};
  return {
    cut: {
      silences: !!c.cut?.silences,
      trim: c.cut?.trim || null,
      stretches: [],
    },
    captions: {
      on: !!c.captions?.on,
      style: pick(c.captions?.style, STYLES, 'clean'),
      size: pick(c.captions?.size, ['S', 'M', 'L'], 'M'),
      position: pick(
        c.captions?.position,
        ['top', 'middle', 'bottom'],
        'bottom',
      ),
      highlight: pick(c.captions?.highlight, COLOURS, 'yellow'),
    },
    text: {
      title: c.text && 'title' in c.text ? text(c.text.title) : text(title),
      titleStyle: pick(c.text?.titleStyle, ['over', 'card', 'third'], 'over'),
      endCard: text(c.text?.endCard),
    },
    look: {
      frame: !!c.look?.frame,
      background: pick(c.look?.background, BACKDROPS, 'graphite'),
    },
  };
}

function createAgent(
  ctx,
  service,
  { now = () => Date.now(), poll = SCREEN_POLL, retryMs, wait } = {},
) {
  // Each recording's latest request; a later request or Stop on that recording makes an earlier
  // answer stale, while other recordings' requests carry on.
  const asked = new Map();
  const reading = new Set();

  return {
    commands: {
      // The screen map, read once per recording when the Agent is first opened, in the
      // background; a request made before it is ready goes without it.
      async prepareScreen({ id }) {
        const record = ctx.find(id);
        if (!record?.videoId || record.readOnly || record.status !== 'ready')
          return;
        if (record.screen?.status === 'ready' || reading.has(id)) return;
        if ((record.duration || 0) > SCREEN_LIMIT) return;
        reading.add(id);
        const scope = ctx.scope();
        try {
          const runId =
            record.screen?.runId ||
            (await service.startScreenMap(record.videoId));
          if (scope !== ctx.scope()) return;
          ctx.update(id, { screen: { status: 'working', runId } });
          for (let i = 0; i < SCREEN_TRIES; i++) {
            await new Promise((done) => setTimeout(done, poll));
            const found = await service.readScreenMap(record.videoId, runId);
            if (scope !== ctx.scope()) return;
            if (found.status === 'working') continue;
            ctx.update(id, {
              screen: { status: found.status, runId, text: found.text },
            });
            return;
          }
        } catch (error) {
          console.warn(
            `[agent] the screen was not read: ${safeError(error).code}`,
          );
          if (scope === ctx.scope())
            ctx.update(id, { screen: { status: 'error' } });
        } finally {
          reading.delete(id);
        }
      },
      // request: what the person asked; current: the Make settings now (as the window has them);
      // onTake: Make shows the recording's joined take, so its words and length are used.
      async askAgent({ id, request, current, playhead, onTake = false }) {
        const record = ctx.find(id);
        if (!record?.videoId || record.readOnly || record.status !== 'ready')
          return;
        const take =
          onTake && record.take?.status === 'ready' ? record.take : null;
        const videoId = take ? take.videoId : record.videoId;
        const duration = (take ? take.duration : record.duration) || 0;
        const mine = (asked.get(id) || 0) + 1;
        asked.set(id, mine);
        const scope = ctx.scope();
        const started = now();
        ctx.update(id, {
          agent: { status: 'working', request, step: 'words' },
        });
        const stale = () => asked.get(id) !== mine || scope !== ctx.scope();
        try {
          const found = await service.transcript(videoId);
          if (stale()) return;
          const screen =
            !take && record.screen?.status === 'ready'
              ? record.screen.text
              : '';
          ctx.update(id, {
            agent: {
              status: 'working',
              request,
              step: 'plan',
              screen: !!screen,
            },
          });
          const settings = checkCurrent(current, record.title);
          const text = promptFor({
            title: record.title,
            duration,
            lines: linesOf(found?.words || []),
            screen,
            current: settings,
            request,
            playhead,
          });
          // No length limit: the larger model thinks before it writes, and a limit counts both
          // (ai-text.js). A free plan gets the basic model's plan.
          const written = await writeText(
            (model) => service.generateText(text, { model, json: true, timeoutMs: TIMEOUT }),
            { model: MODEL, what: 'agent plan', goOn: () => !stale(), retryMs, wait },
          );
          if (stale() || !written) return;
          const plan = checkPlan(written.output, duration, settings);
          ctx.update(id, {
            agent: {
              status: 'ready',
              request,
              plan,
              onTake: !!take,
              screen: !!screen,
              seconds: Math.round((now() - started) / 1000),
            },
          });
        } catch (error) {
          if (stale()) return;
          const safe = safeError(error);
          console.warn(`[agent] no plan: ${safe.code}`);
          ctx.update(id, {
            agent: {
              status: 'error',
              request,
              message:
                safe.code === 'insufficient-credit' ||
                /credit|balance/i.test(safe.message || '')
                  ? 'VideoDB has no credit left for this. Add credit and try again.'
                  : 'VideoDB could not work out a plan. Try again, or ask in other words.',
            },
          });
        }
      },
      // Stop working out a plan, or put one away (applied or discarded).
      closeAgent({ id }) {
        asked.set(id, (asked.get(id) || 0) + 1);
        if (ctx.find(id)?.agent) ctx.update(id, { agent: null });
      },
    },
  };
}

module.exports = { createAgent, linesOf, checkPlan, checkCurrent, promptFor };
