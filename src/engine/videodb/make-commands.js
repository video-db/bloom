// Versions of a recording: new videos made from it for a purpose. The video is made by
// VideoDB and stays there; the list of a recording's versions is kept with the recording
// on this Mac. The original is never changed.
const { randomUUID } = require('node:crypto');
const { plan, chaptersFor, CARD_SECONDS } = require('./make');

const RECIPES = { walkthrough: 'Walkthrough', tidy: 'Just tidy' };
const MAX_VERSIONS = 20;
const NOT_MADE =
  'The video could not be made. This recording is unchanged; try again.';
// A request the engine refuses would be refused again as it is, so it asks for a change.
const REFUSED =
  'Record.md could not make this version with these choices. Change one and try again.';

// True when the choices change something: a cut, words, or a look or focus of its own. A
// version that only crops, frames, zooms or hides a part is a version. Make's window asks
// the same before it offers Make video (ui/workspace/make.js); a test holds them together.
const SIDES = ['top', 'right', 'bottom', 'left'];
// A box's sides with a hair below 0, from floating point, taken as 0 (validate.js allows it).
const inside = (box) =>
  Object.fromEntries(SIDES.map((side) => [side, Math.max(0, box[side])]));
function changesSomething({
  silences,
  manual = [],
  trim,
  subtitles,
  title,
  end,
  frame,
  crop,
  zooms = [],
  hides = [],
}) {
  return (
    !!silences ||
    manual.length > 0 ||
    !!trim ||
    !!subtitles ||
    !!title ||
    !!end ||
    !!frame ||
    (!!crop && SIDES.some((side) => crop[side] > 0)) ||
    zooms.length > 0 ||
    hides.length > 0
  );
}

const before = (record, at) => ({
  ...record,
  marks: (record.marks || []).filter((m) => m.at < at),
  summary: record.summary && {
    ...record.summary,
    chapters: (record.summary.chapters || []).filter((c) => c.at < at),
  },
});

