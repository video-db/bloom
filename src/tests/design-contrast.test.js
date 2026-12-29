// Contrast, worked out from tokens.css and the stylesheets as they are: text holds WCAG AA
// (4.5:1, 3:1 for large text), and the parts of a control that show its state hold 3:1, in
// light and dark. Each figure is the one in the 3.1.0 design review.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { UI, read, declarations, themes, resolve, rule, colour, over, contrast, tokens } = require('./helpers/css');

const WHITE = colour('#fff');
// A ratio as measured, to within how a half step of one channel rounds on screen.
function near(a, b, expected, label = '') {
  const got = contrast(a, b);
  assert.ok(Math.abs(got - expected) <= 0.06, `${label} ${got.toFixed(2)}:1, measured ${expected}:1`);
  return got;
}

test('the colour reader agrees with the measured figures', () => {
  const t = tokens('light');
  // White on the deep orange of primary actions, and on its hover.
  near(WHITE, t('--action'), 5.41);
  near(WHITE, t('--action-hover'), 6.43);
  // A tint over another colour, as color-mix with transparent draws it.
  const tint = over(t('color-mix(in srgb, var(--brand) 14%, transparent)'), t('--fill'));
  near(t('--ink'), tint, 13.24);
  assert.deepEqual(colour('rgba(0, 0, 0, 0.5)'), [0, 0, 0, 0.5]);
  assert.deepEqual(colour('#fff'), [255, 255, 255, 1]);
  assert.equal(contrast(colour('#000'), WHITE), 21);
});

test('D1: Make’s new-take label is ink at the caption size on its orange', () => {
  const label = rule(read('workspace/recording.css'), '.lane i.take.new b');
  const fill = rule(read('workspace/recording.css'), '.lane i.take.new').background;
  assert.equal(label.color, 'var(--ink)');
  assert.equal(label['font-size'], 'var(--t-caption)');
  for (const [theme, measured] of [['light', 8.39], ['dark', 6.68]]) {
    const t = tokens(theme);
    assert.ok(near(t(label.color), t(fill), measured, theme) >= 4.5, theme);
  }
});

test('D2: the VideoDB agent mark has a ring in dark, and its slash is the brand orange', () => {
  const css = read('workspace/recording.css');
  const ring = rule(css, '.amark.vdb', '@media (prefers-color-scheme: dark)')['box-shadow'];
  assert.equal(ring, 'inset 0 0 0 1px var(--line2)');
  assert.equal(rule(css, '.amark.vdb', '')['box-shadow'], undefined, 'no ring in light');
  assert.equal(rule(css, '.amark.vdb i').background, 'var(--brand)');
  const tile = (theme) => tokens(theme)(rule(css, '.amark.vdb').background);
  // The ring outlines the tile against the dark surface (decorative, aria-hidden).
  near(tokens('dark')('--line2'), tokens('dark')('--paper'), 1.66, 'ring');
  for (const theme of ['light', 'dark'])
    assert.ok(near(tokens(theme)('--brand'), tile(theme), 5.09, `${theme} slash`) >= 3, theme);
});

test('D3: setup’s Live badge and Connected use --on-ok on green, and the badge is 11px', () => {
  const css = read('onboarding/onboarding.css');
  const badge = rule(css, '.setup-preview em');
  const done = rule(css, '.setup .btn.pri.done .setup-icon, .setup .btn.pri.done');
  assert.equal(badge.color, 'var(--on-ok)');
  assert.equal(badge['font-size'], 'var(--t-caption)');
  assert.equal(done.color, 'var(--on-ok)');
  for (const [theme, measured] of [['light', 5.3], ['dark', 8.51]]) {
    const t = tokens(theme);
    assert.ok(near(t('--on-ok'), t(badge.background), measured, theme) >= 4.5, theme);
  }
});

