// Bloom is now Record.md: the card in the tray panel and at the top of Home, in each of its
// states, on the real engine with a fake service and recorder. The card is set through the
// test hook, as no Record.md feed is fetched from source.
// Usage: node src/tests/record-md-ui.cjs [light|dark]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.BLOOM_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence =
  process.env.BLOOM_UI_EVIDENCE || path.join(root, '.context/record-md-ui');
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  const theme = process.argv[2] || 'light';
  setTimeout(() => {
    console.error('Record.md walkthrough timed out.');
    process.exit(2);
  }, 90000).unref();
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      path.join(root, 'src/main/index.js'),
      '--fixture',
      '--fresh',
      '--skip-onboarding',
      '--keep-open',
      `--${theme}`,
    ],
  });
  const errors = [];
  app.on('window', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.route('https://**/*', (route) => route.abort());
  });
  async function windowFor(surface) {
    for (let i = 0; i < 100; i++) {
      const page = app
        .windows()
        .find((p) => p.url().includes(`surface=${surface}`));
      if (page) {
        await page.emulateMedia({ colorScheme: theme });
        return page;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Missing ${surface} window`);
  }
  const card = (state) =>
    app.evaluate((_electron, shown) => global.__bloom.showRecordMd(shown), state);
  try {
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('signIn', { key: 'k' });
      await engine.whenIdle();
      global.__bloom.showPanel();
    });
    const panel = await windowFor('panel');
    await panel.locator('.capture-start').waitFor();
    assert.equal(await panel.locator('.record-md').count(), 0, 'no card until Record.md is published');
    await panel.evaluate(() => document.fonts.ready);

    await card({ state: 'offered' });
    await panel.getByRole('button', { name: 'Install Record.md' }).waitFor();
    assert.match(
      await panel.locator('.record-md').innerText(),
      /Bloom is now Record.md\s+Same recordings, new name and new features\. Install it once; you’ll allow screen recording and the microphone again and sign in\./,
    );
    await panel.getByRole('button', { name: 'Later' }).waitFor();
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: path.join(evidence, `${theme}-panel-offered.png`) });

    // While recording the offer waits; what Record.md is waiting for shows at once.
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('start');
      await engine.whenIdle();
    });
    await panel.locator('[data-command="stop"]').first().waitFor();
    assert.equal(await panel.locator('.record-md').count(), 0, 'no offer while recording');
    await card({ state: 'waiting' });
    await panel.getByText('Record.md will install when this recording is done.').waitFor();
    await panel.waitForTimeout(300);
    await panel.screenshot({ path: path.join(evidence, `${theme}-panel-waiting.png`) });
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('stop');
      await engine.whenIdle();
    });

    await card({ state: 'failed' });
    await panel.getByRole('button', { name: 'Download Record.md' }).waitFor();
    await panel.waitForTimeout(300);
    await panel.screenshot({ path: path.join(evidence, `${theme}-panel-failed.png`) });

    await card({ state: 'offered' });
    // The main window opens once setup is complete.
    await panel.evaluate(() =>
      window.bloom.ui('set-pref', { key: 'onboardingComplete', value: true }),
    );
    await app.evaluate(() => global.__bloom.openMain('home'));
    const main = await windowFor('workspace');
    await main.getByRole('button', { name: 'Install Record.md' }).waitFor();
    await main.evaluate(() => document.fonts.ready);
    await main.waitForTimeout(800);
    await main.screenshot({ path: path.join(evidence, `${theme}-home-offered.png`) });
    await card({ state: 'failed' });
    await main.getByRole('button', { name: 'Download Record.md' }).waitFor();
    await main.waitForTimeout(300);
    await main.screenshot({ path: path.join(evidence, `${theme}-home-failed.png`) });

    await card(undefined);
    await main.locator('.record-md').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log(`Record.md walkthrough passed (${theme}). Evidence: ${evidence}`);
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
