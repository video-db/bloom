// The design tokens: the fixed ones are the same in light and dark, each stands for exactly
// the literal it replaced, and a refactor onto tokens draws the same thing in both themes.
//
// To check a refactor against an earlier commit, run this file with RECORD_MD_TOKENS_BASE set
// to that commit: every stylesheet then and now, with every token put back as its value in
// each theme, must come to the same declarations, byte for byte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { declarations, themes, resolve } = require('./helpers/css');

const ROOT = path.join(__dirname, '..', '..');
const UI = path.join(ROOT, 'src', 'ui');

// Each new token and the literal it stands for, in both themes.
const FIXED = {
  '--action': 'color-mix(in srgb, var(--brand) 78%, #000)',
  '--action-hover': 'color-mix(in srgb, var(--brand) 70%, #000)',
  '--on-accent': '#fff',
  '--always-dark': '#17171c',
  '--video-scrim': 'rgba(0, 0, 0, 0.62)',
  '--rec-top': '#d84006',
  '--rec-bottom': '#c23500',
  '--rec-light': '#ff2d1a',
  '--lane-subtitle': '#5b7fe0',
  '--lane-zoom': '#f0a030',
  '--lane-hide': '#8a7ce0',
  '--zoom-mark': '#ffb35c',
  '--zoom-mark-ink': '#1a1a1a',
  '--on-glass': '#e6e6ea',
  '--glass-hover': 'rgba(255, 255, 255, 0.12)',
  '--glass-dark': 'rgba(23, 23, 28, 0.82)',
  '--glass-title': 'rgba(23, 23, 28, 0.85)',
  '--glass-third': 'rgba(23, 23, 28, 0.88)',
  '--mini-bg': '#d9d9e0',
  '--mark-yellow': '#ffd400',
  '--mark-orange': '#ff6a2b',
  '--mark-green': '#38c172',
  '--mark-blue': '#4d8dff',
  '--mark-pink': '#ff5fa2',
  '--mark-white': '#ffffff',
  '--backdrop-graphite': '#2b2f3a',
  '--backdrop-cream': '#f2efe9',
  '--backdrop-navy': '#1e3a5f',
  '--backdrop-plum': '#5b3b8c',
  '--backdrop-ember': '#c43400',
  '--backdrop-white': '#ffffff',
  '--video-bg': '#101014',
  '--dialog-dim': '#1114',
  '--t-control': '16px',
  '--t-lead': '17px',
  '--sp-11': '11px',
  '--sp-14': '14px',
  '--sp-16': '16px',
  '--sp-22': '22px',
  '--sp-26': '26px',
  '--sp-40': '40px',
  '--r-4': '4px',
  '--r-5': '5px',
  '--r-6': '6px',
  '--r-7': '7px',
  '--r-8': '8px',
  '--r-9': '9px',
  '--r-10': '10px',
  '--r-12': '12px',
  '--r-14': '14px',
  '--r-pill': '999px',
  '--shadow-hair': '0 1px 2px rgba(20, 20, 30, 0.06)',
  '--shadow-card': '0 1px 2px rgba(20, 20, 30, 0.1)',
  '--shadow-pop': '0 2px 8px rgba(20, 20, 30, 0.06)',
  '--shadow-knob': '0 1px 2px rgba(0, 0, 0, 0.2)',
  '--ease-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
  '--ease-spring': 'cubic-bezier(0.3, 1.32, 0.5, 1)',
  '--ease-rise': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  '--dur-fast': '0.15s',
};
const REMOVED = ['--on-line', '--s0', '--s1', '--s2', '--s3', '--vdb-slash', '--rec-bottom-tray', '--rec-bottom-bar'];

function cssFiles(dir = UI) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return cssFiles(full);
      return entry.name.endsWith('.css') ? [full] : [];
    })
    .sort();
}
const read = (file) => fs.readFileSync(file, 'utf8');

// Every stylesheet's declarations with every token resolved for one theme. Custom properties
// are resolved into the declarations that use them, so their own definitions drop out.
function drawn(sheets, theme) {
  const vars = { ...themes(sheets['shared/tokens.css'])[theme] };
  // Local aliases (--deep, --setup-action, --rb-ease, …) defined once outside tokens.css.
  const local = {};
  for (const [name, css] of Object.entries(sheets))
    if (name !== 'shared/tokens.css')
      for (const [, prop, value] of declarations(css))
        if (prop.startsWith('--')) (local[prop] ||= []).push(value);
  for (const [prop, values] of Object.entries(local))
    if (values.length === 1 && !(prop in vars)) vars[prop] = values[0];
  for (const prop of Object.keys(vars)) vars[prop] = resolve(vars[prop], vars);
  return Object.entries(sheets).flatMap(([name, css]) =>
    declarations(css)
      .filter(([, prop]) => !(prop.startsWith('--') && prop in vars))
      .map(([where, prop, value]) => `${name} | ${where} | ${prop}: ${resolve(value, vars)}`),
  );
}

test('each fixed token is the literal it replaced, the same in light and dark', () => {
  const { light, darkOnly } = themes(read(path.join(UI, 'shared', 'tokens.css')));
  for (const [name, literal] of Object.entries(FIXED)) {
    assert.equal(light[name], literal, name);
    assert.ok(!(name in darkOnly), `${name} must not be set again for dark`);
  }
  // --action mixes --brand, which is the same orange in both themes.
  const { dark } = themes(read(path.join(UI, 'shared', 'tokens.css')));
  assert.equal(resolve(light['--action'], light), resolve(dark['--action'], dark));
});