test('D4: one Record gradient, the bar’s, with white text over 4.5:1 down its length', () => {
  const gradient = 'linear-gradient(180deg, var(--rec-top), var(--rec-bottom))';
  const highlight = 'inset 0 1px 0 rgba(255, 255, 255, 0.22)';
  const tray = rule(read('shared/base.css'), '.btn.capture-start');
  const bar = rule(read('bar/bar.css'), '.rb-go');
  for (const drawn of [tray, bar]) {
    assert.equal(drawn.background, gradient);
    assert.equal(drawn['box-shadow'], highlight, 'the highlight only, no glow');
  }
  assert.equal(rule(read('shared/base.css'), ".btn.capture-start:hover:where(:not(:disabled, [aria-disabled='true']))")['box-shadow'], undefined);
  const t = tokens('light');
  near(WHITE, t('--rec-top'), 4.51, 'top');
  near(WHITE, t('--rec-bottom'), 5.52, 'foot');
  assert.ok(contrast(WHITE, t('--rec-top')) >= 4.5);
  // Ready, the tray's Start stays the flat deep orange of every primary action.
  assert.equal(rule(read('shared/base.css'), '.btn.pri.capture-start').background, 'var(--action)');
  near(WHITE, t('--action'), 5.41, 'tray ready');
});

test('disabled Record in the bar paints the mark and dot without a square behind the mark', () => {
  const css = read('bar/bar.css');
  const background = declarations(css).findLast(([where, prop]) =>
    prop === 'background' && where.split(', ').includes('.rb-go:disabled .rb-mark svg'),
  );
  assert.equal(background?.[2], 'none');
});

test('disabled Record in the tray dims like other disabled buttons', () => {
  const css = read('shared/base.css');
  assert.equal(rule(css, '.btn.capture-start[disabled]').opacity, rule(css, '.btn[disabled]').opacity);
});

test('D5: with captions at the top, Make’s video tools sit at the bottom left', () => {
  const moved = rule(read('workspace/recording.css'), '.player:has(.cap-preview.top) .focus-tools');
  assert.deepEqual(moved, { top: 'auto', bottom: '34px' });
});

test('D6: no text under 11px but the drawn exceptions, and the Beta chip in ink', () => {
  // Drawn inside an icon or a miniature (aria-hidden), outside the type scale on purpose.
  const exempt = ['panel/panel.css | .display-number', 'workspace/recording.css | .cap-frame'];
  const sheets = fs
    .readdirSync(UI, { recursive: true })
    .filter((f) => f.endsWith('.css'))
    .map((f) => f.split(path.sep).join('/'));
  for (const name of sheets)
    for (const [where, prop, value] of declarations(read(name))) {
      if (prop !== 'font-size' && prop !== 'font') continue;
      const px = /(?:^|\s)(\d+(?:\.\d+)?)px/.exec(value);
      if (!px || Number(px[1]) >= 11 || exempt.some((e) => `${name} | ${where}`.startsWith(e))) continue;
      assert.fail(`${name} ${where} draws text at ${px[1]}px`);
    }
  const css = read('workspace/recording.css');
  const beta = rule(css, '.mode-tabs .beta');
  assert.equal(beta.color, 'var(--ink)');
  for (const [theme, measured] of [['light', 13.24], ['dark', 11.73]]) {
    const t = tokens(theme);
    const chip = over(t(beta.background), t('--fill'));
    assert.ok(near(t(beta.color), chip, measured, theme) >= 4.5, theme);
  }
});

test('D7: fields and selects share one shape', () => {
  const css = read('shared/base.css');
  const shape = {
    border: '1px solid var(--line2)',
    'border-radius': 'var(--r-8)',
    height: 'var(--control-height)',
    padding: '0 10px',
  };
  for (const selector of ['.field', 'select']) {
    const drawn = rule(css, selector);
    for (const [prop, value] of Object.entries(shape)) assert.equal(drawn[prop], value, `${selector} ${prop}`);
  }
  const tray = rule(read('panel/panel.css'), '.panel .btn, .panel .field');
  assert.equal(tray['border-radius'], 'var(--r-8)');
  assert.equal(tray.padding, '0 10px');
});

