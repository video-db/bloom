// The recorder bar: it opens when the person opens Record.md, is dragged from its page,
// switches sources in place, opens its chooser without moving, counts in (and can be stopped),
// stays through the recording as its controls and goes on Stop. Screenshots of each state go
// to the evidence folder.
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
    await bar.locator('.rbar').waitFor();
    for (let i = 0; i < 40 && !(await showing()); i++) await wait(50);
    assert.equal(await showing(), true, 'the bar is on screen after launch');
    await wait(500); // its entrance
    await shot(bar, '1-bar');
    // The capsule is whole inside its window, which is not the system's to drag: the page
    // drags it, and there is no drag region to swallow the pointer.
    const fit = await bar.evaluate(() => {
      const el = document.querySelector('.rbar');
      const r = el.getBoundingClientRect();
      return {
        inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
        width: r.width,
        region: getComputedStyle(el).getPropertyValue('-webkit-app-region') || 'none',
      };
    });
    assert.equal(fit.inside, true);
    assert.equal(fit.width, 366);
    assert.notEqual(fit.region, 'drag');
    // Dragged from the page, it moves and remembers where it was left.
    const at = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('surface=recorder'))
          .getPosition(),
      );
    const [x0, y0] = await at();
    await bar.evaluate(() => {
      window.bloom.ui('bar-drag', { start: true });
      window.bloom.ui('bar-drag', { move: true, dx: -120, dy: -90 });
      window.bloom.ui('bar-drag', { end: true });
    });
    await wait(200);
    const [x1, y1] = await at();
    assert.deepEqual([x1 - x0, y1 - y0], [-120, -90]);
    assert.ok((await app.evaluate(() => global.__bloom.getPrefs().barAt)).x > 0);
    // Dragged to the top of the screen it goes all the way: the system stops the window under
    // the menu bar, and the capsule moves up inside it. What it opens goes below it there.
    const drag = (dy) =>
      bar.evaluate((d) => {
        window.bloom.ui('bar-drag', { start: true });
        window.bloom.ui('bar-drag', { move: true, dx: 0, dy: d });
        window.bloom.ui('bar-drag', { end: true });
      }, dy);
    const capsuleTop = async () => {
      const [, windowTop] = await at();
      return windowTop + (await bar.locator('.rbar').evaluate((el) => el.getBoundingClientRect().top));
    };
    const top = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea.y);
    await drag(-5000);
    for (let i = 0; i < 40 && Math.abs((await capsuleTop()) - top) > 1; i++) await wait(50);
    assert.ok(Math.abs((await capsuleTop()) - top) <= 1, 'the bar reaches the top of the screen');
    await bar.locator('[data-chooser="display"]').click();
    await bar.locator('.rb-below .rb-pop').waitFor();
    await shot(bar, '0-at-the-top');
    await bar.locator('[data-chooser="display"]').click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    await drag(5000);
    await wait(300);
    // The controls switch at once and the state follows. Icons only: no names on the bar,
    // and no system-audio control.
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
    const controls = await bar.locator('.rbar button:not(.gone)').evaluateAll((list) =>
      list.map((b) => (b.getAttribute('aria-label') || b.textContent).trim().split(/[.:]/)[0]),
    );
    assert.equal(controls.length, 6, controls.join(', '));
    assert.equal(controls[0], 'Close');
    assert.match(controls[1], /^Recording /);
    assert.deepEqual(controls.slice(2), ['Microphone', 'Camera', 'More', 'Record']);
    // ⋮ opens a short menu: what the menu-bar icon offers, for when a notch hides it. The
    // bar draws it in its own window: a system menu would be recorded with the screen.
    await app.evaluate(({ Menu }) => {
      global.__systemMenus = 0;
      Menu.prototype.popup = () => (global.__systemMenus += 1);
    });
    const menu = bar.getByRole('menu', { name: 'More' });
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await menu.waitFor();
    assert.deepEqual(await menu.locator('button').allTextContents().then((all) => all.map((t) => t.trim())), [
      'AI Assist mode…',
      'Speaker notes',
      'Open Home',
      'Settings…',
      'Quit Record.md',
    ]);
    assert.equal(await app.evaluate(() => global.__systemMenus), 0, 'no system menu');
    // Above the bar at its ⋮ end, clear of ⋮ and Record.
    const [menuBox, moreBox] = await Promise.all([
      menu.boundingBox(),
      bar.getByRole('button', { name: 'More', exact: true }).boundingBox(),
    ]);
    assert.ok(menuBox.y + menuBox.height <= moreBox.y, 'the menu is above the bar');
    await wait(300);
    await shot(bar, '2e-menu');
    // AI Assist from the menu: it comes on, its sparkle shows on the bar, lit, and its card
    // opens above the bar with the goal and the presets, so the tray panel is not needed.
    await menu.getByRole('menuitemcheckbox', { name: 'AI Assist mode…' }).click();
    await menu.waitFor({ state: 'detached' });
    const card = bar.getByRole('dialog', { name: 'AI Assist mode' });
    await card.waitFor();
    await bar.getByRole('button', { name: 'AI Assist: On' }).waitFor();
    const practice = () => app.evaluate(() => global.__bloom.getEngine().getState().practice);
    await card.getByRole('button', { name: 'Pitch' }).click();
    await card.locator('.chip.on', { hasText: 'Pitch' }).waitFor();
    assert.match((await practice()).goal, /^2-minute pitch/);
    assert.match(await card.getByRole('textbox', { name: 'Your goal' }).inputValue(), /^2-minute pitch/);
    await card.getByRole('textbox', { name: 'Your goal' }).fill('90 seconds, one idea');
    for (let i = 0; i < 40 && (await practice()).goal !== '90 seconds, one idea'; i++) await wait(50);
    assert.equal((await practice()).goal, '90 seconds, one idea', 'typed goals are kept');
    await wait(300);
    await shot(bar, '2b-assist-on');
    // The lit button closes and opens the same card; the switch in it turns AI Assist off.
    await bar.getByRole('button', { name: 'AI Assist: On' }).click();
    await card.waitFor({ state: 'detached' });
    await bar.getByRole('button', { name: 'AI Assist: On' }).click();
    await card.getByRole('button', { name: 'AI Assist mode' }).click();
    for (let i = 0; i < 40 && (await practice()).on; i++) await wait(50);
    assert.equal((await practice()).on, false);
    // The menu's row is a checkbox: on again from it, then off from it.
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await menu.getByRole('menuitemcheckbox', { name: 'AI Assist mode…' }).click();
    for (let i = 0; i < 40 && !(await practice()).on; i++) await wait(50);
    assert.equal((await practice()).on, true);
    await card.waitFor();
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await menu.getByRole('menuitemcheckbox', { name: 'AI Assist mode…', checked: true }).click();
    for (let i = 0; i < 40 && (await practice()).on; i++) await wait(50);
    assert.equal((await practice()).on, false, 'the ticked row turns AI Assist off');
    await menu.waitFor({ state: 'detached' });
    assert.equal(await card.count(), 0);
    // Speaker notes: a glass notepad above the bar that takes the keyboard while it is open
    // and keeps its words.
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await menu.getByRole('menuitemcheckbox', { name: 'Speaker notes' }).click();
    const pad = bar.locator('.rb-pad textarea');
    await pad.waitFor();
    const focusable = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('surface=recorder')).isFocusable(),
      );
    assert.equal(await focusable(), true);
    await pad.fill('# Intro\nHi team');
    for (let i = 0; i < 40 && !(await app.evaluate(() => global.__bloom.getPrefs().speakerNotes)); i++) await wait(50);
    assert.equal(await app.evaluate(() => global.__bloom.getPrefs().speakerNotes), '# Intro\nHi team');
    await shot(bar, '2d-speaker-notes');
    await bar.getByRole('button', { name: 'Close speaker notes' }).click();
    await bar.locator('.rb-pad').waitFor({ state: 'detached' });
    assert.equal(await focusable(), false, 'the keyboard goes back');
    // The sources sit together in their own section; the capsule round it is what is dragged.
    assert.equal(await bar.locator('.rb-well button:not(.gone)').count(), 3);
    await bar.getByRole('button', { name: 'Record', exact: true }).hover();
    await wait(700);
    await shot(bar, '2-start-hover');
    // Each button names itself in a short tooltip after a moment.
    await bar.getByRole('button', { name: 'Record', exact: true }).hover();
    await bar.locator('.rb-tooltip.on').waitFor();
    assert.match(await bar.locator('.rb-tooltip').textContent(), /^Record /);
    await shot(bar, '2c-tooltip');

    // The chooser opens above the bar, the bar stays where it is, and the window grows.
    const pick = bar.locator('[data-chooser="display"]');
    assert.equal(await pick.isEnabled(), true);
    const barTop = () => bar.locator('.rbar').evaluate((el) => el.getBoundingClientRect().top);
    const windowSize = () => bar.evaluate(() => [window.innerWidth, window.innerHeight]);
    const sizeBefore = await windowSize();
    const before = await barTop();
    await pick.click();
    await bar.locator('.rb-pop').waitFor();
    await wait(450);
    assert.equal(await barTop(), before, 'the bar does not move as the chooser opens');
    assert.deepEqual(await windowSize(), sizeBefore, 'the window never resizes');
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
    // And back to the whole screen; the display button again folds an open chooser away.
    await pick.click();
    await bar.locator('.rbp-window.on').waitFor(); // it opens on the window being recorded
    await bar.getByRole('button', { name: 'Screen', exact: true }).click();
    await bar.locator('.rbp-screen').first().click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.ok(!(await app.evaluate(() => global.__bloom.getEngine().getState().sources.window)));
    await pick.click();
    await bar.locator('.rb-pop').waitFor();
    await pick.click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.equal(await showing(), true);

    // The camera button lists the cameras by name, with "Camera off"; choosing one turns the
    // picture on with that camera, and "Camera off" takes it away.
    const camera = bar.getByRole('button', { name: /^Camera: / });
    await camera.click();
    await bar.locator('.rb-pop.cams .rbp-row[data-camera]').first().waitFor();
    assert.equal(await bar.locator('.rbp-row.on[data-camera-off]').count(), 1);
    await shot(bar, '4b-cameras');
    const picked = await bar.locator('.rbp-row[data-camera]').last().getAttribute('data-camera');
    await bar.locator('.rbp-row[data-camera]').last().click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.equal(await camera.getAttribute('aria-label'), 'Camera: On');
    assert.equal(await app.evaluate(() => global.__bloom.getPrefs().camDevice), picked);
    assert.equal(await app.evaluate(() => global.__bloom.floatingCameraShowing()), true);
    await camera.click();
    await bar.locator(`.rbp-row.on[data-camera="${picked}"]`).waitFor();
    await bar.locator('.rbp-row[data-camera-off]').click();
    await bar.locator('.rb-pop').waitFor({ state: 'detached' });
    assert.equal(await camera.getAttribute('aria-label'), 'Camera: Off');
    assert.equal(await app.evaluate(() => global.__bloom.floatingCameraShowing()), false);

    // The bar never takes focus: a click on it must not make Record.md the active app,
    // which would switch desktops to the main window and take the keyboard from other apps.
    assert.equal(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('surface=recorder'))
          .isFocusable(),
      ),
      false,
    );
    // Close puts it away; opening the app again brings it back.
    await bar.getByRole('button', { name: 'Close', exact: true }).click();
    for (let i = 0; i < 40 && (await showing()); i++) await wait(50);
    assert.equal(await showing(), false, 'Close closes the bar');
    await app.evaluate(() => global.__bloom.showBar());
    for (let i = 0; i < 40 && !(await showing()); i++) await wait(50);
    assert.equal(await showing(), true);

    // Where things are before a recording, to compare with during one.
    const places = () =>
      bar.evaluate(() => {
        const x = (q) => Math.round(document.querySelector(q).getBoundingClientRect().left);
        return {
          first: x('.rb.first'),
          mic: x('.rb.mic'),
          camera: x('.rb-well > .rb:nth-child(3)'),
          width: Math.round(document.querySelector('.rbar').getBoundingClientRect().width),
        };
      });
    await wait(600); // its entrance has finished
    const placesBefore = await places();
    // Record counts in on its own button; pressed again the count stops.
    const phaseNow = () => app.evaluate(() => global.__bloom.getEngine().getState().phase);
    await wait(500);
    const go = bar.locator('.rb-go');
    // A double-click on Record is one press: its second click does not stop the count.
    await go.dblclick();
    await bar.locator('.rb-count').waitFor();
    assert.equal((await bar.locator('.rb-count').textContent()).trim(), '3');
    await shot(bar, '5-count-in');
    await wait(350); // past the double-click's 0.3 s
    assert.equal(await bar.locator('.rb-count').count(), 1, 'still counting after a double-click');
    await go.click();
    await bar.locator('.rb-count').waitFor({ state: 'detached' });
    await wait(1200);
    assert.equal(await phaseNow(), 'idle', 'a cancelled count starts nothing');
    assert.equal(await showing(), true);
    // Counted in, it starts, and the same bar stays as the recording's controls: the window
    // is never hidden and the very same elements carry on (marked here, checked after).
    // Counted where the app hides it: the window's own 'hide' event also fires when another
    // window covers it, which someone using this Mac during the run can do.
    await app.evaluate(({ BrowserWindow }) => {
      global.__barHides = 0;
      const bar = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('surface=recorder'),
      );
      const hide = bar.hide.bind(bar);
      bar.hide = () => {
        global.__barHides += 1;
        hide();
      };
    });
    await bar.evaluate(() => {
      for (const el of document.querySelectorAll('.rbar, .rb.mic, .rb-go')) el.__kept = true;
    });
    await go.click();
    for (let i = 0; i < 80 && (await phaseNow()) === 'idle'; i++) await wait(50);
    assert.ok(['starting', 'recording'].includes(await phaseNow()));
    await bar.getByRole('button', { name: 'Stop recording' }).waitFor();
    assert.equal(await showing(), true, 'the bar stays while recording');
    assert.equal(await app.evaluate(() => global.__barHides), 0, 'the bar never went away');
    assert.deepEqual(
      await bar.evaluate(() =>
        ['.rbar', '.rb.mic', '.rb-go'].map((q) => document.querySelector(q).__kept === true),
      ),
      [true, true, true],
      'the same elements, updated in place',
    );
    // Nothing changes place: the microphone and the camera are where they were, the first
    // place is Pause, and the bar has grown to the right to hold what ends the recording early.
    await wait(400);
    const placesNow = await places();
    assert.deepEqual([placesNow.mic, placesNow.camera, placesNow.first], [placesBefore.mic, placesBefore.camera, placesBefore.first]);
    assert.ok(placesNow.width > placesBefore.width, 'it grows to hold Start over and Discard');
    assert.deepEqual(
      await bar.locator('.rb-well button:not(.gone)').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
      ['Pause', 'Mute microphone', 'Camera: Off', 'Start over', 'Discard'],
    );
    const whole = await bar.evaluate(() => {
      const r = document.querySelector('.rbar').getBoundingClientRect();
      return r.left >= 0 && r.right + 40 <= window.innerWidth;
    });
    assert.equal(whole, true, 'the grown bar and its shadow fit its window');
    await bar.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await wait(1300);
    assert.match(await bar.locator('.rb-time').textContent(), /^\d+:\d\d$/);
    await shot(bar, '6-recording');
    // Add a note (⋮ or ⇧⌘M): the moment is kept, a field opens above the bar and takes the
    // keyboard, Enter saves it, and a line says so; the keyboard then goes back.
    const recorderWindow = () =>
      app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('surface=recorder'));
        return { focusable: w.isFocusable() };
      });
    await app.evaluate(() => global.__bloom.noteOnBar());
    const field = bar.locator('.rb-note input');
    await field.waitFor();
    assert.equal((await recorderWindow()).focusable, true, 'the bar takes the keyboard to write');
    await field.fill('Pricing slide');
    await shot(bar, '6b-note');
    await field.press('Enter');
    await bar.locator('.rb-note').waitFor({ state: 'detached' });
    await bar.locator('.rb-tip.said', { hasText: /^Note at \d+:\d\d saved$/ }).waitFor();
    assert.equal((await recorderWindow()).focusable, false, 'and gives it back');
    assert.deepEqual(
      (await app.evaluate(() => global.__bloom.getEngine().getState().marks)).map((m) => m.text),
      ['Pricing slide'],
    );
    // Esc leaves a note unwritten, and keeps nothing.
    await app.evaluate(() => global.__bloom.noteOnBar());
    await field.waitFor();
    await field.press('Escape');
    await bar.locator('.rb-note').waitFor({ state: 'detached' });
    assert.equal((await app.evaluate(() => global.__bloom.getEngine().getState().marks)).length, 1);
    // From the ⋮ menu: the field opens as the menu folds away, and stays until it is written.
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await bar.getByRole('menuitem', { name: /^Add a note/ }).click();
    await field.waitFor();
    await bar.locator('.rb-pop.menu').waitFor({ state: 'detached' });
    await wait(400);
    assert.equal(await field.count(), 1, 'the note stays open once the menu has gone');
    assert.equal(await field.evaluate((el) => document.activeElement === el), true, 'and keeps the keyboard');
    await field.pressSequentially('Demo starts');
    await field.press('Enter');
    await bar.locator('.rb-note').waitFor({ state: 'detached' });
    assert.deepEqual(
      (await app.evaluate(() => global.__bloom.getEngine().getState().marks)).map((m) => m.text),
      ['Pricing slide', 'Demo starts'],
    );
    // Pause and resume from the bar; opening the app again keeps the bar, not the panel.
    await bar.getByRole('button', { name: 'Pause', exact: true }).click();
    await bar.getByRole('button', { name: 'Resume', exact: true }).waitFor();
    await bar.getByRole('button', { name: 'Resume', exact: true }).click();
    await app.evaluate(() => global.__bloom.showBar());
    await wait(300);
    assert.equal(await showing(), true);
    // Close while recording hides the controls; the recording goes on and they stay away
    // until asked for.
    await bar.getByRole('button', { name: 'Hide the controls' }).click();
    for (let i = 0; i < 40 && (await showing()); i++) await wait(50);
    assert.equal(await showing(), false);
    await app.evaluate(() => global.__bloom.getEngine().command('mark'));
    await wait(300);
    assert.equal(await showing(), false, 'a state change does not bring it back');
    assert.equal(await phaseNow(), 'recording');
    await app.evaluate(() => global.__bloom.showBar());
    for (let i = 0; i < 40 && !(await showing()); i++) await wait(50);
    // Stop: the bar stays where it is, back in its choosing layout, ready for the next.
    await bar.getByRole('button', { name: 'Stop recording' }).click();
    await bar.locator('[data-chooser="display"], .rb.first:disabled').first().waitFor();
    await wait(600);
    assert.equal(await showing(), true, 'the bar stays once the recording stops');
    assert.equal(await app.evaluate(() => global.__barHides), 1, 'hidden only by Close, earlier');
    const placesAfter = await places();
    assert.deepEqual(
      [placesAfter.first, placesAfter.mic, placesAfter.camera, placesAfter.width],
      [placesBefore.first, placesBefore.mic, placesBefore.camera, placesBefore.width],
    );
    await shot(bar, '7-after-stop');

    // Discard while recording asks first, in a card the bar draws (a system dialog would be
    // recorded), pointing at Discard; Keep recording carries on, Discard stops the recording,
    // marks it discarded, and the bar is ready for the next one.
    await go.click();
    await bar.getByRole('button', { name: 'Stop recording' }).waitFor({ timeout: 8000 });
    const discard = bar.locator('.rbar .rb[data-chooser="discard"]');
    await discard.click();
    const ask = bar.getByRole('alertdialog', { name: 'Discard this recording?' });
    await ask.waitFor();
    assert.equal(await discard.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(
      (await ask.getByRole('button').allTextContents()).map((t) => t.trim()),
      ['Keep recording', 'Discard'],
    );
    await wait(400); // it has grown in
    const pointsAt = await bar.evaluate(() => {
      const pop = document.querySelector('.rb-pop.ask').getBoundingClientRect();
      const tail = parseFloat(getComputedStyle(document.querySelector('.rb-pop.ask')).getPropertyValue('--tail'));
      const b = document.querySelector('.rb[data-chooser="discard"]').getBoundingClientRect();
      return Math.abs(pop.left + tail - (b.left + b.width / 2));
    });
    assert.ok(pointsAt <= 2, `the card points at Discard (${pointsAt})`);
    assert.equal((await recorderWindow()).focusable, false, 'asking does not take the keyboard');
    await shot(bar, '8-discard-ask');
    await ask.getByRole('button', { name: 'Keep recording' }).click();
    await ask.waitFor({ state: 'detached' });
    assert.equal(await phaseNow(), 'recording', 'Keep recording carries on');
    await discard.click();
    await ask.getByRole('button', { name: 'Discard', exact: true }).click();
    await bar.locator('.rb-tip.said', { hasText: 'Recording discarded' }).waitFor();
    for (let i = 0; i < 40 && (await phaseNow()) !== 'idle'; i++) await wait(50);
    assert.equal(await phaseNow(), 'idle', 'ready for the next recording');
    assert.equal(
      await app.evaluate(() => global.__bloom.getEngine().getState().recordings.filter((r) => r.discardedAt).length),
      1,
    );
    assert.equal(await showing(), true, 'the bar stays');
    await bar.locator('[data-chooser="display"]').waitFor();
    await wait(400);
    await shot(bar, '8b-discarded');

    // Start over asks the same way, then discards this recording and counts in a new one with
    // the same sources.
    await go.click();
    await bar.getByRole('button', { name: 'Stop recording' }).waitFor({ timeout: 8000 });
    const again = bar.locator('.rbar .rb[data-chooser="restart"]');
    await again.hover();
    await bar.locator('.rb-tooltip.on').waitFor();
    assert.equal((await bar.locator('.rb-tooltip').textContent()).trim(), 'Start over');
    await shot(bar, '9-start-over-tip');
    const engineNow = () =>
      app.evaluate(() => {
        const s = global.__bloom.getEngine().getState();
        return { session: s.sessionId, sources: s.sources, discarded: s.recordings.filter((r) => r.discardedAt).length };
      });
    const before2 = await engineNow();
    await again.click();
    const askAgain = bar.getByRole('alertdialog', { name: 'Start over?' });
    await askAgain.waitFor();
    assert.equal(await again.getAttribute('aria-expanded'), 'true');
    await wait(400);
    await shot(bar, '9b-start-over-ask');
    await askAgain.getByRole('button', { name: 'Start over', exact: true }).click();
    await bar.locator('.rb-count').waitFor();
    await shot(bar, '9c-start-over-count');
    for (let i = 0; i < 100 && (await engineNow()).session === before2.session; i++) await wait(50);
    await bar.getByRole('button', { name: 'Stop recording' }).waitFor({ timeout: 8000 });
    const after2 = await engineNow();
    assert.notEqual(after2.session, before2.session, 'a new recording');
    assert.deepEqual(after2.sources, before2.sources, 'with the same sources');
    assert.equal(after2.discarded, before2.discarded + 1, 'the last one discarded');
    assert.equal(await phaseNow(), 'recording');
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
