// The one place that asks VideoDB's editor for a new video: the kept ranges of a recording
// joined in order, with subtitles made from what is said, a title in one of three styles
// and an end card. The result is a stream in VideoDB; the recording itself is never
// changed. Tracks added later are drawn above earlier ones: video, subtitles, titles.
const { ServiceError, request, safeError } = require('./errors');
const { mediaUrl } = require('./library');

const RENDER_DEADLINE_MS = 15 * 60 * 1000;
const { CARD_SECONDS } = require('./make');
const { picture, pieces, zoomKeyframes, hiddenClips } = require('./focus');

const TITLE_SECONDS = 2.5; // a title over the first seconds of the recording
const THIRD_SECONDS = 4; // a small label in the corner
const INK = '#17171C'; // what a card's words sit on
// The colours a person can choose, by name: the window offers the same names.
const HIGHLIGHTS = {
  yellow: '#FFD400',
  orange: '#FF6A2B',
  green: '#38C172',
  blue: '#4D8DFF',
  pink: '#FF5FA2',
  white: '#FFFFFF',
};
const BACKDROPS = {
  graphite: '#2B2F3A',
  cream: '#F2EFE9',
  navy: '#1E3A5F',
  plum: '#5B3B8C',
  ember: '#C43400',
  white: '#FFFFFF',
};
const LIGHT = new Set(['cream', 'white']); // backdrops that need dark words on a card
const PADDING = { S: 0.92, M: 0.86, L: 0.8 }; // how much of the frame the recording keeps
const CAPTION_SIZE = { S: 44, M: 56, L: 72 }; // set by test renders at 1280×720
const ALIGN = {
  top: 'top_center',
  middle: 'middle_center',
  bottom: 'bottom_center',
};
// Captions take colours as &HAABBGGRR.
const ass = (hex, alpha = '00') =>
  `&H${alpha}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();
const BLACK = '&H00000000';
const WHITE = '&H00FFFFFF';

// A caption style, as VideoDB's caption settings. Each was rendered on 1 Dec.
// captions: { style, size, position, colour } -> CaptionAsset options.
function captionLook(editor, { style, size, position, colour }) {
  const { FontStyling, BorderAndShadow, Positioning } = editor;
  const mark = ass(HIGHLIGHTS[colour] || HIGHLIGHTS.yellow);
  const points = CAPTION_SIZE[size] || CAPTION_SIZE.M;
  const font = (scale = 1, bold = true) =>
    new FontStyling({ size: Math.round(points * scale), bold });
  const outline = (width) =>
    new BorderAndShadow({
      style: 'outline_and_shadow',
      outline: width, // whole numbers only: VideoDB refuses 1.5
      outlineColor: BLACK,
      shadow: 1,
    });
  const placed = new Positioning({
    alignment: ALIGN[position] || ALIGN.bottom,
    marginV: 40,
  });
  const looks = {
    clean: { font: font(), primaryColor: WHITE, border: outline(2) },
    boxed: {
      font: font(0.9, false),
      primaryColor: WHITE,
      backColor: '&H33000000',
      border: new BorderAndShadow({
        style: 'opaque_box',
        outline: 8,
        outlineColor: '&H33000000',
        shadow: 0,
      }),
    },
    // Karaoke fills each word in the highlight colour as it is said.
    karaoke: {
      animation: 'karaoke',
      font: font(),
      primaryColor: mark,
      secondaryColor: WHITE,
      border: outline(2),
    },
    highlight: {
      animation: 'box_highlight',
      font: font(),
      primaryColor: WHITE,
      secondaryColor: mark,
      border: outline(2),
    },
    pop: {
      animation: 'impact',
      font: font(1.6),
      primaryColor: WHITE,
      secondaryColor: mark,
      border: outline(3),
    },
    supersize: {
      animation: 'supersize',
      font: font(),
      primaryColor: WHITE,
      secondaryColor: mark,
      border: outline(2),
    },
  };
  return { ...(looks[style] || looks.clean), position: placed };
}
// VideoDB's editor rendered 800 clips and refused 1,000 (2 Dec). make.js cuts at most 600
// silences, so a version stays under this with the person's own cuts and zooms.
const MAX_CLIPS = 800;

// A clip's length to the hundredth, cut so the clip never passes `end`: VideoDB adds the start
// and the length as floating point and refuses a clip past the video's end, and 115.18 + 3.62
// is 118.80000000000001, past a 118.8 s recording.
function lengthWithin(start, end) {
  let length = Math.floor((end - start) * 100 + 1e-6) / 100;
  while (length > 0 && start + length > end)
    length = Math.round(length * 100 - 1) / 100;
  return length;
}

function createEditing({ account, assertCurrent, editor, ensureCollection }) {
  return {
    // Re-recording from a point: the recording up to `from`, then the whole take, made into a
    // new video in Record.md's collection so every edit works on it as on any recording. Its
    // transcript is asked for at once. -> { videoId, duration, streamUrl, playerUrl }
    async joinTake({ videoId, from, takeVideoId, takeDuration, title, wait = 5000, tries = 120 }) {
      if (!editor?.EditorTimeline || typeof ensureCollection !== 'function')
        throw new ServiceError('unavailable', 'Joining a take is not available in this build.');
      const scope = account();
      const { EditorTimeline, Track, Clip, EditorVideoAsset } = editor;
      const timeline = new EditorTimeline(scope.conn);
      const video = new Track();
      const before = Math.floor(from * 100) / 100;
      const after = Math.floor(takeDuration * 100) / 100;
      if (before > 0)
        video.addClip(0, new Clip({ asset: new EditorVideoAsset({ id: videoId, start: 0 }), duration: before }));
      video.addClip(before, new Clip({ asset: new EditorVideoAsset({ id: takeVideoId, start: 0 }), duration: after }));
      timeline.addTrack(video);
      const stream = await request(() => timeline.generateStream(), {
        timeoutMs: RENDER_DEADLINE_MS,
        mutation: true,
      });
      assertCurrent(scope);
      // VideoDB prepares a file of the stream; when it is ready it has an address.
      const asked = await request(() => timeline.downloadStream(stream), { timeoutMs: 60000 });
      let file = mediaUrl(asked?.downloadUrl || asked?.download_url);
      for (let i = 0; !file && asked?.output_url && i < tries; i++) {
        await new Promise((done) => setTimeout(done, wait));
        const status = await fetch(asked.output_url).then((r) => r.json()).catch(() => null);
        file = mediaUrl(status?.data?.download_url || status?.data?.downloadUrl);
      }
      if (!file)
        throw new ServiceError('invalid-response', 'VideoDB did not finish joining the take. Try again.');
      const collectionId = await ensureCollection();
      const coll = await scope.conn.getCollection(collectionId);
      const made = await request(() => coll.uploadURL({ url: file, mediaType: 'video', name: title }), {
        timeoutMs: RENDER_DEADLINE_MS,
        mutation: true,
      });
      assertCurrent(scope);
      if (!made?.id)
        throw new ServiceError('invalid-response', 'VideoDB did not keep the joined take. Try again.');
      // The joined take is a recording of its own, so it needs its own transcript. If VideoDB
      // does not take the request, the take still joins; Make waits for the transcript and says
      // so if it never comes (takes.js), and opening the recording asks again.
      const notIndexed = (code) => {
        console.warn(`[take] the joined take's transcript was not requested: ${code}`);
        return false;
      };
      const indexed = await request(() => made.indexSpokenWords(), { timeoutMs: RENDER_DEADLINE_MS }).then(
        (result) => result?.success === true || notIndexed('not-accepted'),
        (error) => notIndexed(safeError(error).code),
      );
      return {
        indexed,
        videoId: made.id,
        duration: Number(made.length) || before + after,
        streamUrl: mediaUrl(made.streamUrl),
        playerUrl: mediaUrl(made.playerUrl),
      };
    },
    // ranges: [{ start, end }] of the original, in order. subtitles: boolean.
    // title: the title's words, or '' for none. titleStyle: 'over' the first seconds,
    // an opening 'card' before the recording, or a lower 'third' in the corner.
    // endText: words for a card after the recording, or ''. captions: { style, size,
    // position, colour } or undefined for the plain style. look: { frame, padding,
    // background, crop: { top, right, bottom, left } as parts of the frame }.
    // zooms: [{ from, to, amount, speed, x, y }] and hides: [{ from, to, box }], in the
    // original's time and the picture's parts (see focus.js). -> { streamUrl, playerUrl }
    async makeVersion({
      videoId,
      ranges,
      subtitles,
      title,
      titleStyle = 'over',
      endText = '',
      captions,
      look = {},
      zooms = [],
      hides = [],
    }) {
      if (!editor?.EditorTimeline)
        throw new ServiceError(
          'unavailable',
          'Making a video is not available in this build.',
        );
      if (
        typeof videoId !== 'string' ||
        !Array.isArray(ranges) ||
        !ranges.length ||
        !ranges.every(
          (r) =>
            Number.isFinite(r?.start) &&
            Number.isFinite(r?.end) &&
            r.start >= 0 &&
            r.end > r.start,
        )
      )
        throw new ServiceError(
          'invalid-input',
          'There is nothing to make a video from.',
        );
      const scope = account();
      const {
        EditorTimeline,
        Track,
        Clip,
        EditorVideoAsset,
        CaptionAsset,
        EditorTextAsset,
        Font,
        Background,
        Position,
        Offset,
      } = editor;
      const { Crop, Motion, Keyframe, EditorImageAsset } = editor;
      const timeline = new EditorTimeline(scope.conn);
      const backdrop = look.frame
        ? BACKDROPS[look.background] || BACKDROPS.graphite
        : null;
      const crop =
        look.crop &&
        ['top', 'right', 'bottom', 'left'].some((side) => look.crop[side] > 0)
          ? new Crop(look.crop)
          : null;
      // A framed or cropped recording sits on the backdrop; cards keep their ink.
      if (backdrop) timeline.background = backdrop;
      // An opening card comes before the recording, so everything else starts after it.
      const lead = title && titleStyle === 'card' ? CARD_SECONDS : 0;
      if ((lead || endText) && !backdrop) timeline.background = INK;
      const cardInk = backdrop && LIGHT.has(look.background) ? INK : '#FFFFFF';
      const base = backdrop ? PADDING[look.padding] || PADDING.M : 1;
      const pic = picture(crop ? look.crop : null, base);
      // Never longer than the source: a length is cut to the hundredth, not rounded.
      const kept = ranges
        .map((r) => ({
          start: r.start,
          end: r.start + lengthWithin(r.start, r.end),
        }))
        .filter((r) => r.end > r.start);
      // Zooms split the kept ranges further; past what VideoDB's editor takes, say so.
      const parts = pieces(kept, zooms);
      if (parts.length > MAX_CLIPS)
        throw new ServiceError(
          'too-many-cuts',
          'This version has more cuts and zooms than VideoDB can join. Remove some and try again.',
        );
      const video = new Track();
      let at = 0;
      for (const piece of parts) {
        const duration = lengthWithin(piece.start, piece.end);
        if (duration <= 0) continue;
        const motion = piece.zoom
          ? new Motion({
              keyframes: Object.fromEntries(
                Object.entries(
                  zoomKeyframes({ ...piece, end: piece.start + duration }, base, pic),
                ).map(([property, keys]) => [
                  property,
                  keys.map((k) => new Keyframe(k)),
                ]),
              ),
            })
          : null;
        video.addClip(
          Number((lead + at).toFixed(2)),
          new Clip({
            asset: new EditorVideoAsset({
              id: videoId,
              start: piece.start,
              ...(crop ? { crop } : {}),
            }),
            duration,
            // A crop is shown whole, on the backdrop; a frame leaves a margin round it.
            ...(crop ? { fit: 'contain' } : {}),
            ...(backdrop ? { scale: PADDING[look.padding] || PADDING.M } : {}),
            ...(motion ? { motion } : {}),
          }),
        );
        at += duration;
      }
      timeline.addTrack(video);
      // A hidden part: a still of its first moment, cropped to the box, blurred and laid over
      // it, under the captions. A still and not the video: VideoDB captions every video on the
      // timeline, so a second copy of the recording repeated every caption (dev, 2 Dec).
      const hidden = hiddenClips(kept, hides, crop ? look.crop : null, base, lead);
      if (hidden.length) {
        const source = await request(
          async () => {
            const coll = await scope.conn.getCollection(
              typeof ensureCollection === 'function' ? await ensureCollection() : undefined,
            );
            return coll.getVideo(videoId);
          },
          { timeoutMs: 60000 },
        );
        const blurred = new Track();
        for (const h of hidden) {
          const still = await request(() => source.generateThumbnail(h.sourceStart), {
            timeoutMs: 60000,
          });
          if (!still?.id)
            throw new ServiceError('invalid-response', 'VideoDB did not make the still to blur. Try again.');
          blurred.addClip(
            h.at,
            new Clip({
              asset: new EditorImageAsset({ id: still.id, crop: new Crop(h.crop) }),
              duration: h.duration,
              fit: 'contain',
              filter: 'blur',
              scale: h.scale,
              offset: new Offset(h.offset),
            }),
          );
        }
        timeline.addTrack(blurred);
      }
      const total = Number(at.toFixed(2));
      if (subtitles) {
        const said = new Track();
        said.addClip(
          lead,
          new Clip({
            asset: new CaptionAsset({
              src: 'auto',
              ...(captions ? captionLook(editor, captions) : {}),
            }),
            duration: total,
          }),
        );
        timeline.addTrack(said);
      }
      const words = (text, size, boxed) =>
        new EditorTextAsset({
          text,
          font: new Font({ size, color: boxed ? '#FFFFFF' : cardInk }),
          ...(boxed
            ? { background: new Background({ color: INK, opacity: 0.85 }) }
            : {}),
        });
      const titles = new Track();
      if (title && titleStyle === 'card')
        titles.addClip(
          0,
          new Clip({ asset: words(title, 44, false), duration: CARD_SECONDS }),
        );
      else if (title && titleStyle === 'third')
        titles.addClip(
          0,
          new Clip({
            asset: words(title, 28, true),
            duration: Math.min(THIRD_SECONDS, total),
            // Anchored bottom-left, then moved in from the corner by a part of the frame.
            position: Position.bottomLeft,
            offset: new Offset({ x: 0.04, y: -0.12 }),
          }),
        );
      else if (title)
        titles.addClip(
          0,
          new Clip({
            asset: words(title, 44, true),
            duration: Math.min(TITLE_SECONDS, total),
          }),
        );
      if (endText)
        titles.addClip(
          Number((lead + total).toFixed(2)),
          new Clip({
            asset: words(endText, 44, false),
            duration: CARD_SECONDS,
          }),
        );
      if (titles.clips.length) timeline.addTrack(titles);
      // Asked once: a render that may have been accepted is never sent a second time.
      const stream = await request(() => timeline.generateStream(), {
        timeoutMs: RENDER_DEADLINE_MS,
        mutation: true,
      });
      assertCurrent(scope);
      const streamUrl = mediaUrl(stream || timeline.streamUrl);
      if (!streamUrl)
        throw new ServiceError(
          'invalid-response',
          'VideoDB did not return the new video. Try again.',
        );
      return { streamUrl, playerUrl: mediaUrl(timeline.playerUrl) };
    },
  };
}

module.exports = { createEditing, TITLE_SECONDS, THIRD_SECONDS };
