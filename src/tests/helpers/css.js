// Reading the stylesheets in a test: their declarations, the tokens in each theme, and the
// colours and WCAG contrast ratios they come to.
const fs = require('node:fs');
const path = require('node:path');

const UI = path.join(__dirname, '..', '..', 'ui');
const read = (name) => fs.readFileSync(path.join(UI, name), 'utf8');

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

// What one selector sets in a stylesheet, in order (later wins): { property: value }.
function rule(css, selector, where = '') {
  const want = where ? `${where} » ${selector}` : selector;
  const out = {};
  for (const [at, prop, value] of declarations(css))
    if (at.split(' » ').length === want.split(' » ').length && sameSelector(at, want)) out[prop] = value;
  return out;
}
// A selector list matches when it names the same selectors, in any order and quoting.
const parts = (s) =>
  s
    .replace(/"/g, "'")
    .split(',')
    .map((p) => p.trim())
    .sort()
    .join(',');
function sameSelector(at, want) {
  const a = at.split(' » ');
  const b = want.split(' » ');
  return a.every((p, i) => parts(p) === parts(b[i]));
}

// Commas outside parentheses.
function split(text) {
  const out = [];
  let depth = 0;
  let buf = '';
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(buf.trim());
      buf = '';
    } else buf += c;
  }
  out.push(buf.trim());
  return out;
}

// A colour as [r, g, b, a] (0–255, alpha 0–1): hex, rgb()/rgba(), transparent and
// color-mix(in srgb, …), which blends the encoded sRGB values with premultiplied alpha.
function colour(value) {
  const v = value.trim();
  if (v === 'transparent') return [0, 0, 0, 0];
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = /^rgba?\((.*)\)$/i.exec(v);
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean);
    return [Number(r), Number(g), Number(b), Number(a)];
  }
  m = /^color-mix\(\s*in srgb\s*,(.*)\)$/i.exec(v);
  if (m) {
    const [one, two] = split(m[1]).map((part) => {
      const pm = /^(.*?)\s+([\d.]+)%$/.exec(part);
      return pm ? { c: colour(pm[1]), p: Number(pm[2]) / 100 } : { c: colour(part), p: null };
    });
    const p1 = one.p ?? (two.p == null ? 0.5 : 1 - two.p);
    const p2 = two.p ?? 1 - p1;
    const a = one.c[3] * p1 + two.c[3] * p2;
    // Drawn in 8 bits a channel, as the screen shows it.
    const ch = (i) => (a ? Math.round((one.c[i] * one.c[3] * p1 + two.c[i] * two.c[3] * p2) / a) : 0);
    return [ch(0), ch(1), ch(2), a];
  }
  throw new Error(`not a colour this reader knows: ${value}`);
}

// A colour drawn over an opaque one.
function over(top, under) {
  const [r, g, b, a] = top;
  return [0, 1, 2].map((i) => Math.round([r, g, b][i] * a + under[i] * (1 - a))).concat(1);
}

// WCAG 2.x relative luminance and contrast ratio of two opaque colours.
function luminance([r, g, b]) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The tokens of one theme, ready to turn into colours: tokens(theme)('--ink') or
// tokens(theme)('color-mix(in srgb, var(--ink) 40%, var(--line2))').
function tokens(theme) {
  const vars = themes(read('shared/tokens.css'))[theme];
  return (value) => colour(resolve(value.startsWith('--') ? `var(${value})` : value, vars));
}

module.exports = { UI, read, declarations, themes, resolve, rule, colour, over, contrast, tokens };
