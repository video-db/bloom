// This repository is public: no tracked file may name private decision numbers, the internal
// architecture repository or its docs, VideoDB's development servers, people, colleagues' addresses, internal tools or machines, or call
// a release an internal build. The team's own notes keep those.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SELF = path.relative(ROOT, __filename).split(path.sep).join('/');

const TEXT = new Set([
  '.md', '.js', '.cjs', '.mjs', '.json', '.html', '.css', '.sh', '.nsh', '.policy', '.yml',
  '.yaml', '.txt', '.plist', '.xml',
]);
const SKIPPED = [/^vendor\//, /^node_modules\//, /^\.context\//, /(^|\/)package-lock\.json$/];

const RULES = [
  ['private decision number', /\bADR[ -]?\d{4}\b/],
  ['internal architecture repository', /\bSpext\/architectures\b|github\.com\/Spext\b/i],
  ['internal pull request', /\barchitectures(?: PR)? ?#\d+/i],
  ['internal publishing tool', /\bbinary-?publish\b/i],
  ['internal machine', /\bl9-build\b|\brecorder-win-cpu\b|\brecorder-linux\b|\bvideodb-recorder-binary\b/i],
  ['person named', /\bLalit\b/i],
  ['owner quoted with a date', /\(owner, \d|chosen by the owner/i],
  ['internal-build wording', /\binternal[ -]build\b|\binternal Node SDK\b/i],
  // Record.md uses only VideoDB's production servers.
  ['development servers', /\.dev\.videodb\.io/i],
  ['internal architecture docs', /\binternal architecture docs\b|\bProducts\/Bloom\b/i],
];
const EMAIL = /[A-Za-z0-9._%+-]+@videodb\.io\b/gi;
const PUBLIC_ADDRESSES = new Set(['contact@videodb.io', 'support@videodb.io']);

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

// Extensionless files (LICENSE, scripts) count when they hold no NUL byte.
function isText(file, buffer) {
  const ext = path.extname(file).toLowerCase();
  if (ext) return TEXT.has(ext);
  return !buffer.includes(0);
}

function findings(file, text) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [what, rule] of RULES) if (rule.test(line)) found.push(`${file}:${i + 1}: ${what}`);
    for (const address of line.match(EMAIL) || [])
      if (!PUBLIC_ADDRESSES.has(address.toLowerCase())) found.push(`${file}:${i + 1}: colleague's address`);
  });
  return found;
}

test('the rules catch what they are for and let public addresses through', () => {
  assert.equal(findings('a.md', 'See ADR 0004.').length, 1);
  assert.equal(findings('a.md', 'https://github.com/Spext/architectures/tree/main').length, 1);
  assert.equal(findings('a.md', '(owner, 27 Nov: "keep it")').length, 1);
  assert.equal(findings('a.md', 'This internal build stores the key.').length, 1);
  assert.equal(findings('a.md', 'Write to someone@videodb.io.').length, 1);
  assert.equal(findings('a.md', 'Email contact@videodb.io or support@videodb.io.').length, 0);
  assert.equal(findings('a.md', "the recorder's owner name `bloom-…`").length, 0);
  // Built from parts, so this file does not hold the address either.
  const dev = (host) => ['https://' + host, 'dev', 'videodb', 'io'].join('.');
  assert.equal(findings('a.js', `apiUrl: '${dev('api')}'`).length, 1);
  assert.equal(findings('a.md', `${dev('console').toUpperCase()}/oauth`).length, 1);
  assert.equal(findings('a.md', 'https://api.videodb.io and https://console.videodb.io').length, 0);
  assert.equal(findings('a.md', 'kept in its internal architecture docs').length, 1);
  assert.equal(findings('a.md', 'see Products/Bloom/docs').length, 1);
});

test('no tracked file names private decisions, internal docs, development servers, people or internal machines', (t) => {
  let files;
  try {
    files = trackedFiles();
  } catch {
    t.skip('not a git checkout');
    return;
  }
  const found = [];
  for (const file of files) {
    if (file === SELF || SKIPPED.some((rule) => rule.test(file))) continue;
    const full = path.join(ROOT, file);
    let buffer;
    try {
      buffer = fs.readFileSync(full);
    } catch {
      continue; // listed but deleted in the working tree
    }
    if (!isText(file, buffer)) continue;
    found.push(...findings(file, buffer.toString('utf8')));
  }
  assert.deepEqual(found, [], `Public text must not name these:\n${found.join('\n')}`);
});
