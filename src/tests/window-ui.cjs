// Recording a single window, on the real engine with a fake recorder: the controls that
// appear while a window is being recorded. Usage: node src/tests/window-ui.cjs [light|dark]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(
  process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright',
);
const root = path.resolve(__dirname, '../..');
const evidence =
  process.env.RECORD_MD_UI_EVIDENCE || path.join(root, '.context/window-ui');
const cameraEvidence = path.join(root, '.context/camera-ui');
for (const folder of [evidence, cameraEvidence])
  fs.mkdirSync(folder, { recursive: true });

(async () => {
  const theme = process.argv[2] || 'light';
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      path.join(root, 'src/main/index.js'),
      '--fixture',
      '--fresh',
      '--skip-onboarding',
      '--keep-open',
      `--${theme}`,
      // A stand-in camera, so asking for one never opens the real one.
      '--use-fake-device-for-media-stream',
    ],
  });
  const errors = [];
  app.on('window', (page) =>
    page.on('pageerror', (error) => errors.push(error.message)),
  );
  try {
    await app.evaluate(async () => {
      const engine = global.__bloom.getEngine();
      engine.command('signIn', { key: 'k' });
      await engine.whenIdle();
      global.__bloom.finishSetup();
      engine.command('refreshWindows');
      await engine.whenIdle();
      engine.command('chooseWindow', { id: 'window:a' });
      global.__bloom.showPanel();
    });
    let panel;
    for (let i = 0; i < 100 && !panel; i++) {
      panel = app.windows().find((p) => p.url().includes('surface=panel'));
      if (!panel) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await panel.emulateMedia({ colorScheme: theme });
    const calls = () =>
      app.evaluate(() =>
        global.__bloom
          .getFixture()
          .calls.filter(([name]) =>
            ['switchWindow', 'setWindowEnabled'].includes(name),
          ),
      );
    // The camera: a picture that floats on screen, in three sizes and four shapes.
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: false }).click();
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: true }).waitFor();
    const cameraWindow = async () => {
      for (let i = 0; i < 100; i++) {
        const page = app
          .windows()
          .find((p) => !p.isClosed() && p.url().includes('surface=camera'));
        if (page) return page;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    let cam = await cameraWindow();
    await cam.locator('.cam-note').waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.floatingCameraShowing()),
      true,
    );
    assert.match(
      await panel.locator('.source-group').innerText(),
      /The camera is not part of a window recording\./,
    );
    // Each window may ask only for what it needs: the camera picture may have the camera,
    // and the tray panel may not. Asked for real, of a stand-in camera.
    const camera = (page) =>
      page.evaluate(async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: true,
          });
          stream.getTracks().forEach((track) => track.stop());
          return 'allowed';
        } catch (error) {
          return error.name;
        }
      });
    assert.equal(await camera(cam), 'allowed');
    assert.equal(await camera(panel), 'NotAllowedError');
    // Waits for something the main process does after a message, then checks it.
    const settles = async (read, wanted, why) => {
      let got;
      for (let i = 0; i < 40; i++) {
        got = await read();
        if (JSON.stringify(got) === JSON.stringify(wanted)) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.deepEqual(got, wanted, why);
    };
    const camSize = () =>
      cam.evaluate(() => [window.innerWidth, window.innerHeight]);
    await settles(camSize, [200, 200]);
    await cam.getByRole('button', { name: 'Large' }).dispatchEvent('click');
    await settles(camSize, [280, 280]);
    await cam.locator('.cam-sizes button.on[data-size="l"]').waitFor({
      state: 'attached',
    });
    // Where the picture is, and the part of its display it can sit on.
    const camBounds = () =>
      app.evaluate(({ BrowserWindow, screen }) => {
        const at = BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('surface=camera'))
          .getBounds();
        return { ...at, area: screen.getDisplayMatching(at).workArea };
      });
    const camAt = async () => {
      const { x, y } = await camBounds();
      return [x, y];
    };
    const corner = async () => {
      const { x, y, height } = await camBounds();
      return [x, y + height]; // bottom left
    };
    const { area } = await camBounds();
    const dragTo = async (x, y) => {
      const [fromX, fromY] = await camAt();
      await cam.evaluate((by) => window.bloom.ui('camera-drag', by), {
        dx: x - fromX,
        dy: y - fromY,
      });
    };
    const drop = () => cam.evaluate(() => window.bloom.ui('camera-drop'));
    // Dragged to a fraction left of the screen's edge: Electron refuses that position as
    // it stands (it rounds to negative zero), which used to stop the app with an error.
    const [, startY] = await camAt();
    await dragTo(area.x - 0.3, startY);
    await settles(camAt, [area.x, startY]);
    // Let go by an edge it settles a margin in from it; by two, in the corner; in the open
    // it stays where it was put.
    await drop();
    await settles(camAt, [area.x + 24, startY], 'left edge');
    await dragTo(area.x + area.width - 280 - 10, area.y + 30);
    await drop();
    await settles(
      camAt,
      [area.x + area.width - 280 - 24, area.y + 24],
      'top-right corner',
    );
    const open = [area.x + 300, area.y + 200];
    await dragTo(...open);
    await drop();
    await settles(camAt, open, 'in the open');
    assert.deepEqual(
      await app.evaluate(() => global.__bloom.getPrefs().camAt),
      { x: open[0], y: open[1] },
    );

    // Its ⋯ and a right-click open the recorder bar's camera list: the picture's window is
    // recorded, so it opens no menu of its own. The list holds the cameras, Camera off, and
    // the picture's shape, size and mirroring.
    await app.evaluate(({ Menu }) => {
      global.__systemMenus = 0;
      Menu.prototype.popup = () => (global.__systemMenus += 1);
    });
    await cam.getByRole('button', { name: 'Camera options' }).dispatchEvent('click');
    let bar;
    for (let i = 0; i < 100 && !bar; i++) {
      bar = app.windows().find((p) => p.url().includes('surface=recorder'));
      if (!bar) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await bar.emulateMedia({ colorScheme: theme });
    const list = bar.getByRole('dialog', { name: 'Camera' });
    await list.waitFor();
    assert.equal(await app.evaluate(() => global.__bloom.barShowing()), true, 'the bar comes up');
    const chosen = (group) =>
      list.getByRole('group', { name: group }).locator('button[aria-pressed="true"]').innerText();
    assert.equal(await chosen('Shape'), 'Circle');
    assert.equal(await chosen('Size'), 'Large');
    // Each shape: the window takes its size with the bottom-left corner kept, and the
    // controls show under the pointer.
    const kept = await corner();
    for (const [shape, label, box] of [
      ['rounded', 'Rounded', [280, 280]],
      ['wide', 'Wide', [280, 158]],
      ['circle', 'Circle', [280, 280]],
      ['tall', 'Tall', [210, 280]],
    ]) {
      await list.getByRole('group', { name: 'Shape' }).getByRole('button', { name: label }).click();
      await settles(camSize, box, label);
      await cam.locator(`.cam[data-shape="${shape}"]`).waitFor();
      assert.deepEqual(await corner(), kept, `${label} keeps its corner`);
      await cam.mouse.move(box[0] / 2, box[1] / 2);
      await settles(
        () =>
          cam
            .locator('.cam-controls')
            .evaluate((controls) => getComputedStyle(controls).opacity),
        '1',
        `${label} shows its controls under the pointer`,
      );
      await cam.screenshot({
        path: path.join(cameraEvidence, `${shape}-${theme}.png`),
        omitBackground: true,
      });
    }
    assert.equal(await chosen('Shape'), 'Tall', 'the list stays open and says what is chosen');
    await bar.screenshot({ path: path.join(cameraEvidence, `bar-list-${theme}.png`), omitBackground: true });
    // Mirrored until Mirror is unticked.
    const flipped = () =>
      cam
        .locator('video')
        .evaluate((video) => getComputedStyle(video).transform);
    assert.equal(await flipped(), 'matrix(-1, 0, 0, 1, 0, 0)');
    await list.getByRole('button', { name: 'Mirror' }).click();
    await settles(flipped, 'none');
    await list.locator('[data-cam-set="camMirror"][aria-pressed="false"]').waitFor();
    // A right-click asks for the same list; nothing opens a menu of the system's.
    await cam.locator('.cam').dispatchEvent('contextmenu');
    await list.waitFor();
    assert.equal(await app.evaluate(() => global.__systemMenus), 0, 'no system menu');
    // Turned off from the list, and on again from the panel: it comes back as it was left.
    const [left, foot] = await corner();
    await list.getByRole('button', { name: 'Camera off' }).click();
    await settles(() => app.evaluate(() => global.__bloom.floatingCameraShowing()), false);
    await app.evaluate(() => global.__bloom.showPanel());
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: false }).click();
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: true }).waitFor();
    cam = await cameraWindow();
    await cam.locator('.cam[data-shape="tall"]:not(.mirror)').waitFor();
    await settles(camSize, [210, 280]);
    await settles(camAt, [left, foot - 280]);
    await panel.getByRole('button', { name: 'Record', exact: true }).click();
    await panel.locator('.ph .timer').waitFor();
    // The camera can be turned off in the middle of a recording.
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: true }).click();
    await panel.getByRole('button', { name: 'Camera', exact: true, pressed: false }).waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.floatingCameraShowing()),
      false,
    );
    // The window is named, and can be switched or hidden without stopping.
    assert.match(
      await panel.locator('.source-what').innerText(),
      /Window · Google Chrome · Billing – Northstar/,
    );
    await panel.getByRole('button', { name: /Switch window/ }).click();
    await panel.locator('[data-switch-window]').first().waitFor();
    assert.equal(await panel.locator('[data-switch-window]').count(), 2);
    await panel.screenshot({
      path: path.join(evidence, `${theme}-switch.png`),
    });
    await panel.locator('[data-switch-window="window:c"]').click();
    await panel.getByText('Figma · Checkout flow').waitFor();
    assert.equal(await panel.locator('[data-switch-window]').count(), 0);
    await panel
      .getByRole('button', { name: 'Hide window', exact: true })
      .click();
    await panel
      .getByRole('button', { name: 'Show window', exact: true })
      .waitFor();
    await panel.getByText('The recording shows a plain card').waitFor();
    await panel.screenshot({
      path: path.join(evidence, `${theme}-hidden.png`),
    });
    await panel
      .getByRole('button', { name: 'Show window', exact: true })
      .click();
    await panel
      .getByRole('button', { name: 'Hide window', exact: true })
      .waitFor();
    assert.deepEqual(await calls(), [
      ['switchWindow', 'window:c'],
      ['setWindowEnabled', false],
      ['setWindowEnabled', true],
    ]);
    // The recorder bar stays as the recording's controls (kept out of the picture).
    assert.equal(await app.evaluate(() => global.__bloom.barShowing()), true);
    let float;
    for (let i = 0; i < 100 && !float; i++) {
      float = app.windows().find((p) => p.url().includes('surface=recorder'));
      if (!float) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await float.emulateMedia({ colorScheme: theme });
    await float.getByRole('button', { name: 'Stop recording' }).waitFor();
    assert.deepEqual(
      await float
        .locator('.rb-well button:not(.gone)')
        .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
      ['Pause', 'Microphone', 'Camera: Off', 'Hide window', 'Start over', 'Discard'],
    );
    // Grown by Hide window as well, the bar and its shadow still fit its window.
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.ok(
      await float.evaluate(() => document.querySelector('.rbar').getBoundingClientRect().right + 40 <= window.innerWidth),
      'the whole bar is in its window',
    );
    await float.getByRole('button', { name: 'Microphone', exact: true, pressed: true }).click();
    await float.getByRole('button', { name: 'Microphone', exact: true, pressed: false }).waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.getEngine().getState().muted.mic),
      true,
    );
    await float.screenshot({
      path: path.join(evidence, `${theme}-control.png`),
      omitBackground: true,
    });
    await float.getByRole('button', { name: 'Pause', exact: true }).click();
    await float.getByRole('button', { name: 'Resume', exact: true }).waitFor();
    await float.getByRole('button', { name: 'Resume', exact: true }).click();
    await float.getByRole('button', { name: 'Microphone', exact: true, pressed: false }).click();
    // Recording a display with only that display to sit on, it stays away (no fake display here
    // matches the recorded one, so nowhere is known to be safe).
    // Pause keeps the same controls; Stop ends as any recording does.
    await panel.getByRole('button', { name: 'Pause', exact: true }).click();
    await panel.getByRole('button', { name: /Switch window/ }).waitFor();
    await panel.getByRole('button', { name: 'Resume', exact: true }).click();
    await panel
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await panel.locator('.tray-card', { hasText: 'Processing' }).waitFor();
    assert.equal(
      await app.evaluate(() => global.__bloom.barShowing()),
      true,
      'the bar stays when the recording stops',
    );
    assert.deepEqual(errors, []);
    console.log(
      `Window ${theme} walkthrough passes: camera sized, dragged, settled by an edge, shaped, mirrored and turned off from the bar's camera list, named, switched, hidden, shown, recording bar, paused, stopped.`,
    );
  } finally {
    await app
      .evaluate(() => global.__bloom.getEngine().dispose())
      .catch(() => {});
    try {
      app.process().kill('SIGKILL');
    } catch {
      // already gone
    }
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
