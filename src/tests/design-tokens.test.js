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
  '--rec-bottom-tray': '#c93700',
  '--rec-bottom-bar': '#c23500',
  '--rec-light': '#ff2d1a',
  '--vdb-slash': '#ff5a1f',
  '--lane-subtitle': '#5b7fe0',
  '--lane-zoom': '#f0a030',
  '--lane-hide': '#8a7ce0',
  '--zoom-mark': '#ffb35c',
  '--zoom-mark-ink': '#1a1a1a',
  '--r-4': '4px',
  '--r-6': '6px',
  '--r-7': '7px',
  '--r-8': '8px',
  '--r-9': '9px',
  '--r-10': '10px',
  '--r-12': '12px',
  '--r-pill': '999px',
  '--shadow-hair': '0 1px 2px rgba(20, 20, 30, 0.06)',
  '--shadow-card': '0 1px 2px rgba(20, 20, 30, 0.1)',
  '--shadow-pop': '0 2px 8px rgba(20, 20, 30, 0.06)',
  '--ease-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
  '--ease-spring': 'cubic-bezier(0.3, 1.32, 0.5, 1)',
  '--ease-rise': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  '--dur-fast': '0.15s',
};
const REMOVED = ['--on-line', '--s0', '--s1', '--s2', '--s3'];

// A stylesheet as its declarations in order: [where (at-rules and selector), property, value].
function declarations(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const stack = [];
  let buf = '';
  let depth = 0; // inside ( )
  let quote = '';
  const flush = () => {
    const decl = buf.trim();
    buf = '';
    const colon = decl.indexOf(':');
    if (!decl || colon < 0) return;
    out.push([
      stack.join(' » '),
      decl.slice(0, colon).trim(),
      decl.slice(colon + 1).trim().replace(/\s+/g, ' '),
    ]);
  };
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = '';
      buf += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      buf += c;
    } else if (c === '(') {
      depth++;
      buf += c;
    } else if (c === ')') {
      depth--;
      buf += c;
    } else if (depth === 0 && c === '{') {
      stack.push(buf.trim().replace(/\s+/g, ' '));
      buf = '';
    } else if (depth === 0 && c === '}') {
      flush();
      stack.pop();
    } else if (depth === 0 && c === ';') flush();
    else buf += c;
  }
  return out;
}

const DARK = '@media (prefers-color-scheme: dark) » :root';
// tokens.css as two maps of custom property to value: light, and dark over light.
function themes(css) {
  const light = {};
  const dark = {};
  for (const [where, prop, value] of declarations(css)) {
    if (!prop.startsWith('--')) continue;
    if (where === ':root') light[prop] = value;
    else if (where === DARK) dark[prop] = value;
  }
  return { light, dark: { ...light, ...dark }, darkOnly: dark };
}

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

// Every var(--name) put back as its value, until none is left that a map knows.
function resolve(value, vars) {
  let out = value;
  for (let i = 0; i < 10; i++) {
    const next = out.replace(/var\((--[\w-]+)\)/g, (whole, name) =>
      name in vars ? vars[name] : whole,
    );
    if (next === out) return out;
    out = next;
  }
  throw new Error(`tokens refer to each other in a loop: ${value}`);
}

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
    ([name]) => !/^--(r-|on-accent|dur-fast)/.test(name), // short values used in other senses
  );
  for (const file of cssFiles()) {
    if (file.endsWith('tokens.css')) continue;
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [name, literal] of unique)
      assert.ok(!css.includes(literal), `${path.relative(UI, file)} has ${literal}; use var(${name})`);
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
