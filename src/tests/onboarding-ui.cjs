// Walks the first-run flow in the real app with a fake service and recorder: no live API,
// no screen capture, no microphone. Usage: node src/tests/onboarding-ui.cjs [light|dark]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence = path.resolve(
  process.env.RECORD_MD_UI_EVIDENCE || path.join(root, '.context/onboarding-ui'),
);
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  const theme = process.argv[2] || 'light';
  // A hung window must fail the run, not stall it.
  setTimeout(() => {
    console.error('Onboarding walkthrough timed out.');
    process.exit(2);
  }, 120000).unref();
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      path.join(root, 'src/main/index.js'),
      '--fixture',
      '--fresh',
      '--keep-open',
      `--${theme}`,
    ],
  });
  require('./helpers/style-snapshot').watchAll(app);
  const errors = [];
  app.on('window', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.route('https://**/*', (route) => route.abort());
  });
  const main = (fn, arg) => app.evaluate(fn, arg);
  const shot = (page, name) =>
    page.screenshot({ path: path.join(evidence, `${theme}-${name}.png`) });

  try {
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      page = app.windows().find((p) => p.url().includes('surface=onboarding'));
      if (!page) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert(page, 'onboarding window');
    await page.emulateMedia({ colorScheme: theme });
    // Closing first-run setup must not strand a running menu-bar app.
    for (const event of ['activate', 'second-instance']) {
      await page.getByRole('button', { name: 'Sign in with VideoDB', exact: true }).waitFor();
      await page.close();
      const reopened = app.waitForEvent('window');
      await main(({ app: electron }, event) => electron.emit(event), event);
      page = await reopened;
      await page.waitForURL(/surface=onboarding/);
      await page.getByRole('button', { name: 'Sign in with VideoDB', exact: true }).waitFor();
      assert.equal(
        await main(
          ({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().filter(
              (w) =>
                w.isVisible() &&
                w.webContents.getURL().includes('surface=onboarding'),
            ).length,
        ),
        1,
      );
    }
    const heading = (name) => page.getByRole('heading', { name });
    const button = (name) => page.getByRole('button', { name, exact: true });
    // The window never has OS focus under automation, so say when the person "comes back".
    const comeBack = () =>
      page.evaluate(() => window.dispatchEvent(new Event('focus')));

    // What macOS and VideoDB will answer, and what the app asked them for.
    await main(({ app: electron, shell }) => {
      const fixture = global.__bloom.getFixture();
      global.__asked = { opened: [], relaunched: 0 };
      shell.openExternal = async (url) => void global.__asked.opened.push(url);
      // Record.md reopens only as part of a quit that goes through, so the stand-in for
      // quitting is where a reopen is counted; then the run carries on.
      global.__quit = electron.quit;
      electron.quit = () => {
        if (global.__bloom.reopenAsked()) global.__asked.relaunched++;
        global.__bloom.stayOpen();
      };
      fixture.recorder.permission = {
        screen: false,
        mic: false,
        camera: false,
      };
      global.__channels = fixture.recorder.channels;
      // The fixture's browser approves at once; VideoDB's answer to the token is held here.
      global.__signIn = (answer) => {
        global.__answer = null;
        fixture.service.signInWithToken = () =>
          new Promise((resolve, reject) => {
            global.__answer = () =>
              answer === 'good'
                ? resolve({ scopeId: fixture.scopeId })
                : reject(
                    // The service reports failures by code, never as raw SDK errors.
                    answer === 'wrong'
                      ? Object.assign(new Error('synthetic'), { code: 'authentication', status: 401 })
                      : Object.assign(new Error('synthetic'), { code: 'unavailable' }),
                  );
          });
      };
    });

    // VideoDB answers once Record.md has asked it, a moment after the click.
    const answer = async () => {
      for (let i = 0; i < 100; i++) {
        if (await main(() => typeof global.__answer === 'function'))
          return main(() => global.__answer());
        await page.waitForTimeout(50);
      }
      throw new Error('Record.md never asked VideoDB about the sign-in');
    };

    // ---- 1 · Connect: ready, waiting in place, refused, no connection ----
    const signInButton = button('Sign in with VideoDB');
    await signInButton.waitFor();
    await page.evaluate(() => document.fonts.ready);
    // Sign in with VideoDB is the only way in: no key field and no word of one.
    assert.equal(await page.locator('input').count(), 0);
    assert.equal(await page.getByText(/API key/).count(), 0);
    // The two buttons are apart, not touching.
    const edges = (selector) =>
      page
        .locator(selector)
        .evaluate((el) => el.getBoundingClientRect().toJSON());
    assert.ok(
      (await edges('.setup-create')).top -
        (await edges('.setup-form .btn')).bottom >=
        10,
      'space between Sign in and Create account',
    );
    assert.equal(await button('Next').count(), 0);
    await page.waitForTimeout(600);
    await shot(page, '1-connect-ready');

    await main(() => global.__signIn('wrong'));
    await signInButton.click();
    await page.getByText('Waiting for your browser…').waitFor();
    assert.equal(
      await heading('Your work, ready to share.').isVisible(),
      true,
      'same page',
    );
    await shot(page, '1-connect-waiting');
    await answer();
    await page.getByText('Reconnect your VideoDB account and try again.').waitFor();
    await signInButton.waitFor();
    await shot(page, '1-connect-refused');

    await main(() => global.__signIn('offline'));
    await signInButton.click();
    await answer();
    await page.getByText('VideoDB could not complete the request.').waitFor();
    await button('Try again').waitFor();
    await shot(page, '1-connect-offline');

    // ---- an accepted sign-in moves on by itself; a recorder failure is not a sign-in failure ----
    await main(() => {
      global.__signIn('good');
      global.__bloom.getFixture().recorder.channels = async () => {
        throw new Error('capture binary missing');
      };
    });
    await button('Try again').click();
    await page.getByText('Waiting for your browser…').waitFor();
    await answer();
    await button('Connected').waitFor();
    await shot(page, '1-connect-connected');
    await heading('You’re in control.').waitFor({ timeout: 3000 });
    assert.equal(await main(() => global.__bloom.hasTray()), false);
    const alert = page.getByRole('alert');
    await alert.waitFor();
    assert(
      !(await alert.innerText()).includes('capture binary'),
      'no raw error text',
    );
    assert.equal(await button('Continue').isDisabled(), true);
    await shot(page, '2-recorder-failed');
    await main(() => {
      const fixture = global.__bloom.getFixture();
      fixture.recorder.channels = async () => {
        if (!fixture.recorder.permission.screen)
          return { displays: [], mics: [], systemAudio: [] };
        const channels = await global.__channels();
        channels.displays.push({ id: 'display:2', name: 'Studio Display' });
        return channels;
      };
    });
    await alert.getByRole('button', { name: 'Try again' }).click();
    // The recorder started this time: the warning goes, and nothing takes its place.
    await alert.waitFor({ state: 'detached' });
    assert.equal(await page.getByText('While you record').count(), 0);

    // ---- 2 · Permissions: ask, waiting, reopen, on; microphone turned down ----
    assert.equal(await button('Continue').isDisabled(), true);
    await shot(page, '2-permissions-ask');
    await button('Open Settings').click();
    await page.getByText('Waiting…').waitFor();
    assert(
      (await main(() => global.__asked.opened)).some((url) =>
        url.includes('Privacy_ScreenCapture'),
      ),
    );
    await shot(page, '2-permissions-waiting');
    await comeBack();
    await button('Reopen Record.md').waitFor();
    await shot(page, '2-permissions-reopen');
    await button('Reopen Record.md').click();
    assert.equal(await main(() => global.__asked.relaunched), 1);
    await main(() => {
      global.__bloom.getFixture().recorder.permission.screen = true;
    });
    await comeBack();
    await page.locator('.setup-row.on').first().waitFor();
    assert.equal(
      await page.getByText('This is what Record.md can see').count(),
      0,
      'no live view is promised when none can be shown',
    );
    assert.equal(await button('Check again').count(), 0);
    assert.equal(await button('Continue').isEnabled(), true);

    // macOS is still asking: the row waits for the answer, even if the window gets focus.
    await main(() => {
      global.__bloom.getFixture().recorder.permission.micDecided = false;
    });
    await button('Request access').click();
    await comeBack();
    await page.waitForTimeout(1200);
    await page.getByText('Answer the macOS question.').waitFor();
    assert.equal(
      await page.getByText('Off. You can record without it').count(),
      0,
    );
    // The answer arrives with no focus change; setup notices it by itself.
    await main(() => {
      global.__bloom.getFixture().recorder.permission.micDecided = true;
    });
    await page.getByText('Off. You can record without it').waitFor();
    await shot(page, '2-permissions-mic-off');
    assert.equal(
      await button('Continue').isEnabled(),
      true,
      'the microphone is optional',
    );
    await button('Continue').click();

    // ---- 3 · Ready, and the hand-off to the menu bar ----
    await heading('A click away.').waitFor();
    assert.equal(await main(() => global.__bloom.getPrefs().defaultMic), false);
    assert.equal(
      await main(() => global.__bloom.hasTray()),
      false,
      'no tray until setup ends',
    );
    await shot(page, '3-ready');
    await button('Back').click();
    await heading('You’re in control.').waitFor();
    await button('Continue').click();
    await Promise.all([
      page.waitForEvent('close'),
      button('Open Record.md').click(),
    ]);
    assert.equal(await main(() => global.__bloom.hasTray()), true);
    assert.equal(
      await main(() => global.__bloom.getPrefs().onboardingComplete),
      true,
    );
    // Setup hands over to the recorder bar; the panel stays in the menu bar.
    for (let i = 0; i < 40 && !(await main(() => global.__bloom.barShowing())); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await main(() => global.__bloom.barShowing()), true, 'the bar is on screen after setup');
    assert.equal(
      await main(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some(
          (w) => w.isVisible() && w.webContents.getURL().includes('surface=panel'),
        ),
      ),
      false,
      'the panel does not open by itself',
    );
    // Opened from the menu bar, the panel has the one hint until the first recording.
    await main(() => global.__bloom.showPanel());
    const panel = app.windows().find((p) => p.url().includes('surface=panel'));
    await panel.emulateMedia({ colorScheme: theme });
    await panel.getByText('Start your first recording here').waitFor();
    await panel.getByRole('button', { name: 'Choose what to record' }).click();
    await panel.locator('[data-pick=screen][data-id="display:2"]').click();
    assert.equal(
      await main(() => global.__bloom.getEngine().getState().sources.screen),
      'display:2',
    );
    await shot(panel, '4-panel-hint');
    await main(() => global.__bloom.getEngine().command('start'));
    await panel
      .getByText('Start your first recording here')
      .waitFor({ state: 'detached' });
    // Finish the fake recording so the app can quit without waiting on it.
    await main(async () => {
      const fixture = global.__bloom.getFixture();
      await fixture.command('stop');
      fixture.recorder.finish();
      await fixture.engine.whenIdle();
    });

    assert.deepEqual(errors, []);
    console.log(
      `Onboarding ${theme} walkthrough passes: Sign in with VideoDB in place, automatic advance, recorder failure kept separate, reopen, optional microphone, hand-off to the recorder bar, the panel's one hint.`,
    );
  } finally {
    await main(({ app: electron }) => {
      if (global.__quit) electron.quit = global.__quit;
      global.__bloom.getEngine().dispose();
    }).catch(() => {});
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
