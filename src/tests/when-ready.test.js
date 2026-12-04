const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { whenReady } = require('../main/when-ready');

const fakeWindow = () => Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isDestroyed: () => false });

test('a hidden window shows on its first paint, and on Linux once its page has loaded, once only', async () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const win = fakeWindow();
    let shown = 0;
    whenReady(win, () => shown++, { platform, delay: 0 });
    win.webContents.emit('did-finish-load');
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(shown, platform === 'linux' ? 1 : 0, `${platform}: loaded`);
    win.emit('ready-to-show');
    assert.equal(shown, 1, `${platform}: painted`);
  }
});
