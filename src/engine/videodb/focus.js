// Focus: zooms and hidden parts of the screen, worked out against the kept ranges of a
// recording. Times are the original's; places are parts of the picture as the person saw
// it (after any crop). Calibrated on VideoDB's editor on 1 Dec: a clip's offset is a part
// of the frame, positive to the right and down, and a clip scaled about its centre by s
// brings the point c to the middle when offset by (0.5 - c) * s.
const RAMP = { smooth: 0.6, quick: 0.25 }; // seconds to zoom in and out
// The smallest hidden part, across and down, as a part of the picture. VideoDB's editor sets
// no lower bound on a crop, so this is the smallest box Make can draw: a smaller drag is a
// click. Make's window (crop-drag.js) and the Agent use the same; a test holds them together.
const MIN_HIDE = 0.03;
const round = (n) => Math.round(n * 1000) / 1000;

// How much of the frame the picture takes, across and down, once cropped and framed.
// crop: { top, right, bottom, left } parts taken off, or null. scale: the frame's padding.
function picture(crop, scale = 1) {
  const cw = crop ? 1 - crop.left - crop.right : 1;
  const ch = crop ? 1 - crop.top - crop.bottom : 1;
  // A crop is fitted whole into a frame of the same shape as the recording.
  const fit = Math.min(1 / cw, 1 / ch);
  return { cw, ch, w: cw * fit * scale, h: ch * fit * scale };
}

// The kept ranges cut further where a zoom starts or ends, each piece in the version's
// order with the zoom that covers it (or none). ranges: [{ start, end }] of the original.
function pieces(ranges, zooms = []) {
  const out = [];
  for (const range of ranges) {
    const marks = new Set([range.start, range.end]);
    for (const z of zooms)
      for (const at of [z.from, z.to])
        if (at > range.start && at < range.end) marks.add(at);
    const cuts = [...marks].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const start = cuts[i];
      const end = cuts[i + 1];
      const zoom =
        zooms.find((z) => z.from <= start + 1e-6 && z.to >= end - 1e-6) || null;
      out.push({ start, end, zoom });
    }
  }
  return out;
}

// Keyframes for a piece under a zoom: in at the zoom's start, out at its end, held
// between. base: the frame's padding scale; pic: what picture() says.
function zoomKeyframes(piece, base, pic) {
  const z = piece.zoom;
  const length = piece.end - piece.start;
  const ramp = Math.min(RAMP[z.speed] || RAMP.smooth, length / 2);
  const scale = base * z.amount;
  const x = round((0.5 - z.x) * pic.w * z.amount);
  const y = round((0.5 - z.y) * pic.h * z.amount);
  const startsHere = Math.abs(piece.start - z.from) < 1e-6;
  const endsHere = Math.abs(piece.end - z.to) < 1e-6;
  const track = (rest, full) => {
    const keys = [];
    if (startsHere) keys.push({ time: 0, value: rest });
    keys.push({ time: startsHere ? ramp : 0, value: full, easing: 'ease_in_out' });
    if (endsHere) {
      keys.push({ time: round(length - ramp), value: full });
      keys.push({ time: round(length), value: rest, easing: 'ease_in_out' });
    } else keys.push({ time: round(length), value: full });
    // VideoDB refuses keyframes at the same moment: in a piece too short for both ramps the
    // zoom goes in and comes straight out, so a key that does not move time on is dropped.
    return keys.filter((k, i) => i === 0 || k.time > keys[i - 1].time + 0.004);
  };
  return {
    scale: track(base, scale),
    'offset.x': track(0, x),
    'offset.y': track(0, y),
  };
}

// Where each hidden part shows in the version: [{ at, duration, sourceStart, crop,
// scale, offset }]. ranges: the kept ranges in order; at counts from the version's start
// (lead: an opening card before the recording).
function hiddenClips(ranges, hides = [], crop = null, base = 1, lead = 0) {
  const pic = picture(crop, base);
  const out = [];
  let at = lead;
  for (const range of ranges) {
    const length = range.end - range.start;
    for (const h of hides) {
      const from = Math.max(h.from, range.start);
      const to = Math.min(h.to, range.end);
      if (to - from < 0.05) continue;
      const b = h.box;
      const bw = 1 - b.left - b.right;
      const bh = 1 - b.top - b.bottom;
      // The box in the recording's own picture, before the crop.
      const source = crop
        ? {
            left: crop.left + b.left * pic.cw,
            top: crop.top + b.top * pic.ch,
            w: bw * pic.cw,
            h: bh * pic.ch,
          }
        : { left: b.left, top: b.top, w: bw, h: bh };
      // Fitted whole into the frame, it is as big as the frame allows; scaled down to the
      // box's size where the person saw it.
      const fit = Math.min(1 / source.w, 1 / source.h);
      out.push({
        at: round(at + (from - range.start)),
        duration: round(to - from),
        sourceStart: round(from),
        crop: {
          top: round(source.top),
          left: round(source.left),
          right: round(1 - source.left - source.w),
          bottom: round(1 - source.top - source.h),
        },
        scale: round((bw * pic.w) / (source.w * fit)),
        offset: {
          x: round((b.left + bw / 2 - 0.5) * pic.w),
          y: round((b.top + bh / 2 - 0.5) * pic.h),
        },
      });
    }
    at += length;
  }
  return out;
}

module.exports = { picture, pieces, zoomKeyframes, hiddenClips, RAMP, MIN_HIDE };