test('D8: one switch in Settings, Make and setup, its off track over 3:1, on in green', () => {
  const css = read('shared/base.css');
  const track = rule(css, '.tgl, .switch, .setup-switch');
  assert.equal(track.width, '36px');
  assert.equal(track.height, '22px');
  assert.equal(rule(css, ".tgl[aria-checked='true'], .opt-row[aria-checked='true'] .switch, .setup-switch:checked").background, 'var(--ok)');
  assert.equal(
    rule(css, ".tgl[aria-checked='true']::after, .opt-row[aria-checked='true'] .switch::after, .setup-switch:checked::after").transform,
    'translateX(14px)',
  );
  for (const [theme, off, on] of [['light', 3.52, 5.3], ['dark', 4.81, 8.08]]) {
    const t = tokens(theme);
    assert.ok(near(t(track.background), t('--paper'), off, `${theme} off`) >= 3, theme);
    assert.ok(near(t('--ok'), t('--paper'), on, `${theme} on`) >= 3, theme);
  }
  // Nowhere else draws a switch of its own.
  for (const name of ['settings/settings.css', 'workspace/recording.css', 'onboarding/onboarding.css'])
    for (const [where, prop] of declarations(read(name)))
      if (/(^|[\s,])\.(tgl|switch|setup-switch)\b/.test(where))
        assert.ok(where === '.opt-row:disabled .switch' && prop === 'opacity', `${name} ${where} ${prop}`);
});

test('D9: the window’s segmented controls share one shape; the bar’s pill keeps its own', () => {
  const base = read('shared/base.css');
  const make = read('workspace/recording.css');
  const motion = read('shared/motion.css');
  const outer = { '.seg': base, '.seg-full': make, '.mode-tabs': make };
  for (const [box, css] of Object.entries(outer)) {
    const drawn = rule(css, box);
    assert.equal(drawn['border-radius'], 'var(--r-9)', box);
    assert.equal(drawn.padding, '3px', box);
    assert.equal(drawn.background, 'var(--fill)', box);
    assert.equal(rule(css, `${box} button`)['border-radius'], 'var(--r-7)', box);
    const on = rule(css, `${box} button.on`);
    assert.equal(on.background, 'var(--paper)', box);
    assert.equal(on['box-shadow'], 'var(--shadow-hair)', box);
  }
  const glide = rule(motion, '.seg > .glide, .mode-tabs > .glide');
  assert.equal(glide['border-radius'], 'var(--r-7)');
  assert.equal(glide['box-shadow'], 'var(--shadow-hair)');
  const pill = rule(read('bar/bar.css'), '.seg.rbp-seg > .glide');
  assert.equal(pill['border-radius'], 'var(--r-pill)');
  assert.equal(pill['box-shadow'], '0 1px 2px rgba(20, 20, 30, 0.14)', 'the bar’s thumb as before');
  // The labels are unchanged: --mid on --fill.
  near(tokens('light')('--mid'), tokens('light')('--fill'), 5.84, 'light');
  near(tokens('dark')('--mid'), tokens('dark')('--fill'), 6.26, 'dark');
});

test('D10: the quiet focus on fields holds 3:1 against the surface', () => {
  const focus = 'color-mix(in srgb, var(--ink) 40%, var(--line2))';
  assert.equal(rule(read('workspace/workspace.css'), '.app .field:focus')['border-color'], focus);
  assert.equal(rule(read('panel/panel.css'), '.panel .field:focus')['border-color'], focus);
  assert.equal(rule(read('workspace/search.css'), '.search-box:focus-within')['border-color'], focus);
  for (const [theme, measured] of [['light', 3.52], ['dark', 4.81]]) {
    const t = tokens(theme);
    assert.ok(near(t(focus), t('--paper'), measured, theme) >= 3, theme);
  }
});

test('D11: the Agent box shows focus with the fields’ focus border', () => {
  const edge = rule(read('workspace/recording.css'), '.composer-box:focus-within')['box-shadow'];
  assert.equal(edge, '0 0 0 1px color-mix(in srgb, var(--ink) 40%, var(--line2)), var(--shadow-pop)');
  for (const [theme, measured] of [['light', 3.52], ['dark', 4.81]]) {
    const t = tokens(theme);
    const ring = t(/^0 0 0 1px (color-mix\(.*?\)\)),/.exec(edge)[1]);
    assert.ok(near(ring, t('--paper'), measured, theme) >= 3, theme);
  }
});

test('D12: recording and error text on their own tints hold AA in light and dark', () => {
  for (const [theme, rec, bad] of [['light', 5.09, 4.92], ['dark', 6.14, 5.75]]) {
    const t = tokens(theme);
    assert.ok(near(t('--rect'), t('--recbg'), rec, `${theme} --rect`) >= 4.5, theme);
    assert.ok(near(t('--bad'), t('--badbg'), bad, `${theme} --bad`) >= 4.5, theme);
  }
});

