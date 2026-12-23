// Keep private expressions outside the checkout. Public checks always run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

const TEXT = new Set([
  '.md', '.js', '.cjs', '.mjs', '.json', '.html', '.css', '.sh', '.nsh', '.policy', '.yml',
  '.yaml', '.txt', '.plist', '.xml',
]);
const SKIPPED = [/^vendor\//, /^node_modules\//, /^\.context\//, /(^|\/)package-lock\.json$/];

const RULES = [
  ['private decision number', /\bADR[ -]?\d{4}\b/],
  ['owner quoted with a date', /\(owner, \d|chosen by the\sowner/i],
  ['release wording', /\binternal[ -]build\b|\binternal Node\sSDK\b/i],
  // Record.md uses only VideoDB's production servers.
  ['development servers', /\.dev\.videodb\.io/i],
  ['internal documentation', /\binternal architecture\sdocs\b/i],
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

function privateRules(text) {
  const rules = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      rules.push(['private term', new RegExp(line.trim(), 'i')]);
    } catch {
      // A syntax error from RegExp would print the private expression.
      throw new Error(`Invalid private expression on line ${index + 1}`);
    }
  });
  return rules;
}

function findings(file, text, rules = RULES) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [what, rule] of rules) if (rule.test(line)) found.push(`${file}:${i + 1}: ${what}`);
    for (const address of line.match(EMAIL) || [])
      if (!PUBLIC_ADDRESSES.has(address.toLowerCase())) found.push(`${file}:${i + 1}: colleague's address`);
  });
  return found;
}

test('the rules catch what they are for and let public addresses through', () => {
  assert.equal(findings('a.md', 'See ADR ' + '0004.').length, 1);
  assert.throws(() => privateRules('['), { message: 'Invalid private expression on line 1' });
  const rules = privateRules('sample-host\r\n\nexample/project-[0-9]+');
  assert.deepEqual(findings('a.md', 'SAMPLE-HOST\nexample/project-42', rules),
    ['a.md:1: private term', 'a.md:2: private term']);
  assert.deepEqual(findings('a.md', 'example/project-public', rules), []);
  assert.equal(findings('a.md', '(owner, ' + '27 Nov)').length, 1);
  assert.equal(findings('a.md', 'internal' + ' build').length, 1);
  assert.equal(findings('a.md', 'someone' + '@videodb.io').length, 1);
  assert.equal(findings('a.md', 'Email contact@videodb.io or support@videodb.io.').length, 0);
  assert.equal(findings('a.md', "the recorder's owner name `bloom-…`").length, 0);
  // Built from parts, so this file does not hold the address either.
  const dev = (host) => ['https://' + host, 'dev', 'videodb', 'io'].join('.');
  assert.equal(findings('a.js', `apiUrl: '${dev('api')}'`).length, 1);
  assert.equal(findings('a.md', `${dev('console').toUpperCase()}/oauth`).length, 1);
  assert.equal(findings('a.md', 'https://api.videodb.io and https://console.videodb.io').length, 0);
  assert.equal(findings('a.md', 'internal architecture' + ' docs').length, 1);
});

function checkTracked(t, rules) {
  let files;
  try {
    files = trackedFiles();
  } catch {
    t.skip('not a git checkout');
    return;
  }
  const found = [];
  for (const file of files) {
    if (SKIPPED.some((rule) => rule.test(file))) continue;
    const full = path.join(ROOT, file);
    let buffer;
    try {
      buffer = fs.readFileSync(full);
    } catch {
      continue; // listed but deleted in the working tree
    }
    if (!isText(file, buffer)) continue;
    found.push(...findings(file, buffer.toString('utf8'), rules));
  }
  assert.deepEqual(found, [], `Public text must not name these:\n${found.join('\n')}`);
}

test('tracked public text follows the built-in rules', (t) => checkTracked(t, RULES));

const termsFile = process.env.RECORD_MD_PRIVATE_TERMS_FILE;
test('tracked text excludes local private terms', { skip: !termsFile }, (t) => {
  const file = fs.realpathSync(termsFile);
  const relative = path.relative(fs.realpathSync(ROOT), file);
  assert(path.isAbsolute(relative) || relative.startsWith('..' + path.sep),
    'Keep the private terms file outside the repository');
  checkTracked(t, privateRules(fs.readFileSync(file, 'utf8')));
});
