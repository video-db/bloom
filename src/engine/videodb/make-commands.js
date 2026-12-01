// Versions of a recording: new videos made from it for a purpose. The video is made by
// VideoDB and stays there; the list of a recording's versions is kept with the recording
// on this Mac. The original is never changed.
const { randomUUID } = require('node:crypto');
const { plan, chaptersFor, CARD_SECONDS } = require('./make');

const RECIPES = { walkthrough: 'Walkthrough', tidy: 'Just tidy' };
const MAX_VERSIONS = 20;

function createMakeCommands(ctx, service) {
  const nameFor = (record, recipe) => {
    const base = RECIPES[recipe];
    const taken = new Set((record.versions || []).map((v) => v.name));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++)
      if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  };
  // recipe: where the choices started, which names the version. choices: silences,
  // fillers, subtitles, title, chapters, end (each on or off); strength: 'natural' or
  // 'tight' silences; keep: where the cuts the person kept start. captionStyle,
  // captionSize, captionPosition, highlight: how subtitles look. frame, padding,
  // background, crop, colour: how the recording looks. zooms, hides: Focus (focus.js).
  // manual: stretches the person cut; trim: { from, to } kept of the start and the end. text: the title's
  // words; titleStyle: 'over' | 'card' | 'third'; endText: the end card's words.
  async function makeVersion({
    id,
    recipe = 'walkthrough',
    silences,
    fillers = false,
    strength = 'natural',
    keep = [],
    captionStyle = 'clean',
    captionSize = 'M',
    captionPosition = 'bottom',
    highlight = 'yellow',
    frame = false,
    padding = 'M',
    background = 'graphite',
    crop,
    colour = 'none',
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
    const record = ctx.find(id);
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
    // Silences, filler sounds and subtitles all come from what was said.
    if ((silences || fillers || subtitles) && !record.transcript)
      return fail(
        'Add a transcript first: silences and subtitles come from it.',
      );
    const made = plan(record, {
      silences,
      fillers,
      strength,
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
    const cutsSomething = manual.length > 0 || !!trim;
    if (!silences && !fillers && !cutsSomething && !subtitles && !title && !closing)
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
        look: { frame, padding, background, crop, colour },
        zooms: zooms.map(({ from, to, amount, speed, x, y }) => ({
          from,
          to,
          amount,
          speed,
          x,
          y,
        })),
        hides: hides.map(({ from, to, box }) => ({ from, to, box })),
      });
    } catch (error) {
      // Said once, on the page it happened on. When VideoDB may have got the request,
      // "nothing was changed" would not be true of VideoDB, only of this recording.
      if (scope === ctx.scope())
        fail(
          error?.uncertain || error?.code === 'timeout'
            ? 'VideoDB did not answer in time, so Record.md has no video to show. This recording is unchanged; try again.'
            : 'The video could not be made. This recording is unchanged; try again.',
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
      chapters: chapters ? chaptersFor(current, made.cuts, lead) : [],
    };
    ctx.update(id, {
      versions: [...(current.versions || []), version],
      making: { status: 'ready', version: version.id },
    });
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

module.exports = { createMakeCommands };
