const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence =
  process.env.RECORD_MD_UI_EVIDENCE || path.join(root, '.context/app-ui');
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  const theme = process.argv[2] || 'light';
  // A hung window must fail the run, not stall it.
  setTimeout(() => {
    console.error('App walkthrough timed out.');
    process.exit(2);
  }, 150000).unref();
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
  // Electron now and then drops an evaluation's promise while a window is being opened
  // ("Resulting promise was garbage collected"); asking again is safe for a read.
  async function read(fn, arg) {
    for (let i = 0; ; i++) {
      try {
        return await app.evaluate(fn, arg);
      } catch (error) {
        if (i >= 3 || !/garbage collected/.test(String(error?.message))) throw error;
      }
    }
  }
  async function phase(value) {
    for (let i = 0; i < 100; i++) {
      if (
        (await read(() => global.__bloom.getEngine().getState().phase)) === value
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Expected phase ${value}`);
  }
  try {
    const onboarding = await windowFor('onboarding');
    const signedOutPanel = await windowFor('panel');
    await signedOutPanel
      .locator('[data-ui="open-onboarding"]')
      .waitFor({ state: 'attached' });
    assert.equal(
      await signedOutPanel
        .locator('input[type=password], form[data-form="sign-in"]')
        .count(),
      0,
    );
    assert.equal(
      await signedOutPanel
        .getByRole('button', { name: 'Record', exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(
      await signedOutPanel.locator('[data-ui="open-main"]').isDisabled(),
      true,
    );
    const locked = await app.evaluate(({ BrowserWindow, Menu }) => {
      global.__bloom.showPanel();
      global.__bloom.openMain('home');
      global.__bloom.openMain('settings');
      global.__bloom.toggleCapture();
      return {
        visible: BrowserWindow.getAllWindows()
          .filter((w) => w.isVisible())
          .map((w) => w.webContents.getURL()),
        menus: ['recordings', 'recording-controls', 'settings'].map(
          (id) => Menu.getApplicationMenu().getMenuItemById(id).enabled,
        ),
        phase: global.__bloom.getEngine().getState().phase,
      };
    });
    assert.equal(await app.evaluate(() => global.__bloom.hasTray()), false);
    assert.equal(locked.phase, 'idle');
    assert.deepEqual(locked.menus, [false, false, false]);
    assert.ok(
      locked.visible.every((url) => url.includes('surface=onboarding')),
    );
    assert.equal(
      app.windows().some((p) => p.url().includes('surface=workspace')),
      false,
    );
    await onboarding
      .getByRole('button', { name: 'Sign in with VideoDB', exact: true })
      .waitFor();
    assert.equal(await onboarding.getByText(/API key/).count(), 0);
    assert.equal(
      await onboarding
        .getByRole('button', { name: 'Next', exact: true })
        .count(),
      0,
    );
    await onboarding.evaluate(() => document.fonts.ready);
    // Let the native window finish its first paint before collecting visual evidence.
    await onboarding.waitForTimeout(1000);
    await onboarding.screenshot({
      path: path.join(evidence, `${theme}-connect.png`),
    });
    await app.evaluate(({ shell }) => {
      global.__originalOpenExternal = shell.openExternal;
      shell.openExternal = async (url) => {
        global.__openedKeyUrl = url;
      };
    });
    await onboarding
      .getByRole('button', {
        name: 'Create a VideoDB account (opens browser)',
        exact: true,
      })
      .click();
    assert.equal(
      await app.evaluate(() => global.__openedKeyUrl),
      'https://console.videodb.io/',
    );
    await app.evaluate(({ shell }) => {
      shell.openExternal = global.__originalOpenExternal;
    });
    // First run is covered in depth by onboarding-ui.cjs; here it only has to hand over.
    // The fixture's browser approves the sign-in at once.
    await onboarding
      .getByRole('button', { name: 'Sign in with VideoDB', exact: true })
      .click();
    await onboarding
      .getByRole('heading', { name: 'You’re in control.' })
      .waitFor();
    assert.equal(
      await onboarding
        .getByRole('button', { name: 'Next', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu().getMenuItemById('recordings').enabled,
      ),
      false,
    );
    assert.equal(
      await app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu().getMenuItemById('sign-out').enabled,
      ),
      true,
    );
    assert.equal(await app.evaluate(() => global.__bloom.hasTray()), false);
    await onboarding.screenshot({
      path: path.join(evidence, `${theme}-onboarding.png`),
    });
    await onboarding
      .getByRole('button', { name: 'Continue', exact: true })
      .click();
    await onboarding
      .getByRole('button', { name: 'Open Record.md', exact: true })
      .click();
    assert.equal(await app.evaluate(() => global.__bloom.hasTray()), true);
    const recorder = await windowFor('panel');
    const sourcesNow = () =>
      app.evaluate(() => global.__bloom.getEngine().getState().sources);

    // The tray is the approved icon row: no form controls, no refresh button, no title field.
    await recorder.getByRole('button', { name: 'Microphone', exact: true, pressed: true }).waitFor();
    assert.equal(await recorder.locator('select, input').count(), 0);
    assert.equal(await recorder.getByText('Refresh connection').count(), 0);
    assert.equal(await recorder.getByText('Recording title').count(), 0);
    assert.equal(
      await recorder.getByRole('button', { name: 'Open Home' }).count(),
      1,
    );
    assert.equal(
      await recorder.locator('[data-chooser]').count(),
      0,
      'no arrow without a choice',
    );
    await recorder.getByRole('button', { name: 'Microphone', exact: true, pressed: true }).click();
    await recorder.getByRole('button', { name: 'Microphone', exact: true, pressed: false }).waitFor();
    assert.equal((await sourcesNow()).mic, false);
    await recorder.getByRole('button', { name: 'Microphone', exact: true, pressed: false }).click();
    await recorder.getByRole('button', { name: 'System audio', exact: true, pressed: false }).click();
    await recorder.getByRole('button', { name: 'System audio', exact: true, pressed: true }).click();
    assert.deepEqual(
      [(await sourcesNow()).mic, (await sourcesNow()).systemAudio],
      [true, false],
    );
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-ready.png`),
    });

    // A second display adds an arrow beside its icon. The microphone has no chooser:
    // recording uses the Mac's default microphone.
    await app.evaluate(async () => {
      const fixture = global.__bloom.getFixture();
      const base = await fixture.recorder.channels();
      fixture.recorder.channels = async () => ({
        displays: [
          ...base.displays,
          { id: 'display:2', name: 'Studio Display' },
        ],
        mics: base.mics,
        systemAudio: base.systemAudio,
      });
      global.__bloom.showPanel();
    });
    await recorder
      .getByRole('button', { name: 'Choose what to record' })
      .waitFor();
    assert.equal(
      await recorder
        .getByRole('button', { name: 'Choose a microphone' })
        .count(),
      0,
    );
    // Choosing a single window: the same chooser as the recorder bar's, windows as rows.
    await recorder
      .getByRole('button', { name: 'Choose what to record' })
      .click();
    await recorder
      .getByRole('button', { name: 'Window', exact: true })
      .click();
    await recorder.locator('.rbp-window').nth(2).waitFor();
    assert.deepEqual(await recorder.locator('.rbp-window .rbp-meta b').allInnerTexts(), [
      'Google Chrome',
      'Google Chrome',
      'Figma',
    ]);
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-windows.png`),
    });
    await recorder.locator('.rbp-window', { hasText: 'Checkout flow' }).click();
    assert.match(
      await recorder.locator('.source-what').innerText(),
      /Window · Figma · Checkout flow/,
    );
    assert.equal((await sourcesNow()).window, 'window:c');
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-window-chosen.png`),
    });
    // If that window closes, Record.md says so and asks again; it never records the display instead.
    await app.evaluate(() => {
      const fake = global.__bloom.getFixture().recorder;
      fake.openWindows = fake.openWindows.filter((w) => w.id !== 'window:c');
    });
    await recorder.getByRole('button', { name: 'Record', exact: true }).click();
    await recorder
      .getByText('That window has closed. Choose what to record.')
      .waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.getEngine().getState().phase),
      'idle',
    );
    assert.equal((await sourcesNow()).window, '');
    await recorder
      .getByRole('button', { name: 'Choose what to record' })
      .click();
    await recorder
      .getByRole('button', { name: 'Screen', exact: true })
      .click();
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-displays.png`),
    });
    await recorder.locator('[data-pick=screen][data-id="display:2"]').click();
    assert.equal((await sourcesNow()).screen, 'display:2');
    await recorder
      .getByRole('button', { name: 'Choose what to record' })
      .click();
    await recorder.keyboard.press('Escape');
    assert.equal(
      await recorder.locator('.display-choices').count(),
      0,
      'Escape closes it',
    );

    await recorder.locator('[data-command=start]').click();
    await phase('recording');
    // Recording: the state is in the header, a typed note becomes a mark. A sound source
    // that is being recorded can be muted and brought back; the choice of sources is locked.
    await recorder.locator('.ph .timer').waitFor();
    await recorder.getByRole('button', { name: 'Mute microphone' }).click();
    await recorder.getByRole('button', { name: 'Unmute microphone' }).click();
    await recorder.getByRole('button', { name: 'Mute microphone' }).waitFor();
    assert.deepEqual(
      await app.evaluate(() =>
        global.__bloom
          .getFixture()
          .calls.filter(
            ([name, tracks]) =>
              ['pause', 'resume'].includes(name) &&
              JSON.stringify(tracks) === '["mic"]',
          )
          .map(([name]) => name),
      ),
      ['pause', 'resume'],
    );
    await recorder.getByLabel('Note this moment').fill('First point');
    await recorder.getByLabel('Note this moment').press('Enter');
    await recorder.locator('.tray-marks').getByText('First point').waitFor();
    assert.equal(
      await recorder.getByLabel('Note this moment').inputValue(),
      '',
      'the note became a mark',
    );
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-recording.png`),
    });
    await recorder.getByRole('button', { name: 'Pause', exact: true }).click();
    await phase('paused');
    await recorder.getByText('Nothing is being captured.').waitFor();
    assert.equal(await recorder.locator('.ph.warn').count(), 1);
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-paused.png`),
    });
    await recorder.getByRole('button', { name: 'Resume', exact: true }).click();
    await phase('recording');
    await recorder
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await phase('saving');
    // The file is on this Mac: the recording shows as a card being processed, and the next
    // recording can start straight away. Nothing says upload or retry.
    await recorder.locator('.tray-card', { hasText: 'Processing' }).waitFor();
    assert.equal(
      await recorder
        .getByRole('button', { name: 'Record', exact: true })
        .isEnabled(),
      true,
    );
    assert.equal(await recorder.locator('.ph.warn').count(), 0);
    assert.equal(
      await recorder
        .getByText(/upload|retry|awaiting_token|Still saving/i)
        .count(),
      0,
    );
    assert.equal(await recorder.locator('.stages').count(), 0);
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-processing.png`),
    });
    // While the file is sent: how far along, with a bar.
    await app.evaluate(() => {
      const { recorder: fake } = global.__bloom.getFixture();
      fake.emit('recording-progress', {
        sessionId: fake.active,
        recordingId: `job-${fake.active}`,
        progress: 0.43,
      });
    });
    await recorder.getByText(/Processing 43%/).waitFor();
    assert.equal(await recorder.getByRole('progressbar').count(), 1);
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-progress.png`),
    });
    // The corner card after Stop: the recording, how far processing is, Copy when ready.
    const cornerCard = await windowFor('card');
    await cornerCard.getByText('Processing 43%').waitFor();
    assert.equal(await cornerCard.getByRole('button', { name: 'Make', exact: true }).isDisabled(), true);
    await cornerCard.evaluate(() => document.fonts.ready);
    await cornerCard.locator('.cc').screenshot({
      path: path.join(evidence, `${theme}-add-card-processing.png`),
    });
    const cardBox = await app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find((x) =>
        x.webContents.getURL().includes('surface=card'),
      );
      // The fixture's display is not a real one, so the card is where the pointer is.
      const area = screen.getDisplayMatching(w.getBounds()).workArea;
      return {
        bounds: w.getBounds(),
        area,
        focusable: w.isFocusable(),
        onTop: w.isAlwaysOnTop(),
      };
    });
    assert.equal(cardBox.focusable, false);
    assert.equal(cardBox.onTop, true);
    assert.ok(cardBox.bounds.x < cardBox.area.x + 40, 'on the left');
    assert.ok(
      cardBox.bounds.y + cardBox.bounds.height > cardBox.area.y + cardBox.area.height - 40,
      'at the bottom',
    );
    await app.evaluate(({ clipboard }) => clipboard.writeText(''));
    await cornerCard.getByRole('button', { name: 'Copy when ready', exact: true }).click();
    await cornerCard.locator('button.wait.armed').waitFor();
    // The connection lets it down: it waits for a better one by itself, with nothing to
    // press, and Start stays free.
    await app.evaluate(() => {
      const { recorder: fake } = global.__bloom.getFixture();
      fake.emit('recording-relay-failed', {
        sessionId: fake.active,
        permanent: false,
      });
    });
    await phase('idle');
    await recorder
      .getByText('Waiting for a better connection', { exact: true })
      .waitFor();
    assert.equal(
      await recorder.getByRole('button', { name: /Recover|Try now/ }).count(),
      0,
    );
    assert.equal(
      await recorder
        .getByRole('button', { name: 'Record', exact: true })
        .isEnabled(),
      true,
    );
    assert.equal(await recorder.locator('.ph.warn').count(), 0);
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-waiting.png`),
    });
    // Record.md's own next try (here at once rather than after a minute).
    await app.evaluate(() => {
      const engine = global.__bloom.getEngine();
      const id = engine.getState().recordings[0].id;
      engine.command('retryRecording', { id });
    });
    await recorder.getByText(/Processing/).first().waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.getEngine().getState().result),
      null,
    );
    await read(() => global.__bloom.getFixture().recorder.finish());
    await phase('finished');
    assert.equal(await app.evaluate(() => global.__bloom.hasTray()), true);
    assert.equal(await recorder.getByText('Ready to play').count(), 1);
    assert.equal(
      await recorder.getByRole('button', { name: 'Record', exact: true }).count(),
      1,
      'the next recording is one click away',
    );
    await recorder.screenshot({
      path: path.join(evidence, `${theme}-tray-finished.png`),
    });
    // Ready: Copy when ready has copied the link by itself, and the button says so.
    await cornerCard.getByText('Ready to play').waitFor();
    await cornerCard.getByRole('button', { name: 'Link copied' }).waitFor();
    assert.equal(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      'https://player.example/video',
    );
    await cornerCard.locator('.cc').screenshot({
      path: path.join(evidence, `${theme}-add-card-copied.png`),
    });
    await cornerCard.getByRole('button', { name: 'Copy link', exact: true }).waitFor({ timeout: 5000 });
    await cornerCard.locator('.cc').screenshot({
      path: path.join(evidence, `${theme}-add-card-ready.png`),
    });
    assert.equal(await cornerCard.getByText(/upload|retry/i).count(), 0);
    await cornerCard.locator('.cc-more > summary').click();
    await cornerCard.getByRole('button', { name: 'Delete…' }).waitFor();
    await cornerCard.locator('.cc').screenshot({
      path: path.join(evidence, `${theme}-add-card-menu.png`),
    });
    await cornerCard.locator('.cc-more > summary').click();
    // Closed, it goes.
    await Promise.all([
      cornerCard.waitForEvent('close'),
      cornerCard.getByRole('button', { name: 'Close' }).click(),
    ]);
    assert.equal(await app.evaluate(() => global.__bloom.cardFor()), null);
    const panel = await windowFor('panel');
    await panel
      .getByRole('button', { name: 'Open recording', exact: true })
      .waitFor();
    await panel.screenshot({ path: path.join(evidence, `${theme}-panel.png`) });
    assert.equal(await panel.locator('input[type=password]').count(), 0);
    await panel.getByRole('button', { name: 'Copy link', exact: true }).click();
    await panel
      .getByRole('status')
      .filter({ hasText: 'Link copied.' })
      .waitFor();
    await panel
      .getByRole('button', { name: 'Open recording', exact: true })
      .click();
    const main = await windowFor('workspace');
    // A recording opens on its summary: a few sentences, key points and action items with times.
    await main.locator('#summary .points').first().waitFor();
    assert.deepEqual(await main.locator('.tab').allInnerTexts(), [
      'Summary',
      'Transcript',
      'Notes',
      'Turn into',
    ]);
    // The video is the main thing: wider than the reading column beside it, with its own
    // playbar, a timeline of the summary's chapters and the marks, and what is playing.
    const wide = (selector) =>
      main.locator(selector).evaluate((el) => el.getBoundingClientRect().width);
    assert.ok((await wide('.player')) > (await wide('.watch-read')) * 1.5);
    assert.deepEqual(
      await main
        .locator('.player-bar button')
        .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
      ['Play', 'Playback speed 1×', 'Full screen'],
    );
    assert.deepEqual(await main.locator('.tl-chapter').allInnerTexts(), [
      'First thought 0:00',
      'Second thought 0:04',
    ]);
    assert.match(
      await main.locator('.now-playing').innerText(),
      /Playing\s+Original/,
    );
    // A redraw (here, another tab) puts the same video element back, so playback carries on.
    await main
      .locator('[data-player]')
      .evaluate((el) => (el.dataset.kept = 'yes'));
    await main.getByRole('tab', { name: 'Notes' }).click();
    assert.equal(
      await main.locator('.player video').getAttribute('data-kept'),
      'yes',
    );
    // The timeline seek control is a slider: the arrow keys move through the recording.
    assert.equal(await main.locator('.tl-seek').getAttribute('role'), 'slider');
    assert.equal(
      await main.locator('.watch-text .mark-row').count(),
      await main.locator('.tl-mark').count(),
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-marks.png`),
    });
    await main.getByRole('tab', { name: 'Summary' }).click();
    // Ask AI beside Copy link: Ask Claude and Ask ChatGPT copy a request naming the recording
    // and open the chat empty; Copy for AI copies the recording as Markdown. A note says so.
    await app.evaluate(({ shell }) => {
      global.__opened = [];
      global.__realOpen = shell.openExternal;
      shell.openExternal = async (url) => global.__opened.push(url);
    });
    await main.locator('details.ask-ai > summary').click();
    await main.getByRole('button', { name: /Ask Claude/ }).waitFor();
    await main.screenshot({ path: path.join(evidence, `${theme}-add-ask-ai.png`) });
    await main.getByRole('button', { name: /Ask Claude/ }).click();
    await main.locator('.toast', { hasText: 'Request copied' }).waitFor();
    assert.equal(await main.locator('details.ask-ai[open]').count(), 0, 'the menu closes');
    const request = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(
      request,
      /^In VideoDB, open my Record\.md recording ".+" \(video video-\S+ in collection collection-1, recorded \d{4}-\d\d-\d\d\)\. Read its transcript, then $/,
    );
    await main.locator('details.ask-ai > summary').click();
    await main.getByRole('button', { name: /Ask ChatGPT/ }).click();
    await main.locator('details.ask-ai > summary').click();
    await main.getByRole('button', { name: /Copy for AI/ }).click();
    await main.locator('.toast', { hasText: 'Copied for AI' }).waitFor();
    await main.waitForTimeout(400); // the note's short entrance
    await main.screenshot({ path: path.join(evidence, `${theme}-add-copied-for-ai.png`) });
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(copied, /^# .+\n/);
    assert.match(copied, /## Summary\n\nA short walk through two thoughts\./);
    assert.match(copied, /## Transcript\n\n\[0:00\] Recorded words here\./);
    assert.match(copied, /Link: https:\/\/player\.example\/video/);
    assert.match(copied, /VideoDB: video video-\S+ in collection collection-1\n$/);
    assert.deepEqual(await app.evaluate(() => global.__opened), [
      'https://claude.ai/new',
      'https://chatgpt.com/',
    ]);
    await app.evaluate(({ shell }) => {
      shell.openExternal = global.__realOpen;
    });
    // Turn into: five choices; a bug report is written from what was said, kept, copied
    // whole as Markdown, and written again on Make another.
    await main.getByRole('tab', { name: 'Turn into' }).click();
    await main.getByText('Made from what was said. Uses VideoDB credits.').waitFor();
    assert.equal(await main.locator('.turn').count(), 5);
    assert.equal(await main.locator('.turn-into').getByText(/frame|picture|the screen/i).count(), 0);
    // The earlier note has gone, and the tab's underline has moved.
    await main.evaluate(() => document.querySelector('.toast')?.remove());
    await main.waitForTimeout(500);
    await main.screenshot({ path: path.join(evidence, `${theme}-add-turn-into.png`) });
    await main.locator('.turn', { hasText: 'Bug report' }).click();
    await main.locator('.doc h3', { hasText: 'Steps to reproduce' }).waitFor();
    assert.equal(await main.locator('.doc ol .ts').count(), 2);
    await main.waitForTimeout(300);
    await main.screenshot({ path: path.join(evidence, `${theme}-add-turn-bug.png`) });
    await main.getByRole('button', { name: 'Copy', exact: true }).click();
    await main.getByRole('button', { name: 'Copied', exact: true }).waitFor();
    const report = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(report, /^# .+\n\n\[Recording\]\(https:\/\/player\.example\/video\) · 0:10\n\n/);
    assert.match(report, /## Steps to reproduce/);
    const written = () =>
      app.evaluate(
        () => global.__bloom.getFixture().calls.filter(([name]) => name === 'generateText').length,
      );
    const before = await written();
    // Back to the list and in again: kept, so nothing is asked of VideoDB.
    await main.locator('[data-turn-back]').click();
    await main.locator('.turn', { hasText: 'Bug report' }).click();
    await main.locator('.doc h3', { hasText: 'Steps to reproduce' }).waitFor();
    assert.equal(await written(), before);
    await main.getByRole('button', { name: 'Make another', exact: true }).click();
    await main.locator('.doc h3', { hasText: 'Steps to reproduce' }).waitFor();
    assert.equal(await written(), before + 1);
    await main.locator('[data-turn-back]').click();
    await main.getByRole('tab', { name: 'Summary' }).click();
    // Copy for AI is in the ••• menu where Copy transcript was.
    await main.locator('.record-menu summary').click();
    assert.equal(await main.locator('.record-menu').getByText('Copy transcript').count(), 0);
    await main.locator('.record-menu').getByRole('button', { name: 'Copy for AI' }).waitFor();
    await main.locator('.record-menu summary').click();
    // Make: the same page as a light editor. The choices say what they do in numbers,
    // and the lanes under the timeline show it.
    await main.getByRole('button', { name: 'Make', exact: true }).click();
    await main.locator('.make-panel .recipe.on').waitFor();
    // The divider between the video and the column: dragged, it widens the column; Edit and
    // Agent keep their own widths; double-click puts it back.
    const panelWidth = () =>
      main
        .locator('.watch.make')
        .evaluate((el) => parseInt(getComputedStyle(el).gridTemplateColumns.split(' ').pop(), 10));
    await main.locator('[data-make-divider]').dblclick();
    assert.equal(await panelWidth(), 340);
    const bar = await main.locator('[data-make-divider]').boundingBox();
    await main.mouse.move(bar.x + bar.width / 2, bar.y + 200);
    await main.mouse.down();
    await main.mouse.move(bar.x + bar.width / 2 - 100, bar.y + 200, { steps: 5 });
    await main.mouse.up();
    assert.ok(Math.abs((await panelWidth()) - 440) <= 2, `edit width ${await panelWidth()}`);
    await main.locator('[data-make-divider]').hover();
    await main.screenshot({ path: path.join(evidence, `${theme}-make-wide.png`) });
    await main.getByRole('tab', { name: /Agent/ }).click();
    await main.locator('[data-make-divider="agent"]').dblclick();
    assert.equal(await panelWidth(), 340, 'the Agent keeps its own width');
    await main.getByRole('tab', { name: 'Edit' }).click();
    assert.ok(Math.abs((await panelWidth()) - 440) <= 2);
    await main.locator('[data-make-divider]').focus();
    await main.keyboard.press('ArrowRight');
    assert.ok(Math.abs((await panelWidth()) - 420) <= 2, 'the arrow keys move it too');
    await main.locator('[data-make-divider]').dblclick();
    assert.equal(await panelWidth(), 340);
    // Editing has the window: the header is in the title bar, the sidebar is icons.
    assert.equal(await main.locator('.sidebar.folded').count(), 1);
    assert.equal(await main.locator('.sidebar.folded .collections').count(), 0);
    assert.equal(await main.locator('.bar .bar-head h1').count(), 1);
    assert.equal(await main.locator('.page .watch-head').count(), 0);
    // Two recipes to start from, each two short lines; Walkthrough is chosen.
    assert.deepEqual(
      await main
        .locator('.recipe')
        .evaluateAll((els) =>
          els.map((el) => el.innerText.replace(/\s+/g, ' ').trim()),
        ),
      ['Walkthrough Tight, easy to follow', 'Just tidy Cuts only'],
    );
    assert.ok(
      (await main
        .locator('.recipe.on')
        .evaluate((el) => el.getBoundingClientRect().height)) < 64,
    );
    // The choices are sections; Cut is open and each closed one says what it will do.
    const sections = () =>
      main
        .locator('.sec-head')
        .evaluateAll((els) =>
          els.map((el) => [
            el.innerText.replace(/\s+/g, ' ').replace(/ [▸▾]$/, '').trim(),
            el.getAttribute('aria-expanded'),
          ]),
        );
    assert.deepEqual(await sections(), [
      ['Cut 2 silences · saves 0:06', 'true'],
      ['Captions Clean · bottom', 'false'],
      ['Look Off', 'false'],
      ['Focus Off', 'false'],
      ['Text Title · Chapters', 'false'],
    ]);
    const options = () =>
      main
        .locator('.opt-row')
        .evaluateAll((els) =>
          els.map((el) => [
            el.innerText.replace(/\s+/g, ' ').trim(),
            el.getAttribute('aria-checked'),
          ]),
        );
    assert.deepEqual(await options(), [
      ['Remove 2 silences Pauses with nothing said · saves 0:06', 'true'],
    ]);
    assert.match(
      await main.locator('.make-length').innerText(),
      /0:03\s+from 0:10/,
    );
    assert.equal(await main.locator('.tl-cut').count(), 2);
    assert.equal(await main.locator('.lane .cut-block.x').count(), 2);
    assert.equal(await main.locator('.lane i.t').count(), 1);
    // The lanes start where the timeline does, so a cut sits above its block.
    const left = (selector) =>
      main
        .locator(selector)
        .first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().left));
    assert.equal(await left('.tl-track'), await left('.lane'));
    await main.screenshot({ path: path.join(evidence, `${theme}-make.png`) });
    // A choice that is off empties its lane and the length says so.
    await main.getByRole('switch', { name: /Remove 2 silences/ }).click();
    assert.equal(await main.locator('.tl-cut').count(), 0);
    assert.match(
      await main.locator('.make-length').innerText(),
      /0:10\s+from 0:10/,
    );
    await main.getByRole('switch', { name: /Remove 2 silences/ }).click();
    // A cut on the lane opens its card; kept, it is an outline and the length grows.
    await main.locator('.lane .cut-block').first().click();
    assert.match(
      await main.locator('.cut-card').innerText(),
      /Silence · 0:01 to 0:03\s+Cut in this version/,
    );
    await main.screenshot({ path: path.join(evidence, `${theme}-make-cut.png`) });
    await main.getByRole('button', { name: 'Keep this one' }).click();
    assert.equal(await main.locator('.lane .cut-block.kept').count(), 1);
    assert.equal(await main.locator('.tl-cut').count(), 1);
    assert.match(
      await main.locator('.make-length').innerText(),
      /0:06\s+from 0:10/,
    );
    assert.match(await main.locator('.sec-head').first().innerText(), /1 silence/);
    await main.getByRole('button', { name: 'Cut it again' }).click();
    assert.equal(await main.locator('.lane .cut-block.kept').count(), 0);
    await main.locator('.lane .cut-block').first().click();
    assert.equal(await main.locator('.cut-card').count(), 0, 'clicked again, it closes');
    // Cut a stretch: at the playhead, or by dragging across the Cuts lane; it is a block
    // with its own card. Trim: the timeline's ends.
    await main.getByRole('button', { name: 'Cut at the playhead' }).click();
    assert.equal(await main.locator('.lane .span-block.m').count(), 1);
    assert.match(await main.locator('.cut-card').innerText(), /Your cut · 0:00 to 0:03/);
    await main.locator('[data-manual-remove]').click();
    assert.equal(await main.locator('.lane .span-block.m').count(), 0);
    // Between the silences, from 0:04 to 0:05.
    const cutsLane = await main.locator('.lane[data-lane-add="cut"]').boundingBox();
    await main.mouse.move(cutsLane.x + cutsLane.width * 0.4, cutsLane.y + cutsLane.height / 2);
    await main.mouse.down();
    await main.mouse.move(cutsLane.x + cutsLane.width * 0.5, cutsLane.y + cutsLane.height / 2, { steps: 4 });
    await main.mouse.up();
    assert.equal(await main.locator('.lane .span-block.m').count(), 1);
    const end = await main.locator('.tl-trim.r').boundingBox();
    await main.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
    await main.mouse.down();
    await main.mouse.move(end.x - cutsLane.width * 0.15, end.y + end.height / 2, { steps: 4 });
    await main.mouse.up();
    assert.match(
      await main.locator('.sec-head', { hasText: 'Cut' }).first().innerText(),
      /1 cut · trimmed/,
    );
    await main.screenshot({ path: path.join(evidence, `${theme}-make-trim.png`) });
    await main.getByRole('button', { name: 'Undo trim' }).click();
    // Taken out again, so the lengths below are the silences' alone.
    await main.locator('.lane .span-block.m').click();
    await main.locator('[data-manual-remove]').click();
    // Just tidy is cuts only: Captions and Text say Off, and a changed choice marks the
    // recipe as edited. Walkthrough puts every choice back.
    await main.getByRole('button', { name: /Just tidy/ }).click();
    assert.deepEqual(await sections(), [
      ['Cut 2 silences · saves 0:06', 'true'],
      ['Captions Off', 'false'],
      ['Look Off', 'false'],
      ['Focus Off', 'false'],
      ['Text Off', 'false'],
    ]);
    await main.getByRole('button', { name: /^Walkthrough/ }).click();
    await main.getByRole('button', { name: /^Captions/ }).click();
    assert.deepEqual(await options(), [
      ['Subtitles from what was said', 'true'],
    ]);
    await main.getByRole('switch', { name: /Subtitles/ }).click();
    assert.match(
      await main.locator('.recipe.on').innerText(),
      /Walkthrough · edited/,
    );
    await main.getByRole('switch', { name: /Subtitles/ }).click();
    // Six caption styles; the four that mark the word being said have a colour.
    assert.equal(await main.locator('.cap-style').count(), 6);
    assert.equal(await main.locator('[data-highlight]').count(), 0);
    await main.locator('[data-caption-style="karaoke"]').click();
    await main.locator('[data-caption-position="top"]').click();
    await main.locator('[data-highlight="green"]').click();
    assert.match(
      await main.locator('.sec-head', { hasText: 'Captions' }).innerText(),
      /Karaoke · top/,
    );
    // While paused the player shows the first words in that style, at the top.
    assert.equal(await main.locator('.cap-preview.top .cap.karaoke').count(), 1);
    await main.screenshot({
      path: path.join(evidence, `${theme}-make-captions.png`),
    });
    await main.getByRole('button', { name: /^Text/ }).click();
    assert.deepEqual(await options(), [
      ['Title Words at the start', 'true'],
      ['End card Closing words after the recording', 'false'],
      ['Chapters 2 chapters, in the player', 'true'],
    ]);
    // The title has three styles. The chosen one is drawn over the picture at the start,
    // and a card says in the length that it adds time.
    assert.deepEqual(
      await main.locator('.title-styles button').allInnerTexts(),
      ['Over video', 'Opening card', 'Lower third'],
    );
    // Each style is a small picture with its name, and no name spills out of its tile.
    assert.equal(
      await main
        .locator('.title-style')
        .evaluateAll((els) =>
          els.every((el) => el.scrollWidth <= el.clientWidth),
        ),
      true,
    );
    // The field's text is no larger than the row's own name.
    assert.ok(
      (await main
        .getByLabel('Title text')
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) <=
        (await main
          .locator('[data-choice="title"]')
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))),
    );
    assert.equal(await main.locator('.title-preview.over').count(), 1);
    await main.getByRole('button', { name: 'Lower third' }).click();
    assert.equal(await main.locator('.title-preview.third').count(), 1);
    await main.getByRole('button', { name: 'Opening card' }).click();
    assert.equal(await main.locator('.title-preview.card').count(), 1);
    assert.equal(await main.locator('.lane i.t.card').count(), 1);
    assert.match(
      await main.locator('.make-length').innerText(),
      /0:06\s+from 0:10 · includes the opening card/,
    );
    await main.getByLabel('Title text').fill('Two thoughts');
    // An end card is off until asked for, and has its own words.
    await main.getByRole('switch', { name: 'End card' }).click();
    await main.getByLabel('End card text').fill('Thanks for watching');
    await main.getByRole('switch', { name: 'Chapters' }).click();
    await main.getByRole('switch', { name: 'Chapters' }).click();
    assert.match(
      await main.locator('.make-length').innerText(),
      /0:09\s+from 0:10 · includes the opening and end cards/,
    );
    assert.equal(await main.locator('.lane i.t.card').count(), 2);
    assert.equal(
      await main.getByLabel('End card text').inputValue(),
      'Thanks for watching',
      'typed words survive a redraw',
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-make-titles.png`),
    });
    // Look: a frame on a background, a crop drawn on the video, and a colour.
    await main.getByRole('button', { name: /^Look/ }).click();
    await main.getByRole('switch', { name: /Frame/ }).click();
    await main.getByRole('button', { name: 'Navy' }).click();
    assert.equal(await main.locator('.player.framed').count(), 1);
    await main.getByRole('button', { name: 'Crop…' }).click();
    const handle = await main.locator('.crop-handle.se').boundingBox();
    await main.mouse.move(handle.x + 6, handle.y + 6);
    await main.mouse.down();
    await main.mouse.move(handle.x - 60, handle.y - 30, { steps: 4 });
    await main.mouse.up();
    await main.screenshot({
      path: path.join(evidence, `${theme}-make-crop.png`),
    });
    await main.getByRole('button', { name: 'Done' }).click();
    assert.match(
      await main.locator('.sec-head', { hasText: 'Look' }).innerText(),
      /Framed · Navy · Cropped/,
    );
    assert.match(
      await main.locator('[data-player]').getAttribute('style'),
      /object-view-box: ?inset/,
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-make-look.png`),
    });
    // Focus: nothing yet, so the card says how. Zoom at the marks; draw a hidden box with
    // the Hide tool; click an empty spot on the Zoom lane; stretch a block on its lane.
    await main.getByRole('button', { name: /^Focus/ }).click();
    assert.equal(await main.locator('.focus-steps li').count(), 3);
    await main.locator('[data-focus-add="marks"]').click();
    const marked = await main.locator('.lane .span-block.z').count();
    assert.ok(marked >= 1, 'a zoom for each mark');
    assert.equal(await main.locator('.frow.on').count(), 1, 'the new zoom is open');
    assert.equal(await main.locator('.zoom-frame').count(), 1);
    await main.locator('[data-zoom-amount="2.5"]').click();
    const zoomFrame = await main.locator('.zoom-frame').boundingBox();
    await main.mouse.move(zoomFrame.x + zoomFrame.width / 2, zoomFrame.y + zoomFrame.height / 2);
    await main.mouse.down();
    await main.mouse.move(zoomFrame.x + zoomFrame.width / 2 + 60, zoomFrame.y + zoomFrame.height / 2 - 30, { steps: 4 });
    await main.mouse.up();
    // Esc puts a tool down.
    await main.locator('[data-focus-tool="zoom"]').click();
    assert.equal(await main.locator('.draw-area').count(), 1);
    await main.keyboard.press('Escape');
    assert.equal(await main.locator('.draw-area').count(), 0);
    // Hide: drag a box over the picture.
    await main.locator('[data-focus-tool="hide"]').click();
    const area = await main.locator('.draw-area').boundingBox();
    await main.mouse.move(area.x + area.width * 0.2, area.y + area.height * 0.2);
    await main.mouse.down();
    await main.mouse.move(area.x + area.width * 0.45, area.y + area.height * 0.35, { steps: 5 });
    await main.mouse.up();
    assert.equal(await main.locator('.lane .span-block.h').count(), 1);
    assert.equal(await main.locator('.hide-box').count(), 1);
    assert.equal(await main.locator('.draw-area').count(), 0, 'one box, then the tool is put down');
    // Stretch the hidden block by its right end.
    const edge = await main.locator('.span-block.h .span-edge.r').boundingBox();
    await main.mouse.move(edge.x + 2, edge.y + edge.height / 2);
    await main.mouse.down();
    await main.mouse.move(edge.x + 60, edge.y + edge.height / 2, { steps: 4 });
    await main.mouse.up();
    // A click on an empty spot of the Zoom lane adds one there.
    const zoomLane = await main.locator('.lane[data-lane-add="zoom"]').boundingBox();
    await main.mouse.click(zoomLane.x + zoomLane.width * 0.95, zoomLane.y + zoomLane.height / 2);
    assert.equal(await main.locator('.lane .span-block.z').count(), marked + 1);
    assert.match(
      await main.locator('.sec-head', { hasText: 'Focus' }).innerText(),
      new RegExp(`${marked + 1} zooms · 1 hidden`),
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-make-focus.png`),
    });
    await main.getByRole('button', { name: 'Make video' }).click();
    // The version is made: back in Watch with it playing, the original one click away.
    await main
      .locator('.now-playing .version.on', { hasText: 'Walkthrough' })
      .waitFor();
    // Watch has its sidebar and header back.
    assert.equal(await main.locator('.sidebar.folded').count(), 0);
    assert.equal(await main.locator('.page .watch-head').count(), 1);
    assert.deepEqual(
      await main
        .locator('.now-playing .version')
        .evaluateAll((els) =>
          els.map((el) => el.innerText.replace(/\s+/g, ' ').trim()),
        ),
      ['Original 0:10', 'Walkthrough 0:09 Ready'],
    );
    const asked = await app.evaluate(
      () =>
        global.__bloom
          .getFixture()
          .calls.find(([name]) => name === 'makeVersion')[1],
    );
    assert.equal(asked.title, 'Two thoughts');
    assert.equal(asked.titleStyle, 'card');
    assert.equal(asked.endText, 'Thanks for watching');
    assert.equal(asked.subtitles, true);
    assert.deepEqual(asked.captions, {
      style: 'karaoke',
      size: 'M',
      position: 'top',
      colour: 'green',
    });
    assert.equal(asked.look.frame, true);
    assert.ok(asked.zooms.length >= 1);
    assert.equal(asked.zooms[0].amount, 2.5);
    assert.notEqual(asked.zooms[0].x, 0.5, 'the dragged frame');
    assert.equal(asked.hides.length, 1);
    assert.ok(asked.hides[0].to - asked.hides[0].from > 0.5, 'stretched on its lane');
    assert.ok(asked.hides[0].box.left > 0.1, 'the drawn box');
    assert.equal(asked.look.background, 'navy');
    assert.ok(
      asked.look.crop.right > 0.1 && asked.look.crop.bottom > 0.1,
      'the drawn crop',
    );
    assert.equal(asked.ranges.length, 2);
    assert.match(
      await main.locator('[data-player-time]').innerText(),
      /\/ 0:09/,
      "the player and timeline are the version's",
    );
    // What a version is, in plain words for whoever opens it. Nowhere does the window
    // say where a recording or a version is kept.
    await main.locator('.versions-note summary').click();
    assert.match(
      await main.locator('.versions-note').innerText(),
      /A version is a new video made from this recording[\s\S]*The original is never changed/,
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-version.png`),
    });
    assert.doesNotMatch(
      await main.locator('body').innerText(),
      /this Mac|your Mac|the file\b/i,
    );
    // Copy link copies what is playing.
    await main
      .getByRole('button', { name: 'Copy link', exact: true })
      .first()
      .click();
    assert.match(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      /^https:\/\/player\.example\/version-/,
    );
    await main.getByRole('button', { name: 'Original' }).click();
    assert.match(
      await main.locator('[data-player-time]').innerText(),
      /\/ 0:10/,
    );
    // Removing a version says what goes and what stays, and leaves the original.
    await main.getByRole('button', { name: /Walkthrough/ }).click();
    await main.locator('.version-menu summary').click();
    await main.getByRole('button', { name: 'Remove version…' }).click();
    assert.match(
      await main.locator('dialog').innerText(),
      /original recording is not affected[\s\S]*keeps working/,
    );
    await main
      .locator('dialog')
      .getByRole('button', { name: 'Remove' })
      .click();
    await main
      .locator('.now-playing .version.on', { hasText: 'Original' })
      .waitFor();
    assert.equal(await main.locator('.now-playing .version').count(), 1);
    assert.match(
      await main.locator('#summary').innerText(),
      /A short walk through two thoughts\./,
    );
    assert.deepEqual(await main.locator('#summary .ts').allInnerTexts(), [
      '0:00',
      '0:04',
    ]);
    await main.screenshot({
      path: path.join(evidence, `${theme}-summary.png`),
    });
    // Re-record from here: a take from the playhead, recorded with the same sources; the
    // panel says where it starts; once joined, Make shows it on a Takes row.
    await main.getByRole('button', { name: 'Make', exact: true }).click();
    await main.locator('.focus-tools [data-take-record]').waitFor();
    await main.locator('.focus-tools [data-take-record]').click();
    await phase('recording');
    await app.evaluate(() => global.__bloom.showPanel());
    await recorder.locator('.take-cue').waitFor();
    // From where the video was paused, with the words said before it to pick up from.
    assert.match(
      await recorder.locator('.take-cue').innerText(),
      /Take · from 0:09[\s\S]*You last said “…Recorded words here\./,
    );
    await recorder.screenshot({ path: path.join(evidence, `${theme}-tray-take.png`) });
    await read(() => global.__bloom.getEngine().command('stop'));
    await read(() => global.__bloom.getFixture().recorder.finish());
    await main.locator('.lane i.take.new').waitFor();
    assert.match(
      await main.locator('.take-card').innerText(),
      /Take · from 0:09[\s\S]*Replaces 0:09–0:10/,
    );
    // The take is part of its recording, not one of its own.
    assert.equal(
      await app.evaluate(() =>
        global.__bloom.getEngine().getState().recordings.filter((r) => r.takeOf).length,
      ),
      1,
    );
    await main.screenshot({ path: path.join(evidence, `${theme}-make-take.png`) });
    await main.getByRole('button', { name: 'Use the original' }).click();
    await main.locator('.take-card').waitFor({ state: 'detached' });
    // The Agent: a suggestion becomes a plan of changes; one is left out; the rest apply in
    // one step and undo in one step.
    await main.getByRole('tab', { name: /Agent/ }).click();
    assert.equal(await main.locator('.prompt-list button').count(), 4);
    await main.screenshot({ path: path.join(evidence, `${theme}-agent-ask.png`) });
    await main.locator('[data-agent-input]').fill('Tighten it and zoom on the second thought');
    await main.keyboard.press('Enter');
    await main.locator('.plan .prows').waitFor();
    const planRows = await main
      .locator('.prow .chg-text b')
      .allInnerTexts();
    assert.ok(planRows.some((t) => /^Cut 0:01–0:03/.test(t)), planRows.join(' | '));
    assert.ok(planRows.some((t) => /^Captions: Karaoke · bottom/.test(t)));
    assert.ok(planRows.some((t) => /^Zoom /.test(t)));
    assert.equal(await main.locator('.lane i.proposed').count(), 2, 'the cut and the zoom, dashed');
    await main.screenshot({ path: path.join(evidence, `${theme}-agent-plan.png`) });
    await main.locator('.prow').filter({ hasText: 'Zoom' }).locator('[data-agent-skip]').click();
    assert.equal(await main.locator('.prow.left-out').count(), 1);
    const zoomsBefore = await main.locator('.lane .span-block.z').count();
    await main.locator('[data-agent-apply]').click();
    await main.locator('.applied').waitFor();
    assert.equal(await main.locator('.lane .span-block.z').count(), zoomsBefore, 'the zoom was left out');
    await main.getByRole('tab', { name: 'Edit' }).click();
    assert.match(
      await main.locator('.sec-head', { hasText: 'Captions' }).innerText(),
      /Karaoke · bottom/,
    );
    const cutsAfter = await main.locator('.lane .span-block.m').count();
    assert.ok(cutsAfter >= 1, 'the cut is a block of its own');
    await main.getByRole('tab', { name: /Agent/ }).click();
    await main.locator('[data-agent-undo]').click();
    assert.equal(await main.locator('.lane .span-block.m').count(), cutsAfter - 1);
    await main.getByRole('tab', { name: 'Edit' }).click();
    await main.getByRole('button', { name: 'Watch', exact: true }).click();
    await main.getByRole('tab', { name: 'Transcript' }).click();
    await main.locator('.para').first().waitFor();
    // The transcript reads as paragraphs, each starting with its time.
    assert.equal(await main.locator('#transcript .para').count(), 2);
    assert.deepEqual(await main.locator('#transcript .ts').allInnerTexts(), [
      '0:00',
      '0:04',
    ]);
    assert.match(
      await main.locator('#transcript .para').first().innerText(),
      /Recorded words here\.$/,
    );
    assert.equal(
      await main.getByRole('button', { name: 'Edit', exact: true }).count(),
      0,
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-workspace.png`),
    });
    // The approved main window: one primary action, the rest under a menu, no form-era controls.
    assert.equal(
      await main
        .getByRole('button', { name: 'Copy link', exact: true })
        .count(),
      1,
    );
    assert.equal(await main.getByText('Refresh playback').count(), 0);
    assert.equal(
      await main.getByRole('button', { name: 'Refresh', exact: true }).count(),
      0,
    );
    assert.equal(
      await main.getByRole('button', { name: 'Recording controls' }).count(),
      0,
    );
    // The recorder bar's controls are docked in the title bar; New recording has gone.
    assert.equal(
      await main
        .getByRole('button', { name: 'New recording', exact: true })
        .count(),
      0,
    );
    assert.equal(await main.locator('header.bar .rb-dock .rbar').count(), 1);
    // The app shell: places in the sidebar, no recording list beside the page.
    assert.deepEqual(
      await main
        .locator('.sidebar .place > span:first-of-type')
        .allInnerTexts(),
      ['Home', 'Recordings', 'Collections', 'Search'],
    );
    // Collections are a place: the sidebar lists none of them.
    assert.equal(await main.locator('.sidebar [data-collection]').count(), 0);
    assert.deepEqual(
      await main
        .locator('.sidebar .place')
        .evaluateAll((els) => els.map((el) => el.offsetHeight)),
      [32, 32, 32, 32],
    );
    assert.match(
      await main.locator('.balance').innerText(),
      /Credits\s*316\.28/,
    );
    await main
      .locator('.sidebar-footer')
      .screenshot({ path: path.join(evidence, `${theme}-credits.png`) });
    assert.equal(
      await main
        .locator('.sidebar [aria-current=page]')
        .innerText()
        .then((t) => /Recordings/.test(t)),
      true,
      'an open recording belongs to Recordings',
    );
    assert.equal(
      await main.locator('.record-row, .browser, [data-query]').count(),
      0,
    );
    await main.getByRole('button', { name: 'Home', exact: true }).click();
    // Home has no heading and no second recorder: the latest recordings as tiles.
    await main.locator('.home .tile').first().waitFor();
    assert.equal(await main.locator('.view h1').count(), 0);
    assert.equal(await main.locator('.view .stat, .view .rbar').count(), 0);
    assert.equal(await main.locator('.home .tile').count(), 1);
    // The take was stopped with the main window open behind another app (an automated run
    // never has it in front): the bar stays out, where the person is. Minimised, the window
    // leaves it out; restored, it docks again, and while the window is open the floating bar
    // gives way.
    const barUp = () => app.evaluate(() => global.__bloom.barShowing());
    const until = async (want) => {
      for (let i = 0; i < 60 && (await barUp()) !== want; i++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      return barUp();
    };
    assert.equal(await until(true), true, 'stopped behind another app: the bar stays out');
    const mainWindow = (call) =>
      app.evaluate(({ BrowserWindow }, how) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('surface=workspace'));
        w[how]();
      }, call);
    await mainWindow('minimize');
    // The bar is out already: wait for the window to be minimised and that to be reported.
    for (
      let i = 0;
      i < 60 &&
      !(await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((x) => x.webContents.getURL().includes('surface=workspace'))
          .isMinimized(),
      ));
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await until(true), true, 'minimised: the bar floats');
    await mainWindow('restore');
    assert.equal(await until(false), false, 'restored: docked again');
    assert.equal(await main.locator('.bar .bar-search').count(), 1);
    await main.screenshot({ path: path.join(evidence, `${theme}-home.png`) });
    await main.locator('.sidebar .place', { hasText: 'Recordings' }).click();
    await main
      .getByRole('heading', { name: 'Recordings', exact: true })
      .waitFor();
    assert.equal(
      await main
        .locator('.tile small')
        .first()
        .innerText()
        .then((t) => /Ready/.test(t)),
      false,
    );
    // In date order the tiles are grouped as Finder names them.
    assert.deepEqual(await main.locator('.tile-group .label').allInnerTexts(), [
      'Today',
    ]);
    // Filter and sort sit behind one icon, with the same options as before.
    const browse = async (name) => {
      await main.locator('.browse-menu summary').click();
      await main.getByRole('menuitemradio', { name, exact: true }).click();
    };
    // A recording discarded from the recorder bar is not among them, nor in the sidebar's
    // count; Discarded has it, with Restore, which puts it back.
    const tilesShown = await main.locator('.tile').count();
    const recordingsPlace = main.locator('.sidebar .place', { hasText: 'Recordings' });
    const counted = await recordingsPlace.innerText();
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('start');
      await engine.whenIdle();
      const session = engine.getState().sessionId;
      engine.command('discardRecording');
      await engine.whenIdle();
      global.__bloom.getFixture().recorder.finish(session);
    });
    await phase('idle');
    for (let i = 0; i < 40; i++) {
      const done = await app.evaluate(() =>
        global.__bloom.getEngine().getState().recordings.some((r) => r.discardedAt && r.status === 'ready'),
      );
      if (done) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await main.getByRole('heading', { name: 'Recordings', exact: true }).waitFor();
    assert.equal(await main.locator('.tile').count(), tilesShown, 'a discarded recording is not shown');
    assert.equal(await recordingsPlace.innerText(), counted, 'nor counted');
    await browse('Discarded');
    const binned = main.locator('.tile.discarded');
    await binned.waitFor();
    assert.equal(await binned.count(), 1);
    assert.match(await binned.locator('small').innerText(), /7 days left$/);
    assert.equal(await main.locator('.browse-dot').count(), 1, 'a filter is on');
    await main.screenshot({ path: path.join(evidence, `${theme}-recordings-discarded.png`) });
    await binned.getByRole('button', { name: 'Restore', exact: true }).click();
    await main.getByText('Nothing discarded', { exact: true }).waitFor();
    await main.screenshot({ path: path.join(evidence, `${theme}-recordings-discarded-empty.png`) });
    await browse('All');
    for (let i = 0; i < 40 && (await main.locator('.tile').count()) === tilesShown; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await main.locator('.tile').count(), tilesShown + 1, 'restored');
    await main.locator('.browse-menu summary').click();
    assert.deepEqual(
      await main
        .locator('.browse-menu [role=menuitemradio]')
        .evaluateAll((els) =>
          els.map((el) => [
            el.innerText.trim(),
            el.getAttribute('aria-checked'),
          ]),
        ),
      [
        ['All', 'true'],
        ['Processing', 'false'],
        ['Needs attention', 'false'],
        ['Discarded', 'false'],
        ['Newest', 'true'],
        ['Oldest', 'false'],
        ['A–Z', 'false'],
        ['Longest', 'false'],
      ],
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-recordings-menu.png`),
    });
    await main.getByRole('menuitemradio', { name: 'A–Z', exact: true }).click();
    assert.equal(
      await main.locator('.tile-group').count(),
      0,
      'no date groups',
    );
    await browse('Newest');
    await browse('Processing');
    await main.getByText('Nothing here', { exact: true }).waitFor();
    assert.equal(
      await main.locator('.browse-dot').count(),
      1,
      'a filter is on',
    );
    await browse('All');
    assert.equal(await main.locator('.browse-dot').count(), 0);
    await main.screenshot({
      path: path.join(evidence, `${theme}-recordings.png`),
    });
    await main.route('https://images.example/shelf-1.svg', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#557080"/></svg>',
      }),
    );
    // Collections opens a page of the account's collections, Record.md's own first.
    await main.locator('.sidebar .place', { hasText: 'Collections' }).click();
    await main.getByRole('heading', { name: 'Collections', exact: true }).waitFor();
    const cards = await main.locator('.collection-card b').allInnerTexts();
    assert.deepEqual(cards.slice(0, 2), ['Record.md Recordings', 'Product reviews']);
    assert.equal(cards.length, 32);
    await main.screenshot({ path: path.join(evidence, `${theme}-collections.png`) });
    // Another collection opens read-only: its videos can be played and read, not changed.
    await main.locator('.collection-card', { hasText: 'Product reviews' }).click();
    await main
      .getByRole('heading', { name: 'Product reviews', exact: true })
      .waitFor();
    await main.locator('.tile').nth(1).waitFor();
    assert.equal(await main.locator('.tile').count(), 2);
    await main.waitForFunction(
      () => document.querySelector('.tile .shot img')?.naturalWidth > 0,
    );
    await main.waitForFunction(
      () => !document.querySelector('.tile:nth-child(2) .shot img'),
    );
    assert.equal(await main.locator('.tile .shot').count(), 2);
    assert.equal(
      await main.locator('.sidebar .place.on > span:first-of-type').innerText(),
      'Collections',
      'Collections stays lit while a collection is browsed',
    );
    assert.equal(await main.locator('.collection-back .btn').count(), 1);
    await main.screenshot({
      path: path.join(evidence, `${theme}-collection.png`),
    });
    await main.locator('.tile', { hasText: 'Design critique' }).click();
    await main
      .getByRole('heading', { name: 'Design critique', exact: true })
      .waitFor();
    assert.equal(await main.locator('.record-menu').count(), 0);
    assert.equal(
      await main
        .getByRole('button', { name: 'Copy link', exact: true })
        .count(),
      1,
    );
    assert.match(await main.locator('.crumb').innerText(), /Product reviews/);
    await main.getByRole('button', { name: 'Copy link', exact: true }).click();
    await main
      .getByRole('status')
      .filter({ hasText: 'Link copied.' })
      .waitFor();
    // Exercise the native menu callbacks without depending on OS menu automation.
    await app.evaluate(({ Menu }) => {
      global.__originalMenuBuilder = Menu.buildFromTemplate;
      Menu.buildFromTemplate = (template) => ({
        popup() {
          global.__collectionMenu = template;
        },
      });
    });
    const chooseCollectionAction = async (label) => {
      await app.evaluate((_electron, label) => {
        global.__collectionMenu.find((item) => item.label === label).click();
      }, label);
    };
    // Back to the list: a collection is renamed and removed from its card.
    await main.locator('.sidebar .place', { hasText: 'Collections' }).click();
    await main.locator('.collection-card').first().waitFor();
    await main
      .locator('[data-collection="collection-2"]')
      .click({ button: 'right' });
    await chooseCollectionAction('Rename…');
    await main.getByRole('dialog').waitFor();
    await main.getByLabel('Collection name').fill('Reviewed demos');
    await main.screenshot({
      path: path.join(evidence, `${theme}-rename-collection.png`),
    });
    await main.getByRole('button', { name: 'Save', exact: true }).click();
    await main.locator('.collection-card', { hasText: 'Reviewed demos' }).waitFor();
    await main
      .locator('[data-collection="collection-2"]')
      .click({ button: 'right' });
    await chooseCollectionAction('Delete collection…');
    await main.getByRole('dialog').waitFor();
    await main.screenshot({
      path: path.join(evidence, `${theme}-delete-collection.png`),
    });
    await main.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(
      await main.locator('[data-collection="collection-2"]').count(),
      1,
    );
    await main
      .locator('[data-collection="collection-2"]')
      .click({ button: 'right' });
    await chooseCollectionAction('Delete collection…');
    await main
      .getByRole('button', { name: 'Delete collection', exact: true })
      .click();
    await main
      .locator('[data-collection="collection-2"]')
      .waitFor({ state: 'detached' });
    await app.evaluate(({ Menu }) => {
      Menu.buildFromTemplate = global.__originalMenuBuilder;
    });
    // Search finds a moment and opens its recording there.
    await main.locator('.sidebar .place', { hasText: 'Search' }).click();
    await main.getByRole('heading', { name: 'Search', exact: true }).waitFor();
    await main.getByLabel('Search what was said').fill('second thought');
    await main.getByLabel('Search what was said').press('Enter');
    await main.locator('.hit').first().waitFor();
    assert.equal(await main.locator('.hit').count(), 1);
    assert.equal(
      await main.getByLabel('Search what was said').inputValue(),
      'second thought',
    );
    await main.screenshot({ path: path.join(evidence, `${theme}-search.png`) });
    await main.locator('.hit').first().click();
    await main.locator('.para').first().waitFor();
    await main.locator('.sidebar .place', { hasText: 'Recordings' }).click();
    await main
      .getByRole('heading', { name: 'Recordings', exact: true })
      .waitFor();
    await main.locator('.tile').first().click();
    await main.locator('.para').first().waitFor();
    assert.equal(await main.locator('.watch .player').count(), 1);
    await main
      .getByRole('button', { name: 'Recordings', exact: true })
      .first()
      .waitFor();
    await main.locator('.record-menu summary').click();
    await main.getByRole('button', { name: 'Rename', exact: true }).click();
    await main
      .locator('dialog input[name=title]')
      .fill('Acknowledged recording');
    await main
      .locator('dialog')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    await main
      .getByRole('heading', { name: 'Acknowledged recording', exact: true })
      .waitFor();
    await main.getByRole('button', { name: 'Settings', exact: true }).click();
    await main
      .getByRole('heading', { name: 'Settings', exact: true })
      .waitFor();
    const micDefault = main.getByRole('switch', {
      name: 'Microphone on by default',
    });
    assert.equal(await micDefault.getAttribute('aria-checked'), 'true');
    await micDefault.click();
    await main
      .locator(
        '.tgl[aria-label="Microphone on by default"][aria-checked="false"]',
      )
      .waitFor();
    assert.equal(
      (await main.locator('.set .srow').count()) >= 10,
      true,
      'settings rows use the approved layout',
    );
    assert.equal(
      await main.locator('.set input, .set select').count(),
      0,
      'no bare form controls',
    );
    assert.equal(
      await app.evaluate(() => global.__bloom.getPrefs().defaultMic),
      false,
    );
    // Recording quality: 720p until changed, and the choice is kept.
    const quality = main.getByRole('group', { name: 'Recording quality' });
    assert.equal(
      await quality.getByRole('button', { name: '720p' }).getAttribute('aria-pressed'),
      'true',
    );
    await quality.getByRole('button', { name: '1080p' }).click();
    await quality.locator('button[aria-pressed="true"]', { hasText: '1080p' }).waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.getPrefs().recordingQuality),
      '1080p',
    );
    // What happens after Stop: Show the card until changed, then the choice is kept.
    const finish = main.getByRole('group', { name: 'When a recording finishes' });
    assert.equal(
      await finish.getByRole('button', { name: 'Show the card' }).getAttribute('aria-pressed'),
      'true',
    );
    await finish.scrollIntoViewIfNeeded();
    await main.screenshot({ path: path.join(evidence, `${theme}-add-settings-finish.png`) });
    await finish.getByRole('button', { name: 'Copy the link when ready' }).click();
    await finish
      .locator('button[aria-pressed="true"]', { hasText: 'Copy the link when ready' })
      .waitFor();
    assert.equal(await app.evaluate(() => global.__bloom.getPrefs().whenFinished), 'copy');
    await finish.getByRole('button', { name: 'Show the card' }).click();
    await finish.locator('button[aria-pressed="true"]', { hasText: 'Show the card' }).waitFor();
    // AI apps: Add opens VideoDB's page for the app in the browser; Copy command copies the
    // command shown. The menu's AI Apps… opens Settings there.
    await main.locator('.sidebar .place', { hasText: 'Home' }).click();
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('ai-apps').click(),
    );
    await main.getByRole('heading', { name: 'AI apps', exact: true }).waitFor();
    await main.waitForTimeout(300);
    const aiTop = await main
      .getByRole('heading', { name: 'AI apps', exact: true })
      .evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(aiTop >= 0 && aiTop < 200, `AI apps is brought into view (${aiTop})`);
    await main.screenshot({ path: path.join(evidence, `${theme}-add-settings-ai-apps.png`) });
    await app.evaluate(({ shell, clipboard }) => {
      global.__opened = [];
      global.__realOpen = shell.openExternal;
      shell.openExternal = async (url) => global.__opened.push(url);
      return clipboard.writeText('');
    });
    for (const app_ of ['Claude', 'ChatGPT', 'Cursor'])
      await main.getByRole('button', { name: `Add to ${app_}`, exact: true }).click();
    await main.waitForTimeout(200);
    const opened = await app.evaluate(() => global.__opened);
    assert.deepEqual(opened.slice(0, 2), [
      'https://videodb.io/claude?ref=record-md',
      'https://videodb.io/chatgpt?ref=record-md',
    ]);
    assert.match(opened[2], /^https:\/\/cursor\.com\/install-mcp\?name=videodb&config=/);
    await main
      .getByRole('button', { name: 'Copy the command for Claude Code', exact: true })
      .click();
    await main.getByText('Command copied', { exact: true }).waitFor();
    assert.equal(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      'claude mcp add --transport http --scope user videodb https://mcp.videodb.io/mcp',
    );
    await main.getByRole('button', { name: 'Copy the command for Codex', exact: true }).click();
    assert.equal(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      'codex mcp add videodb --url https://mcp.videodb.io/mcp',
    );
    await app.evaluate(({ shell }) => {
      shell.openExternal = global.__realOpen;
    });
    // Settings says nothing about where recordings are kept.
    assert.equal(await main.getByText('Where recordings go').count(), 0);
    assert.equal(await main.getByText(/on this (Mac|computer)/).count(), 0);
    assert.equal(
      await main.getByRole('heading', { name: 'Permissions' }).count(),
      1,
    );
    await main.screenshot({
      path: path.join(evidence, `${theme}-settings.png`),
    });
    // When a recording finishes › Open the recording: at Stop the main window opens on it,
    // with no card. › Copy the link when ready: no card, the link copied once it exists.
    const recordOnce = async () => {
      // Run after evaluate returns: what Stop sets off (a window opening) must not hold it.
      await read(() => {
        setTimeout(() => global.__bloom.getEngine().command('start'), 0);
      });
      await phase('recording');
      // Run after evaluate returns: what Stop sets off (a window opening) must not hold it.
      await read(() => {
        setTimeout(() => global.__bloom.getEngine().command('stop'), 0);
      });
      await phase('saving');
    };
    const newest = () =>
      read(() => {
        const s = global.__bloom.getEngine().getState();
        return s.recordings.find((r) => r.sessionId === s.sessionId)?.title;
      });
    await finish.getByRole('button', { name: 'Open the recording' }).click();
    await finish.locator('button[aria-pressed="true"]', { hasText: 'Open the recording' }).waitFor();
    await recordOnce();
    await main.getByRole('heading', { name: await newest(), exact: true }).waitFor();
    assert.equal(await read(() => global.__bloom.cardFor()), null);
    await read(() => global.__bloom.getFixture().recorder.finish());
    await phase('finished');
    await read(({ clipboard }) => clipboard.writeText(''));
    await main.getByRole('button', { name: 'Settings', exact: true }).click();
    await finish.getByRole('button', { name: 'Copy the link when ready' }).click();
    await finish
      .locator('button[aria-pressed="true"]', { hasText: 'Copy the link when ready' })
      .waitFor();
    await recordOnce();
    assert.equal(await read(({ clipboard }) => clipboard.readText()), '');
    await read(() => global.__bloom.getFixture().recorder.finish());
    await phase('finished');
    assert.equal(
      await read(({ clipboard }) => clipboard.readText()),
      'https://player.example/video',
    );
    assert.equal(await read(() => global.__bloom.cardFor()), null);
    assert.equal(
      app.windows().some((p) => !p.isClosed() && p.url().includes('surface=card')),
      false,
    );
    await Promise.all([
      main.waitForEvent('close'),
      main.getByRole('button', { name: 'Sign out', exact: true }).click(),
    ]);
    assert.equal(await app.evaluate(() => global.__bloom.hasTray()), false);
    const reconnect = await windowFor('onboarding');
    await reconnect
      .getByRole('button', { name: 'Sign in with VideoDB', exact: true })
      .waitFor();
    await app.evaluate(() => global.__bloom.openMain('home'));
    assert.equal(
      app.windows().some((p) => p.url().includes('surface=workspace')),
      false,
    );
    assert.equal(
      await app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu().getMenuItemById('recordings').enabled,
      ),
      false,
    );
    assert.deepEqual(errors, []);
    console.log(
      `App ${theme} walkthrough passes with fake recorder, no live API or screen capture.`,
    );
  } finally {
    await app
      .evaluate(() => global.__bloom.getEngine().dispose())
      .catch(() => {});
    await Promise.race([
      app.close(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    try {
      app.process().kill('SIGKILL');
    } catch {
      // already gone
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
