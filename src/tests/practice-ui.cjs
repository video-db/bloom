// Practice mode, on the real engine with a fake recorder and the sample engine's coach
// (helpers/sample-practice.cjs): the switch, goal and presets in the panel, a tip beside the
// floating control, the coach in the panel, the Feedback tab and its quieter states, and the
// Settings section. The fixture's clock is moved on to reach the coach's tips at 0:20 and
// 0:40. Usage: node src/tests/practice-ui.cjs [light|dark]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence =
  process.env.RECORD_MD_UI_EVIDENCE || path.join(root, '.context/practice-ui');
fs.mkdirSync(evidence, { recursive: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const theme = process.argv[2] || 'light';
  setTimeout(() => {
    console.error('Practice walkthrough timed out.');
    process.exit(2);
  }, 240000).unref();
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      '-r',
      path.join(__dirname, 'helpers/sample-practice.cjs'),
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
  const shot = (page, name, options = {}) =>
    page.screenshot({ path: path.join(evidence, `${theme}-${name}.png`), ...options });
  async function windowFor(surface) {
    for (let i = 0; i < 200; i++) {
      const page = app.windows().find((p) => p.url().includes(`surface=${surface}`));
      if (page) {
        page.setDefaultTimeout(30000);
        await page.emulateMedia({ colorScheme: theme });
        return page;
      }
      await pause(50);
    }
    throw new Error(`Missing ${surface} window`);
  }
  const state = () => app.evaluate(() => global.__bloom.getEngine().getState());
  async function until(test, what, tries = 400) {
    for (let i = 0; i < tries; i++) {
      if (test(await state())) return;
      await pause(100);
    }
    const last = await state();
    throw new Error(
      `Timed out waiting for ${what}: ${last.phase} ${last.elapsed} ${JSON.stringify(last.coach)?.slice(0, 300)}`,
    );
  }
  const visible = (surface) =>
    app.evaluate(
      ({ BrowserWindow }, name) =>
        !!BrowserWindow.getAllWindows().find(
          (w) => w.webContents.getURL().includes(`surface=${name}`) && w.isVisible(),
        ),
      surface,
    );
  // The fixture's clock: the recording's time moves on at the engine's next tick.
  const advance = (seconds) =>
    app.evaluate((_, ms) => global.__bloom.getFixture().advance(ms), seconds * 1000);
  const showPanel = () => app.evaluate(() => global.__bloom.showPanel());
  const hidePanel = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes('surface=panel'))
        ?.hide(),
    );
  try {
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('signIn', { key: 'k' });
      await engine.whenIdle();
      engine.command('refreshWindows');
      await engine.whenIdle();
      // A single window, so the control and its tips may be on screen.
      engine.command('chooseWindow', { id: 'window:a' });
      global.__bloom.showPanel();
    });
    const panel = await windowFor('panel');
    // Setup is done, so the panel may be shown (preferences start empty in a fresh run).
    await panel.evaluate(() =>
      window.bloom.ui('set-pref', { key: 'onboardingComplete', value: true }),
    );
    await showPanel();

    // 1. Before recording: off by default, one switch, then the goal and its presets.
    await panel.getByRole('button', { name: 'AI Assist mode' }).waitFor();
    assert.equal(await panel.locator('[data-practice-goal]').count(), 0, 'no goal while off');
    await panel.getByRole('button', { name: 'AI Assist mode' }).click();
    await panel.getByLabel('Your goal').waitFor();
    assert.equal((await state()).practice.on, true);
    await panel.getByRole('button', { name: 'Pitch', exact: true }).click();
    await until((s) => s.practice.goal.startsWith('2-minute pitch'), 'the Pitch preset');
    await panel.getByRole('button', { name: 'YouTube intro', exact: true }).click();
    await until((s) => s.practice.goal.startsWith('60-second'), 'the YouTube preset');
    await panel.getByRole('button', { name: 'YouTube intro', exact: true, pressed: true }).waitFor();
    // Typed goals reach the engine as they are typed, and the field keeps them.
    const goal = panel.getByLabel('Your goal');
    await goal.fill('Draft');
    await until((s) => s.practice.goal === 'Draft', 'the typed goal');
    assert.equal(await goal.inputValue(), 'Draft');
    await panel.getByRole('button', { name: 'YouTube intro', exact: true }).click();
    await until((s) => s.practice.goal.startsWith('60-second'), 'the preset again');
    await panel.evaluate(() => document.fonts.ready);
    await pause(300);
    await shot(panel, '1-panel-before');

    console.log('1 before recording');
    // 2. On the recording bar: the Coach button, then a tip card with its readings.
    await panel.getByRole('button', { name: 'Record', exact: true }).click();
    await until((s) => s.phase === 'recording' && s.coach, 'a practice recording');
    const control = await windowFor('recorder');
    await control.getByRole('button', { name: 'AI Assist: listening' }).waitFor();
    await advance(3);
    await until((s) => s.coach.status === 'live', 'the coach to listen');
    await hidePanel();
    await advance(17);
    await until((s) => s.coach.tip, 'the first tip');
    const card = await windowFor('coach');
    await card.getByText('Slow down a little').waitFor();
    assert.equal(await visible('coach'), true);
    await card.getByText('Only you see this · not in the video').waitFor();
    await control.getByRole('button', { name: 'AI Assist: mute tips for this recording' }).waitFor();
    await pause(1200);
    await shot(card, '2-tip-card', { omitBackground: true });
    // The card sits just above the bar, not halfway up its own window.
    const gap = await app.evaluate(({ BrowserWindow }) => {
      const find = (n) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(`surface=${n}`));
      return { coach: find('coach').getBounds(), bar: global.__bloom.barBounds() };
    });
    // The foot of what the card window shows: the tip and the readings under it.
    const cardBottom = await card.evaluate(() => document.querySelector('#root').lastElementChild.getBoundingClientRect().bottom);
    const between = gap.bar.y - (gap.coach.y + cardBottom);
    assert.ok(between >= 0 && between <= 16, `the card is ${between}px above the bar`);
    await shot(control, '2-control', { omitBackground: true });
    // Mute hides the card; turning tips back on and Show the last tip bring it back.
    await control.getByRole('button', { name: 'AI Assist: mute tips for this recording' }).click();
    await until((s) => s.coach.muted && !s.coach.tip, 'muted tips');
    assert.equal(await visible('coach'), false);
    await control.getByRole('button', { name: 'AI Assist: turn tips back on' }).click();
    await control.getByRole('button', { name: 'AI Assist: show the last tip' }).click();
    await until((s) => s.coach.tip && !s.coach.fresh, 'the last tip again');
    await card.getByText('Slow down a little').waitFor();
    assert.equal(await visible('coach'), true);
    await until((s) => !s.coach.tip, 'the tip to go by itself');
    await pause(300);
    assert.equal(await visible('coach'), false);

    console.log('2 on the recording bar');
    // 3. In the panel: no card on screen; a dot on the Coach button until the panel shows it.
    await panel.evaluate(() =>
      window.bloom.ui('set-pref', { key: 'practiceTips', value: 'panel' }),
    );
    await advance(21);
    await until((s) => s.coach.tip && s.coach.tips.length === 2, 'the second tip');
    await control.locator('.rb.coach.fresh').waitFor();
    assert.equal(await visible('coach'), false);
    await control.getByRole('button', { name: 'AI Assist: open the coach' }).waitFor();
    await pause(1200);
    await shot(control, '3-control-dot', { omitBackground: true });
    await showPanel();
    await panel.getByText('Longest pause').waitFor();
    await until((s) => !s.coach.fresh, 'the panel to clear the dot');
    await control.locator('.rb.coach:not(.fresh)').waitFor();
    assert.match(await panel.locator('.coach-checks').innerText(), /Hook in the first 10 seconds/);
    await pause(300);
    await shot(panel, '3-panel-coach');

    console.log('3 in the panel');
    // 4. Stop: the Feedback tab, pending and then ready, beside the other tabs.
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await until((s) => s.recordings.some((r) => r.feedback), 'a practice recording');
    await app.evaluate(() => global.__bloom.getFixture().recorder.finish());
    const id = (await state()).recordings.find((r) => r.practice).id;
    await app.evaluate((_, view) => global.__bloom.openMain(view), `recording/${id}`);
    const main = await windowFor('workspace');
    await main.getByRole('tab', { name: 'Feedback' }).click();
    if ((await state()).recordings.find((r) => r.id === id).feedback.status === 'pending') {
      await main.getByText('Going through this take against your goal…').waitFor();
      await shot(main, '4-feedback-pending');
    }
    await main.getByText(/of \d+ goals met/).waitFor();
    assert.deepEqual(await main.locator('.tab').allInnerTexts(), [
      'Summary',
      'Transcript',
      'Notes',
      'Feedback',
    ]);
    await main.locator('.tl-checks .tl-check').first().waitFor();
    await pause(500);
    await shot(main, '4-feedback');

    console.log('4 feedback');
    // 5. Settings: where tips appear, and what live transcription costs.
    await app.evaluate(() => global.__bloom.openMain('settings'));
    await main.getByRole('heading', { name: 'AI Assist mode' }).waitFor();
    await main.getByRole('button', { name: 'Beside the controls' }).click();
    assert.equal(
      await app.evaluate(() => global.__bloom.getPrefs().practiceTips),
      'control',
    );
    await main.getByRole('heading', { name: 'AI Assist mode' }).scrollIntoViewIfNeeded();
    await pause(300);
    await shot(main, '5-settings');
    await main.getByRole('button', { name: 'In the panel' }).click();

    // Another take with the same goal, recording the whole of the only display: tips would
    // be in the video, so there is no control and no card; the panel says why.
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('refreshSources');
      await engine.whenIdle();
      engine.command('setSource', { key: 'screen', value: 'display:1' });
      await engine.whenIdle();
      engine.practice.simulate('feedback-failed');
    });
    await app.evaluate((_, view) => global.__bloom.openMain(view), `recording/${id}`);
    await main.getByRole('tab', { name: 'Feedback' }).click();
    await main.getByRole('button', { name: 'Record another take' }).click();
    await until((s) => s.phase === 'recording' && s.coach, 'the next take');
    const next = await state();
    assert.equal(next.coach.status, 'hidden');
    assert.equal(next.coach.goal, next.recordings.find((r) => r.id === id).practice.goal);
    // (Whether the control shows depends on this Mac's displays; the card never does.)
    assert.equal(await visible('coach'), false);
    await showPanel();
    await panel.getByText(/Tips would be in the video/).waitFor();
    await pause(300);
    await shot(panel, '3-panel-hidden');
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await until(
      (s) => s.recordings.filter((r) => r.feedback?.status === 'failed').length === 1,
      'the failed feedback',
    );
    const failed = (await state()).recordings.find((r) => r.feedback?.status === 'failed');
    await app.evaluate((_, view) => global.__bloom.openMain(view), `recording/${failed.id}`);
    await main.getByRole('tab', { name: 'Feedback' }).click();
    await main.getByText('Feedback couldn’t be made for this take.').waitFor();
    await pause(300);
    await shot(main, '4-feedback-failed');

    assert.deepEqual(errors, []);
    console.log(`Practice walkthrough passed (${theme}). Screenshots in ${evidence}`);
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