test('D13: tertiary text reads dimmer than secondary, and holds AA, in both themes', () => {
  for (const [theme, soft] of [['light', 5.49], ['dark', 5.31]]) {
    const t = tokens(theme);
    const mid = contrast(t('--mid'), t('--paper'));
    assert.ok(near(t('--soft'), t('--paper'), soft, theme) < mid - 1, `${theme}: --soft below --mid`);
    assert.ok(contrast(t('--soft'), t('--fill')) >= 4.5, `${theme} --soft on --fill`);
  }
});

test('D15: setup’s Connecting… button keeps the full orange', () => {
  const busy = rule(read('onboarding/onboarding.css'), '.setup .btn.pri.busy');
  assert.equal(busy.background, 'var(--setup-action)');
  assert.equal(rule(read('onboarding/onboarding.css'), '.setup')['--setup-action'], 'var(--action)');
  for (const theme of ['light', 'dark']) near(WHITE, tokens(theme)('--action'), 5.41, theme);
});

test('A2: one primary button, the deep orange with white, written once', () => {
  const base = read('shared/base.css');
  assert.deepEqual(rule(base, '.btn.pri'), {
    background: 'var(--action)',
    'border-color': 'transparent',
    color: 'var(--on-accent)',
  });
  assert.equal(rule(base, ".btn.pri:hover:where(:not(:disabled, [aria-disabled='true']))").background, 'var(--action-hover)');
  assert.equal(rule(base, ".btn.pri:hover:where(:not(:disabled, [aria-disabled='true']))").opacity, '1');
  for (const [name, scope] of [
    ['panel/panel.css', '.panel'],
    ['workspace/workspace.css', '.app'],
    ['card/card.css', '.cc'],
  ])
    assert.deepEqual(rule(read(name), `${scope} .btn.pri`), {}, `${name} no longer overrides it`);
  near(WHITE, tokens('light')('--action'), 5.41, 'Save');
  near(WHITE, tokens('light')('--action-hover'), 6.43, 'hover');
});

test('Windows High Contrast: a muted or off source is struck through, what is on and the tool in hand are lit, and focus shows', () => {
  const css = read('shared/platform.css');
  const HC = '@media (forced-colors: active)';
  const slash = rule(css, '.source-slash', HC);
  assert.equal(slash['forced-color-adjust'], 'none');
  assert.equal(slash.background, 'ButtonText');
  const lit = rule(css, '.capture-option.on, .source .capture-option.on, .rb-well .rb.on, .focus-tools button.on', HC);
  assert.equal(lit['forced-color-adjust'], 'none');
  assert.equal(lit.background, 'Highlight');
  assert.equal(lit.color, 'HighlightText');
  assert.equal(rule(css, '.rb-well .rb.on > .ic', HC).color, 'HighlightText');
  // Focus drawn as a shadow or a border elsewhere is an outline here.
  assert.equal(rule(css, '.composer-box:focus-within, .search-box:focus-within, .make-divider:focus-visible', HC).outline, '2px solid Highlight');
  // The 1px border takes a pixel of the track: the knob sits 1px in, clear of the edge.
  const knob = rule(css, '.tgl::after, .switch::after, .setup-switch::after', HC);
  assert.equal(knob.top, '1px');
  assert.equal(knob.left, '1px');
  // The switches are drawn on from aria-checked, which is what a screen reader hears.
  assert.equal(rule(css, ".tgl[aria-checked='true'], .opt-row[aria-checked='true'] .switch, .setup-switch:checked", HC).background, 'Highlight');
  assert.ok(!declarations(read('shared/base.css')).some(([where]) => /\.tgl\.on\b|\.btn\.pri kbd/.test(where)), 'no .tgl.on, no dead .btn.pri kbd');
});

test('the processing bar’s fill holds 3:1 against its track in light and dark', () => {
  const css = read('shared/base.css');
  const track = rule(css, '.progress').background;
  const fill = rule(css, '.progress > i').background;
  assert.equal(fill, 'var(--ev)');
  for (const [theme, measured] of [['light', 3.67], ['dark', 5.09]]) {
    const t = tokens(theme);
    assert.ok(near(t(fill), t(track), measured, theme) >= 3, theme);
  }
});

