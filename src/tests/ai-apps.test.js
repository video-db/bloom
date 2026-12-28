// AI apps: fixed places opened in the browser, fixed commands copied, nothing else.
const test = require('node:test');
const assert = require('node:assert/strict');
const { LINKS, COMMANDS, allowed, openLink } = require('../main/links');

test('every place Record.md opens is a fixed https address on an allowed host', () => {
  assert.equal(LINKS['add-claude'], 'https://videodb.io/claude?ref=record-md');
  assert.equal(LINKS['add-chatgpt'], 'https://videodb.io/chatgpt?ref=record-md');
  const cursor = new URL(LINKS['add-cursor']);
  assert.equal(cursor.origin + cursor.pathname, 'https://cursor.com/install-mcp');
  assert.equal(cursor.searchParams.get('name'), 'videodb');
  assert.deepEqual(
    JSON.parse(Buffer.from(cursor.searchParams.get('config'), 'base64').toString()),
    { url: 'https://mcp.videodb.io/mcp' },
  );
  for (const address of Object.values(LINKS)) assert.ok(allowed(address), address);
  for (const address of [
    'http://videodb.io/claude',
    'https://evil.example/',
    'https://videodb.io.evil.example/',
    'https://user:pw@claude.ai/',
    'https://claude.ai:8443/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a url',
  ])
    assert.equal(allowed(address), false, address);
});

test('a window names a place; anything else opens nothing', async () => {
  const opened = [];
  const shell = { openExternal: async (url) => opened.push(url) };
  assert.equal(await openLink(shell, 'add-claude'), true);
  assert.equal(await openLink(shell, 'https://evil.example/'), false);
  assert.equal(await openLink(shell, '__proto__'), false);
  assert.equal(await openLink(shell, 'toString'), false);
  assert.deepEqual(opened, ['https://videodb.io/claude?ref=record-md']);
  const broken = { openExternal: async () => { throw new Error('no browser'); } };
  assert.equal(await openLink(broken, 'add-chatgpt'), false);
});

test('the commands shown in Settings are the ones copied, and carry no secret', async () => {
  const { AI_COMMANDS } = await import('../ui/settings/settings.js');
  assert.deepEqual(AI_COMMANDS, COMMANDS);
  assert.equal(
    COMMANDS['claude-code'],
    'claude mcp add --transport http --scope user videodb https://mcp.videodb.io/mcp',
  );
  assert.equal(COMMANDS.codex, 'codex mcp add videodb --url https://mcp.videodb.io/mcp');
  for (const command of Object.values(COMMANDS))
    assert.doesNotMatch(command, /key|token|secret/i);
});

test('Settings has the AI apps section after Recording, with one action per app', async () => {
  const { DEFAULTS } = require('../main/prefs');
  const { settings } = await import('../ui/settings/settings.js');
  const html = settings({
    prefs: DEFAULTS,
    permissions: { screen: true, mic: true },
    phase: 'idle',
    pending: [],
  });
  const at = (text) => html.indexOf(text);
  assert.ok(at('<b>Shortcuts</b>') < at('>AI apps</h2>'));
  assert.ok(at('>AI apps</h2>') < at('>Notifications</h2>'));
  for (const name of ['Claude', 'ChatGPT', 'Claude Code', 'Codex', 'Cursor'])
    assert.match(html, new RegExp(`<b>${name}</b>`));
  assert.equal(html.match(/data-ui="open-link"/g).length, 3);
  assert.equal(html.match(/data-ui="copy-command"/g).length, 2);
  assert.match(html, /Your recordings are in the Record\.md Recordings collection in VideoDB\./);
  assert.doesNotMatch(html, /MCP|server|config|token/);
});

// Record.md runs no AI agent on this computer: Claude Code and Codex are only named in commands
// the person copies, and Claude and ChatGPT open in the browser. Were it ever to start one, that
// agent would have to be locked to the recording (Claude's --restricted mode, a Codex profile),
// as Call.md does. Until then this test says nothing can start a process from these modules, and
// that the only code that starts one at all is the updater and the Bloom clean-up, which run
// fixed system programs.
test('AI apps start no process: no agent command line is ever run', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = path.join(__dirname, '..');
  // (A plain exec() needs child_process too; a regular expression's .exec() is not one.)
  const STARTS = /\bchild_process\b|\butilityProcess\b|\bspawn(?:Sync)?\(|\bexecFile(?:Sync)?\(|\bexecSync\(|\bfork\(/;
  const read = (file) => fs.readFileSync(path.join(src, file), 'utf8');
  // The modules behind Settings › AI apps, Ask Claude, Ask ChatGPT and Copy for AI.
  for (const file of ['main/links.js', 'main/ai-text.js', 'main/share.js', 'main/ipc.js', 'ui/settings/settings.js'])
    assert.doesNotMatch(read(file), STARTS, file);
  // Everywhere in the app: only these two start processes, and neither names an agent.
  const files = (dir) =>
    fs.readdirSync(path.join(src, dir), { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) return files(file);
      return /\.(?:c|m)?js$/.test(entry.name) ? [file] : [];
    });
  const starting = [...files('main'), ...files('engine'), ...files('ui'), 'preload.js']
    .filter((file) => /\bchild_process\b|\butilityProcess\b/.test(read(file)))
    .map((file) => file.split(path.sep).join('/'))
    .sort();
  assert.deepEqual(starting, ['main/after-update.js', 'main/updater.js']);
  for (const file of starting) assert.doesNotMatch(read(file), /\bclaude\b|\bcodex\b/i, file);
});