test('the unused tokens are gone, and nothing under src uses them', () => {
  const { light, dark } = themes(read(path.join(UI, 'shared', 'tokens.css')));
  const src = path.join(ROOT, 'src');
  const files = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return files(full);
      return /\.(css|js|html)$/.test(entry.name) && full !== __filename ? [full] : [];
    });
  for (const name of REMOVED) {
    assert.ok(!(name in light) && !(name in dark), name);
    const used = new RegExp(`${name}(?![\\w-])`);
    for (const file of files(src)) assert.doesNotMatch(read(file), used, `${name} in ${file}`);
  }
});

test('no stylesheet writes out a literal a fixed token stands for', () => {
  const unique = Object.entries(FIXED).filter(
    ([name]) => !/^--(r-|sp-|t-|on-accent|dur-fast)/.test(name), // short values used in other senses
  );
  for (const file of cssFiles()) {
    if (file.endsWith('tokens.css')) continue;
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [name, literal] of unique)
      assert.ok(!css.includes(literal), `${path.relative(UI, file)} has ${literal}; use var(${name})`);
    // Type scale literals 16px and 17px are only used as tokens outside clamp() previews.
    for (const [where, prop, value] of declarations(css)) {
      if (prop !== 'font-size' && prop !== 'font') continue;
      if (/clamp\(/.test(value)) continue;
      for (const [name, px] of [['--t-control', '16px'], ['--t-lead', '17px']])
        assert.ok(!new RegExp(`\\b${px}\\b`).test(value), `${path.relative(UI, file)} ${where} has ${px}; use var(${name})`);
    }
  }
  // Settings row and page spacing come from spacing tokens.
  const settings = read(path.join(UI, 'settings', 'settings.css'));
  for (const [where, prop, value] of declarations(settings)) {
    if (where === '.set' && prop === 'padding')
      assert.equal(value, 'var(--sp-22) var(--sp-26) var(--sp-40)');
    if (where === '.srow' && prop === 'gap') assert.equal(value, 'var(--sp-16)');
    if (where === '.srow' && prop === 'padding') assert.equal(value, 'var(--sp-11) var(--sp-14)');
  }
});

test('JS-generated preview styles use fixed tokens while keeping exported colours unchanged', async () => {
  const { HIGHLIGHTS, BACKDROPS, captionChoices, lookChoices, playerLook, captionPreview, freshCaption, freshLook } =
    await import('../ui/workspace/make-look.js');
  const { light } = themes(read(path.join(UI, 'shared', 'tokens.css')));
  for (const [id, hex] of Object.entries(HIGHLIGHTS)) assert.equal(light[`--mark-${id}`], hex);
  for (const [id, [, hex]] of Object.entries(BACKDROPS)) assert.equal(light[`--backdrop-${id}`], hex);

  const unique = Object.entries(FIXED).filter(
    ([name]) => !/^--(r-|sp-|t-|on-accent|dur-fast)/.test(name),
  );
  const checkStyle = (text, label) => {
    for (const [, style] of text.matchAll(/\bstyle="([^"]*)"/g))
      for (const [name, literal] of unique)
        assert.ok(!style.includes(literal), `${label} style="${style}" has ${literal}; use var(${name})`);
  };
  for (const colour of Object.keys(HIGHLIGHTS)) {
    const page = { caption: { ...freshCaption(), style: 'highlight', colour }, look: freshLook(), cropping: null };
    checkStyle(captionChoices(page), `captionChoices(${colour})`);
    checkStyle(captionPreview({ transcript: 'One two three' }, page, true), `captionPreview(${colour})`);
  }
  for (const background of Object.keys(BACKDROPS)) {
    const page = { caption: freshCaption(), look: { ...freshLook(), frame: true, background }, cropping: null };
    checkStyle(lookChoices(page), `lookChoices(${background})`);
    const { player } = playerLook(page);
    for (const [name, literal] of unique)
      assert.ok(!player.includes(literal), `playerLook(${background}) has ${literal}; use var(${name})`);
  }
});

test('the resolver puts tokens back exactly, in each theme', () => {
  const sheets = {
    'shared/tokens.css':
      ':root { --a: #fff; --m: color-mix(in srgb, var(--b) 78%, #000); --b: red; } @media (prefers-color-scheme: dark) { :root { --b: blue; } }',
    'x.css': '.y { color: var(--a); background: var(--m); } .z { --al: var(--m); border-color: var(--al); }',
  };
  assert.deepEqual(drawn(sheets, 'light'), [
    'x.css | .y | color: #fff',
    'x.css | .y | background: color-mix(in srgb, red 78%, #000)',
    'x.css | .z | border-color: color-mix(in srgb, red 78%, #000)',
  ]);
  assert.match(drawn(sheets, 'dark')[1], /blue 78%/);
});

// Only with RECORD_MD_TOKENS_BASE: the stylesheets at that commit and now draw the same.
test(
  'the stylesheets draw the same as at the base commit, in light and dark',
  { skip: !process.env.RECORD_MD_TOKENS_BASE && 'set RECORD_MD_TOKENS_BASE to a commit' },
  () => {
    const base = process.env.RECORD_MD_TOKENS_BASE;
    const names = cssFiles().map((file) => path.relative(UI, file).split(path.sep).join('/'));
    const then = {};
    const now = {};
    for (const name of names) {
      now[name] = read(path.join(UI, name));
      then[name] = execFileSync('git', ['show', `${base}:src/ui/${name}`], {
        cwd: ROOT,
        encoding: 'utf8',
      });
    }
    for (const theme of ['light', 'dark']) assert.deepEqual(drawn(now, theme), drawn(then, theme), theme);
  },
);