test('in dark, an on switch’s white knob has a dark ring that holds 3:1 against the green track', () => {
  const css = read('shared/base.css');
  const ring = rule(
    css,
    ".tgl[aria-checked='true']::after, .opt-row[aria-checked='true'] .switch::after, .setup-switch:checked::after",
    '@media (prefers-color-scheme: dark)',
  )['box-shadow'];
  assert.match(ring, /^0 0 0 1\.5px var\(--on-ok\)/);
  const t = tokens('dark');
  near(WHITE, t('--ok'), 2.22, 'the knob alone');
  assert.ok(near(t('--on-ok'), t('--ok'), 8.51, 'the ring') >= 3);
  assert.ok(contrast(t('--on-ok'), WHITE) >= 3, 'and it sets off the knob too');
  // Light keeps its knob as it was: 5.30:1 on --ok.
  assert.ok(near(WHITE, tokens('light')('--ok'), 5.3, 'light') >= 3);
});

// The stylesheets in the order app.html loads them, and the declaration that wins for an element
// under forced colours in light: every rule outside other at-rules or inside forced-colors, by
// specificity and then order. Enough selector for these: tags, classes, and descendant or child.
const SHEETS = [...read('app.html').matchAll(/href="([^"]+\.css)"/g)].map((m) => m[1]);
function compound(part) {
  if (/[:[#*+~]/.test(part)) return null; // pseudo-classes, attributes and others: not matched here
  return { tag: /^[a-z]+/i.exec(part)?.[0] || '', classes: [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1]) };
}
const fits = (c, el) => (!c.tag || c.tag === el.tag) && c.classes.every((k) => el.classes.includes(k));
function selects(selector, path) {
  const tokens = selector.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
  const parts = [];
  for (let i = 0; i < tokens.length; i++)
    if (tokens[i] === '>') parts[parts.length - 1].child = true;
    else {
      const c = compound(tokens[i]);
      if (!c) return null;
      parts.push(c);
    }
  // Right to left: the last part is the element itself.
  let at = path.length - 1;
  if (!fits(parts.at(-1), path[at])) return null;
  for (let p = parts.length - 2; p >= 0; p--) {
    const child = parts[p].child;
    let found = -1;
    for (let a = at - 1; a >= 0; a--) {
      if (fits(parts[p], path[a])) {
        found = a;
        break;
      }
      if (child) break;
    }
    if (found < 0) return null;
    at = found;
  }
  return parts.reduce((n, c) => n + c.classes.length * 10 + (c.tag ? 1 : 0), 0);
}
function winning(path, prop) {
  let best = null;
  let order = 0;
  for (const sheet of SHEETS)
    for (const [where, name, value] of declarations(read(sheet))) {
      order++;
      if (name !== prop) continue;
      const levels = where.split(' » ');
      const at = levels.slice(0, -1);
      if (at.some((a) => a !== '@media (forced-colors: active)')) continue;
      for (const one of levels.at(-1).split(',')) {
        const spec = selects(one, path);
        if (spec === null) continue;
        if (!best || spec > best.spec || (spec === best.spec && order > best.order)) best = { spec, order, value, sheet, one };
      }
    }
  return best;
}

test('Windows High Contrast: what wins the cascade for every lit source, the panel’s own included', () => {
  const el = (tag, ...classes) => ({ tag, classes });
  const lit = {
    'panel microphone, on': [el('span', 'source', 'on'), el('button', 'capture-option', 'on')],
    'panel display': [el('span', 'source', 'on'), el('span', 'capture-option', 'on')],
    'panel sound, on': [el('div', 'capture-options'), el('button', 'capture-option', 'on')],
    'bar microphone, on': [el('span', 'rb-well'), el('button', 'rb', 'on', 'mic')],
    'Make tool in hand': [el('div', 'focus-tools'), el('button', 'on')],
  };
  for (const [name, path] of Object.entries(lit)) {
    assert.equal(winning(path, 'background')?.value, 'Highlight', `${name}: ${JSON.stringify(winning(path, 'background'))}`);
    assert.equal(winning(path, 'color')?.value, 'HighlightText', name);
  }
  const number = [el('span', 'source', 'on'), el('span', 'capture-option', 'on'), el('span', 'display-number')];
  assert.equal(winning(number, 'background').value, 'Canvas');
  assert.equal(winning(number, 'color').value, 'CanvasText');
});

test('D11: forced colors suppress glides and highlight selected controls including the sidebar', () => {
  const css = read('shared/platform.css');
  const HC = '@media (forced-colors: active)';
  assert.equal(rule(css, '.glide', HC).display, 'none');
  const el = (tag, ...classes) => ({ tag, classes });
  for (const [name, path] of [
    ['sidebar', [el('nav', 'sidebar'), el('button', 'place', 'on')]],
    ['sidebar with glide', [el('nav', 'sidebar', 'has-glide'), el('button', 'place', 'on')]],
    ['seg with glide', [el('span', 'seg', 'has-glide'), el('button', 'on')]],
    ['seg-full', [el('span', 'seg-full'), el('button', 'on')]],
    ['mode-tabs with glide', [el('div', 'mode-tabs', 'has-glide'), el('button', 'on')]],
    ['tabs with glide', [el('div', 'tabs', 'has-glide'), el('button', 'tab', 'on')]],
    ['rbp-windows with glide', [el('div', 'rbp-windows', 'has-glide'), el('button', 'rbp-window', 'on')]],
  ]) {
    assert.equal(winning(path, 'background')?.value, 'Highlight', name);
    assert.equal(winning(path, 'color')?.value, 'HighlightText', name);
  }
});

test('Watch clears the selected tab underline when forced colors start without a glide', () => {
  const tab = [{ tag: 'div', classes: ['tabs'] }, { tag: 'button', classes: ['tab', 'on'] }];
  assert.equal(winning(tab, 'border-bottom-color')?.value, 'transparent');
});

test('Make swatches paint the button alone outside forced colors', () => {
  const css = read('workspace/recording.css');
  assert.equal(rule(css, '.swatch-chip').display, 'none');
  assert.equal(rule(css, '.swatch').background, 'var(--swatch)');
  assert.match(rule(css, '.swatch')['box-shadow'], /^inset /);
  const selected = rule(css, '.swatch.on')['box-shadow'];
  assert.doesNotMatch(selected, /inset/);
  assert.match(selected, /var\(--paper\).*var\(--action\)/s);
});

test('D12 HC: swatches preserve sample chip and distinguish selection from focus in forced colors', () => {
  const css = read('shared/platform.css');
  const HC = '@media (forced-colors: active)';
  const chip = rule(css, '.swatch-chip', HC);
  assert.equal(chip.display, 'block');
  assert.equal(chip['forced-color-adjust'], 'none');
  assert.equal(chip.background, 'var(--swatch)');
  const on = rule(css, '.swatch.on', HC);
  assert.equal(on['border-color'], 'Highlight');
  assert.equal(on.background, 'Highlight');
  const focus = rule(css, '.swatch:focus-visible', HC);
  assert.match(focus.outline, /CanvasText/);
  assert.notEqual(on['border-color'], 'CanvasText');
});

test('D14: the Agent spinner stops under reduced motion', () => {
  const decls = declarations(read('workspace/recording.css'));
  let baseIdx = -1;
  let reducedIdx = -1;
  decls.forEach(([where, prop, value], i) => {
    if (prop !== 'animation') return;
    if (where === '.spin' && value !== 'none') baseIdx = i;
    if (where.startsWith('@media (prefers-reduced-motion: reduce)') && where.includes('.spin') && value === 'none')
      reducedIdx = i;
  });
  assert.ok(baseIdx >= 0, '.spin animation declared');
  assert.ok(reducedIdx > baseIdx, 'reduced-motion animation: none must come after .spin');
});

test('D13: player bar scrim reaches full strength before controls and holds contrast on white', () => {
  const css = read('workspace/recording.css');
  const bar = rule(css, '.player-bar');
  const hover = rule(css, '.player-bar button:hover');
  const padTop = parseFloat(resolve(bar.padding.split(/\s+/)[0], themes(read('shared/tokens.css')).light));
  const m = /^linear-gradient\(\s*transparent\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)px\s*\)$/.exec(bar.background);
  assert.ok(m, `expected gradient stop in px, got ${bar.background}`);
  assert.ok(parseFloat(m[2]) <= padTop, `scrim full at ${m[2]}px must be <= padding-top ${padTop}px`);
  for (const theme of ['light', 'dark']) {
    const t = tokens(theme);
    const ink = t(bar.color);
    const base = over(t(m[1]), WHITE);
    const hov = over(t(hover.background), base);
    assert.ok(contrast(ink, base) >= 4.5, `${theme} bar text on white frame >= 4.5:1`);
    assert.ok(contrast(ink, hov) >= 4.5, `${theme} bar hover on white frame >= 4.5:1`);
    assert.ok(contrast(ink, hov) >= 3, `${theme} bar hover icons on white frame >= 3:1`);
  }
});

test('disabled buttons keep a full-strength focus outline and ignore hover and press', () => {
  const css = read('shared/base.css');
  for (const [selector, property] of declarations(css)) {
    if (/\.btn.*:(hover|active)/.test(selector))
      assert.ok(selector.includes(":not(:disabled, [aria-disabled='true'])"), selector);
    if (selector.includes('aria-disabled') && !selector.includes(':not('))
      assert.notEqual(property, 'opacity', selector);
  }
  const plain = rule(css, ".btn[aria-disabled='true']");
  const primary = rule(css, ".btn.pri[aria-disabled='true']");
  assert.equal(plain.background, 'color-mix(in srgb, var(--paper) 40%, transparent)');
  assert.equal(primary.background, 'color-mix(in srgb, var(--action) 40%, transparent)');
  assert.equal(plain.color, 'color-mix(in srgb, currentColor 40%, transparent)');
  assert.equal(primary.color, 'color-mix(in srgb, var(--on-accent) 40%, var(--paper))');
});

test('only the disabled Ask AI chevron fades its soft ink to 40%', () => {
  const css = read('workspace/recording.css');
  const chevrons = rule(css, '.ask-ai > summary .ic:last-child, .ask-ai-off .ic:last-child');
  assert.equal(chevrons.color, 'var(--soft)');
  assert.equal(chevrons.opacity, undefined);
  assert.equal(rule(css, '.ask-ai-off .ic:last-child').opacity, '0.4');
  assert.equal(rule(css, '.ask-ai-off').opacity, undefined);
});

test('disabled paint wins over equally specific Record styles', () => {
  const css = read('shared/base.css');
  for (const button of ['.btn', '.btn.pri']) {
    const start = css.indexOf(button + '.capture-start {');
    assert.ok(start >= 0 && css.indexOf(button + "[aria-disabled='true'] {") > start, button);
  }
});

test('Zoom and Hide keep the drawing focus ring inside the player', () => {
  const ring = rule(read('workspace/recording.css'), '.draw-area:focus-visible');
  assert.equal(ring['outline-offset'], '-4px');
  assert.match(ring['box-shadow'], /^inset /);
});

test('a full-size crop keeps both edges of its focus ring inside the frame', () => {
  const css = read('workspace/recording.css');
  assert.equal(rule(css, '.crop-box:focus-visible')['outline-offset'], '-4px');
  assert.equal(rule(css, '.crop-box:focus-visible::before').inset, '2px');
});

test('Crop minimum tag and step icons retain their colours and target sizes', () => {
  const css = read('workspace/recording.css');
  const tag = rule(css, '.crop-min-tag');
  assert.equal(tag.background, 'var(--zoom-mark)');
  assert.equal(tag.color, 'var(--zoom-mark-ink)');
  assert.equal(tag['font-size'], 'var(--t-caption)');
  assert.equal(tag['font-weight'], 'var(--w-strong)');
  for (const theme of ['light', 'dark']) {
    const t = tokens(theme);
    assert.ok(contrast(t('--zoom-mark'), t('--zoom-mark-ink')) >= 4.5);
  }
  const button = rule(css, '.crop-step-btn');
  const icon = rule(css, '.crop-step-btn .ic');
  assert.deepEqual([button.width, button.height], ['28px', '30px']);
  assert.deepEqual([icon.width, icon.height], ['13px', '13px']);
});