function createMakeCommands(ctx, service) {
  const nameFor = (record, recipe) => {
    const base = RECIPES[recipe];
    const taken = new Set((record.versions || []).map((v) => v.name));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++)
      if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  };
  // recipe: where the choices started, which names the version. choices: silences,
  // subtitles, title, chapters, end (each on or off); keep: where the silences the person
  // kept start; manual: stretches the person cut; trim: { from, to } kept of the start and
  // the end. captionStyle, captionSize, captionPosition, highlight: how subtitles look.
  // frame, padding, background, crop: how the recording looks. zooms, hides: Focus
  // (focus.js). text: the title's words; titleStyle: 'over' | 'card' | 'third'; endText:
  // the end card's words.
  async function makeVersion({
    id,
    recipe = 'walkthrough',
    onTake = false,
    silences,
    keep = [],
    captionStyle = 'clean',
    captionSize = 'M',
    captionPosition = 'bottom',
    highlight = 'yellow',
    frame = false,
    padding = 'M',
    background = 'graphite',
    crop,
    zooms = [],
    hides = [],
    manual = [],
    trim,
    subtitles,
    title,
    chapters,
    text,
    titleStyle = 'over',
    end = false,
    endText = '',
  }) {
    const scope = ctx.scope();
    const own = ctx.find(id);
    // Made from the joined take when Make was showing it: its video, length and silences.
    const take = onTake && own?.take?.status === 'ready' ? own.take : null;
    const record = take
      ? {
          ...own,
          videoId: take.videoId,
          duration: take.duration,
          quiet: take.quiet || [],
          transcript: take.transcript || '',
        }
      : own;
    if (
      !record?.videoId ||
      record.readOnly ||
      record.status !== 'ready' ||
      record.making?.status === 'working'
    )
      return;
    const fail = (message) =>
      ctx.update(id, { making: { status: 'error', message } });
    if ((record.versions || []).length >= MAX_VERSIONS)
      return fail(
        'This recording has as many versions as Record.md keeps. Remove one first.',
      );
    // Silences and subtitles both come from what was said.
    if ((silences || subtitles) && !record.transcript)
      return fail(
        'Add a transcript first: silences and subtitles come from it.',
      );
    const made = plan(record, {
      silences,
      keep,
      manual: manual.map(({ from, to }) => ({ from, to })),
      trim: trim ? { from: trim.from, to: trim.to } : null,
    });
    if (!made.ranges.length)
      return fail('Nothing would be left of this recording.');
    // A title card with no words is not a title card.
    if (title && text !== undefined && !text.trim()) title = false;
    // The same goes for an end card.
    const closing = end ? endText.trim().slice(0, 80) : '';
    const lead = title && titleStyle === 'card' ? CARD_SECONDS : 0;
    if (
      !changesSomething({
        silences,
        manual,
        trim,
        subtitles,
        title,
        end: !!closing,
        frame,
        crop,
        zooms,
        hides,
      })
    )
      return fail('Choose at least one change to make.');
    ctx.update(id, { making: { status: 'working' } });
    let result;
    try {
      result = await service.makeVersion({
        videoId: record.videoId,
        ranges: made.ranges,
        subtitles: !!subtitles,
        title: title ? (text ?? record.title).trim().slice(0, 80) : '',
        titleStyle,
        endText: closing,
        captions: {
          style: captionStyle,
          size: captionSize,
          position: captionPosition,
          colour: highlight,
        },
        look: { frame, padding, background, crop: crop && inside(crop) },
        zooms: zooms.map(({ from, to, amount, speed, x, y }) => ({
          from,
          to,
          amount,
          speed,
          x,
          y,
        })),
        hides: hides.map(({ from, to, box }) => ({ from, to, box: inside(box) })),
      });
    } catch (error) {
      // Said once, on the page it happened on. When VideoDB may have got the request,
      // "nothing was changed" would not be true of VideoDB, only of this recording.
      if (scope === ctx.scope())
        fail(
          error?.code === 'too-many-cuts'
            ? error.message
            : error?.uncertain || error?.code === 'timeout'
              ? 'VideoDB did not answer in time, so Record.md has no video to show. This recording is unchanged; try again.'
              : NOT_MADE,
        );
      return;
    }
    if (scope !== ctx.scope()) return;
    const current = ctx.find(id);
    if (!current) return;
    const version = {
      id: `v-${randomUUID()}`,
      recipe,
      name: nameFor(current, recipe),
      streamUrl: result.streamUrl,
      playerUrl: result.playerUrl,
      // Cards add their own seconds before and after the recording.
      duration: made.length + lead + (closing ? CARD_SECONDS : 0),
      lead,
      createdAt: Date.now(),
      cuts: made.cuts,
      subtitles: !!subtitles,
      titled: !!title,
      // Made from a joined take: where the take starts. Marks after it are not in the version.
      ...(take ? { takeFrom: take.from } : {}),
      // From a take, only marks and chapters before it still hold.
      chapters: chapters
        ? chaptersFor(take ? before(current, take.from) : current, made.cuts, lead)
        : [],
    };
    // On disk at once: a version is known only to this computer's library.
    ctx.update(
      id,
      {
        versions: [...(current.versions || []), version],
        making: { status: 'ready', version: version.id },
      },
      { durable: true, keepOnFailure: true },
    );
  }
  return {
    commands: {
      makeVersion,
      // Takes a version off this recording's list on this Mac. Its video stays in VideoDB,
      // so a link already shared keeps working.
      removeVersion({ id, version }) {
        const record = ctx.find(id);
        if (!record?.versions?.some((v) => v.id === version)) return;
        ctx.update(id, {
          versions: record.versions.filter((v) => v.id !== version),
          // A version still being made stays in hand; only a finished note is cleared.
          ...(record.making?.status === 'working' ? {} : { making: null }),
        });
      },
    },
  };
}

module.exports = { createMakeCommands, changesSomething, before, NOT_MADE, REFUSED };
