// The places outside Record.md it opens in the browser, and the commands it copies for AI apps.
// A window names one of these; it never sends an address. Every address is checked against
// the hosts below before it is opened, so a mistake here cannot open anything else.
const { Buffer } = require('node:buffer');
const MCP = 'https://mcp.videodb.io/mcp'; // VideoDB's hosted server for AI apps

// Cursor's own install page takes the server's settings as base64 JSON.
const cursorConfig = Buffer.from(JSON.stringify({ url: MCP })).toString('base64');

const LINKS = {
  // Adding VideoDB to an AI app: VideoDB's page for it, which goes on to the app's directory.
  'add-claude': 'https://videodb.io/claude?ref=record-md',
  'add-chatgpt': 'https://videodb.io/chatgpt?ref=record-md',
  'add-cursor': `https://cursor.com/install-mcp?name=videodb&config=${encodeURIComponent(cursorConfig)}`,
  // A new chat, for Ask Claude and Ask ChatGPT. What to ask is on the clipboard, never here.
  'chat-claude': 'https://claude.ai/new',
  'chat-chatgpt': 'https://chatgpt.com/',
};

const HOSTS = ['videodb.io', 'cursor.com', 'claude.ai', 'chatgpt.com'];

// Commands an AI app's own command line runs once to add VideoDB. Record.md only copies them.
const COMMANDS = {
  'claude-code': `claude mcp add --transport http --scope user videodb ${MCP}`,
  codex: `codex mcp add videodb --url ${MCP}`,
};

// True for an https address on one of the hosts above, with no name or password in it.
function allowed(address) {
  try {
    const url = new URL(address);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      HOSTS.includes(url.hostname)
    );
  } catch {
    return false;
  }
}

// Opens the named place; false when the name is not one of LINKS or the browser would not open.
async function openLink(shell, name) {
  const address = Object.hasOwn(LINKS, name) ? LINKS[name] : null;
  if (!address || !allowed(address)) return false;
  try {
    await shell.openExternal(address);
    return true;
  } catch {
    return false;
  }
}

module.exports = { LINKS, COMMANDS, HOSTS, MCP, allowed, openLink };
