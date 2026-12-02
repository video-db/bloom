// The recorder bar: it opens when the person opens Record.md, outlines the display it will
// record, switches sources at once, opens the chooser above itself, closes with Esc, and goes
// as a recording starts. Screenshots of each state go to the evidence folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence =
  process.env.RECORD_MD_UI_EVIDENCE || path.join(root, '.context/bar-ui');
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  const theme = process.argv[2] || 'light';
  setTimeout(() => {
    console.error('Bar walkthrough timed out.');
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
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });
  const errors = [];
  app.on('window', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.route('https://**/*', (route) => route.abort());
  });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function windowFor(surface) {
    for (let i = 0; i < 100; i++) {
      const page = app.windows().find((p) => p.url().includes(`surface=${surface}`));
      if (page) {
        await page.emulateMedia({ colorScheme: theme });
        return page;
      }
      await wait(50);
    }
    throw new Error(`Missing ${surface} window`);
  }
  const showing = () => app.evaluate(() => global.__bloom.barShowing());
  const shot = (page, name) =>
    page.screenshot({ path: path.join(evidence, `${theme}-${name}.png`), omitBackground: true });
  try {
    // Signed in (the fixture starts signed out), then the person opens Record.md again:
    // a returning person gets the bar, not the panel.
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('signIn', { key: 'k' });
      await engine.whenIdle();
      engine.command('refreshWindows'); // so the chooser offers windows too
      await engine.whenIdle();
    });
    // Setup finished, as a returning person's is.
    const setup = await windowFor('onboarding');
    await setup.evaluate(() => window.bloom.ui('onboarding-done'));
    for (let i = 0; i < 40 && !(await app.evaluate(() => global.__bloom.getPrefs().onboardingComplete)); i++)
      await wait(50);
    await app.evaluate(() => global.__bloom.showBar());
    const bar = await windowFor('recorder');
    await bar.locator('.rbar.floating').waitFor();
    for (let i = 0; i < 40 && !(await showing()); i++) await wait(50);
    assert.equal(await showing(), true, 'the bar is on screen after launch');
    await wait(500); // its entrance
    await shot(bar, '1-bar');
    // The window fits the bar: nothing of it is cut off.
    const fit = await bar.evaluate(() => {
      const r = document.querySelector('.rbar').getBoundingClientRect();
      return { left: r.left, right: r.right, width: window.innerWidth };
    });
    assert.ok(fit.left >= 0 && fit.right <= fit.width, JSON.stringify(fit));
    const outline = await windowFor('outline');
    await outline.locator('.rb-outline-name').waitFor();
    assert.ok((await outline.locator('.rb-outline-name').textContent()).trim().length);

    // The controls switch at once and the state follows. Icons only: no names on the bar,
    // and no system-audio control.
    assert.equal(await bar.locator('.rb-name').count(), 0);
    assert.equal(await bar.getByRole('button', { name: /^System audio/ }).count(), 0);
    const mic = bar.getByRole('button', { name: /^Microphone/ });
    assert.equal(await mic.getAttribute('aria-pressed'), 'true');
    // Switching changes only the button: the bar keeps its size, so its window stays put.
    const widthOf = () => bar.locator('.rbar').evaluate((el) => el.getBoundingClientRect().width);
    const wide = await widthOf();
    await mic.click();
    await wait(300);
    assert.equal(await widthOf(), wide, 'the bar keeps its width when the mic goes off');
    assert.equal(await mic.getAttribute('aria-pressed'), 'false');
    await wait(150);
    assert.equal(
      await app.evaluate(() => global.__bloom.getEngine().getState().sources.mic),
      false,
    );
    await bar.getByRole('button', { name: /^Microphone/ }).click();
    await wait(150);

    // Only the display, the microphone and the camera, with close and Start.
    const controls = await bar.locator('.rbar button').evaluateAll((list) =>
      list.map((b) => (b.getAttribute('aria-label') || b.textContent).trim().split(/[.:]/)[0]),
    );
    assert.equal(controls.length, 5, controls.join(', '));
    assert.equal(controls[0], 'Close');
    assert.match(controls[1], /^Recording /);
    assert.deepEqual(controls.slice(2), ['Microphone', 'Camera', 'Record']);
    // The sources sit together in their own section; the capsule round it is what is dragged.
    assert.equal(await bar.locator('.rb-well button').count(), 3);
    await bar.getByRole('button', { name: 'Record', exact: true }).hover();
    await wait(700);
    await shot(bar, '2-start-hover');

    // The chooser opens above the bar, the bar stays where it is, and the window grows.
    const pick = bar.locator('[data-chooser="display"]');
    assert.equal(await pick.isEnabled(), true);
    const barTop = () => bar.locator('.rbar').evaluate((el) => el.getBoundingClientRect().bottom - window.innerHeight);
    const before = await barTop();
    await pick.click();
    await bar.locator('.rb-pop').waitFor();
    await wait(450);
    assert.equal(await barTop(), before, 'the bar keeps to the foot of its window');
    // Screens as cards, the chosen one ticked; then the windows as rows.
    assert.ok((await bar.locator('.rbp-screen').count()) >= 1);
    assert.equal(await bar.locator('.rbp-screen.on .rbp-tick').count(), 1);
    await shot(bar, '3-chooser-screens');
    await bar.getByRole('button', { name: 'Window', exact: true }).click();
    await bar.locator('.rbp-window').first().waitFor();
    await wait(350);
    await shot(bar, '4-chooser-windows');
    // Picking a window lights it, then the chooser folds away and the bar says what it records.
    await bar.locator('.rbp-window').first().click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.ok(await app.evaluate(() => global.__bloom.getEngine().getState().sources.window));
    assert.match(await pick.getAttribute('aria-label'), /^Recording .+ · /);
    // And back to the whole screen; Esc closes an open chooser before the bar.
    await pick.click();
    await bar.locator('.rbp-window.on').waitFor(); // it opens on the window being recorded
    await bar.getByRole('button', { name: 'Screen', exact: true }).click();
    await bar.locator('.rbp-screen').first().click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.ok(!(await app.evaluate(() => global.__bloom.getEngine().getState().sources.window)));
    await pick.click();
    await bar.locator('.rb-pop').waitFor();
    await bar.keyboard.press('Escape');
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.equal(await showing(), true, 'Esc closed the chooser, not the bar');

    // Esc closes it; opening the app again brings it back.
    await bar.keyboard.press('Escape');
    for (let i = 0; i < 40 && (await showing()); i++) await wait(50);
    assert.equal(await showing(), false, 'Esc closes the bar');
    await app.evaluate(() => global.__bloom.showBar());
    for (let i = 0; i < 40 && !(await showing()); i++) await wait(50);
    assert.equal(await showing(), true);

    // Start: the bar slides away and the recording begins.
    await wait(500);
    await bar.getByRole('button', { name: 'Record', exact: true }).click();
    for (let i = 0; i < 60 && (await showing()); i++) await wait(50);
    assert.equal(await showing(), false, 'the bar goes as recording starts');
    const after = await app.evaluate(() => {
      const s = global.__bloom.getEngine().getState();
      return { phase: s.phase, problem: s.problem?.message || '', notice: s.notice || '' };
    });
    assert.ok(['starting', 'recording'].includes(after.phase), JSON.stringify(after));
    // While recording, opening the app shows the panel with its controls, not the bar.
    await app.evaluate(() => global.__bloom.showBar());
    await wait(300);
    assert.equal(await showing(), false);
    assert.deepEqual(errors, []);
    console.log(`Bar walkthrough passed (${theme}).`);
  } finally {
    // The recording this run started is stopped first, so quitting asks nothing.
    await app
      .evaluate(async () => {
        const engine = global.__bloom.getEngine();
        engine.command('stop');
        await engine.whenIdle();
        global.__bloom.getFixture()?.recorder?.finish?.();
      })
      .catch(() => {});
    await Promise.race([app.close().catch(() => {}), wait(8000)]);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
