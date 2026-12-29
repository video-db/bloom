// Where the camera picture goes so that it is in the recording.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cameraBox,
  cameraDisplay,
  placeOn,
  reboxed,
  snapTo,
  whole,
} = require('../main/float-placement');

const display = (id, x = 0) => ({
  id,
  workArea: { x, y: 25, width: 1440, height: 875 },
});
const one = [display(1)];
const two = [display(1), display(2, 1440)];
const recording = (sources) => ({
  sources: { screen: '', window: '', ...sources },
});

test('the camera picture goes on the display being recorded, bottom left', () => {
  assert.equal(
    cameraDisplay(recording({ screen: 'display:2' }), two, two[0]),
    two[1],
  );
  assert.equal(
    cameraDisplay(recording({ screen: 'display:77' }), two, two[0]),
    two[0],
    'an unknown display falls back to the main one',
  );
  assert.equal(
    cameraDisplay(
      recording({ screen: 'display:2', window: 'window:a' }),
      two,
      two[0],
    ),
    two[0],
    'a window recording has no display of its own',
  );
  assert.equal(cameraDisplay(recording({}), [], null), null);
  const size = { width: 200, height: 200 };
  assert.deepEqual(placeOn(two[1], size, { x: -1, y: -1 }), {
    x: 1464,
    y: 676,
  });
  assert.deepEqual(
    placeOn(two[0], size, { x: 300.4, y: 200.6 }),
    { x: 300, y: 201 },
    'where it was dragged to, in whole pixels',
  );
});

test('a window position is always a plain whole number', () => {
  // Electron refuses negative zero, fractions, NaN and numbers out of range.
  for (const [given, wanted] of [
    [-0.3, 0],
    [-0, 0],
    [0.5, 1],
    [-3.6, -4],
    [NaN, 0],
    [undefined, 0],
    [1e12, 100000],
    [-Infinity, -100000],
  ]) {
    const got = whole(given);
    assert.ok(Object.is(got, wanted), `${given} gave ${got}`);
  }
  // Dragged against the left and top edges of the first display.
  const at = placeOn(
    { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    { width: 200, height: 200 },
    { x: -0, y: -0 },
  );
  assert.ok(Object.is(at.x, 0) && Object.is(at.y, 0));
});

test('the camera window is as large as its size and shape say', () => {
  // The size is the picture's longer side.
  for (const [size, shape, width, height] of [
    ['s', 'circle', 140, 140],
    ['m', 'circle', 200, 200],
    ['l', 'rounded', 280, 280],
    ['s', 'wide', 140, 79],
    ['m', 'wide', 200, 113],
    ['l', 'wide', 280, 158],
    ['s', 'tall', 105, 140],
    ['m', 'tall', 150, 200],
    ['l', 'tall', 210, 280],
  ])
    assert.deepEqual(
      cameraBox(size, shape),
      { width, height },
      `${size} ${shape}`,
    );
  assert.deepEqual(
    cameraBox('huge', 'star'),
    { width: 200, height: 200 },
    'anything unknown is the medium circle',
  );
});

test('a picture dropped near an edge settles a margin away from it', () => {
  const area = { x: 1440, y: 25, width: 1440, height: 875 };
  const box = (x, y) => ({ x, y, width: 200, height: 113 });
  const right = 1440 + 1440 - 200; // touching the right edge
  const bottom = 25 + 875 - 113;
  for (const [x, y, wanted, why] of [
    [1900, 400, { x: 1900, y: 400 }, 'in the open it stays'],
    [1440 + 32, 400, { x: 1464, y: 400 }, 'left'],
    [1440 + 33, 400, { x: 1473, y: 400 }, 'just out of reach'],
    [right - 10, 400, { x: right - 24, y: 400 }, 'right'],
    [1900, 30, { x: 1900, y: 49 }, 'top'],
    [1900, bottom, { x: 1900, y: bottom - 24 }, 'bottom'],
    [1450, bottom - 5, { x: 1464, y: bottom - 24 }, 'two edges make a corner'],
    [1430, 400, { x: 1464, y: 400 }, 'a little over the edge comes back'],
    [1300, 400, { x: 1300, y: 400 }, 'half way to the next display is left'],
    [1450.4, 400.6, { x: 1464, y: 401 }, 'whole pixels'],
  ])
    assert.deepEqual(snapTo(area, box(x, y)), wanted, why);
});

test('a new size or shape keeps the bottom-left corner, on the display', () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const was = { x: 300, y: 400, width: 200, height: 200 };
  assert.deepEqual(reboxed(area, was, { width: 280, height: 158 }), {
    x: 300,
    y: 442,
    width: 280,
    height: 158,
  });
  assert.deepEqual(
    reboxed(
      area,
      { x: 1240, y: 25, width: 200, height: 113 },
      { width: 280, height: 280 },
    ),
    { x: 1160, y: 25, width: 280, height: 280 },
    'growing at the right or top edge moves it in rather than off the display',
  );
});

test('where nothing keeps a window out of a recording, only a display not recorded is safe', () => {
  const { safeDisplay } = require('../main/float-placement');
  assert.equal(safeDisplay(recording({ screen: 'display:1' }), two, two[0]), two[1]);
  assert.equal(safeDisplay(recording({ screen: 'display:2' }), two, two[0]), two[0]);
  assert.equal(safeDisplay(recording({ screen: 'display:1' }), one, one[0]), null, 'one display, recorded');
  assert.equal(safeDisplay(recording({ screen: 'display:77' }), two, two[0]), null, 'cannot be told');
  assert.equal(safeDisplay(recording({ window: 'w1' }), one, one[0]), one[0], 'a window: anywhere');
  assert.equal(safeDisplay(recording({}), [], null), null);
});

test("AI Assist's tip card: beside the bar where it is kept out of recordings; on Linux off the recorded display", () => {
  const { coachSpot } = require('../main/float-placement');
  const { windowSystem } = require('../main/window-system');
  const size = { width: 316, height: 230 };
  const bar = { x: 537, y: 800, width: 366, height: 54 }; // at the foot of display 1
  const mac = windowSystem({ platform: 'darwin' });
  const x11 = windowSystem({ platform: 'linux', env: { XDG_SESSION_TYPE: 'x11' } });
  const wayland = windowSystem({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } });
  const spot = (system, sources, displays = two, at = bar, on = displays[0]) =>
    coachSpot({ state: recording(sources), displays, primary: displays[0], bar: at, barDisplay: on, system, size });
  const above = { x: 720 - 158, y: 800 - 230 };
  assert.deepEqual(spot(mac, { screen: 'display:1' }, one), above, 'one display: the system keeps it out');
  assert.equal(spot(mac, { screen: 'display:1' }, one, null), null, 'no bar, no card');
  // Linux, recording display 1 with the bar on it: at the foot of display 2.
  assert.deepEqual(spot(x11, { screen: 'display:1' }), { x: 1440 + (1440 - 316) / 2, y: 25 + 875 - 230 - 24 });
  // The bar on display 2, which is not recorded: beside it.
  const there = { ...bar, x: bar.x + 1440 };
  assert.deepEqual(spot(x11, { screen: 'display:1' }, two, there, two[1]), { x: above.x + 1440, y: above.y });
  assert.equal(spot(x11, { screen: 'display:1' }, one), null, 'one display recorded whole: nowhere');
  assert.deepEqual(spot(x11, { window: 'w1' }, one), above, 'a window is recorded: anywhere');
  assert.equal(spot(wayland, { screen: 'display:1' }), null, 'Wayland: it cannot be put elsewhere');
  assert.deepEqual(spot(wayland, { window: 'w1' }), above);
});

test("AI Assist's tip card keeps clear of what the bar has open", () => {
  const { coachSpot } = require('../main/float-placement');
  const { windowSystem } = require('../main/window-system');
  const size = { width: 316, height: 230 };
  const mac = windowSystem({ platform: 'darwin' });
  const spot = (bar) =>
    coachSpot({ state: recording({ screen: 'display:1' }), displays: one, primary: one[0], bar, barDisplay: one[0], system: mac, size });
  const bar = { x: 537, y: 800, width: 366, height: 54 };
  // A tall list open above the bar at the foot of the screen: no room above it or below
  // the bar, so the card goes to the bar's right.
  const list = { x: 524, y: 200, width: 392, height: 654 };
  const right = spot({ ...bar, reach: list });
  assert.deepEqual(right, { x: 524 + 392, y: 900 - 230 });
  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  assert.equal(overlaps({ ...right, ...size }, list), false);
  // A short menu: above it.
  const menu = { x: 700, y: 640, width: 224, height: 214 };
  assert.deepEqual(spot({ ...bar, reach: menu }), { x: 720 - 158, y: 640 - 230 });
  // The bar at the top with its list below: under the list, if it fits.
  const top = { x: 537, y: 30, width: 366, height: 54 };
  assert.deepEqual(spot({ ...top, reach: { x: 524, y: 30, width: 392, height: 300 } }), { x: 720 - 158, y: 330 });
  // Nothing open: above the bar, as before.
  assert.deepEqual(spot({ ...bar, reach: null }), { x: 720 - 158, y: 800 - 230 });
  assert.deepEqual(spot(bar), { x: 720 - 158, y: 570 });
});

const left = { id: 2, workArea: { x: -1200, y: 40, width: 1200, height: 800 }, scaleFactor: 1 };
const right = { ...display(1), scaleFactor: 1.5 };
const above = { id: 3, workArea: { x: -1200, y: -700, width: 1000, height: 700 } };

async function picture(displays = [left], initial = '', placeable = true) {
  const { createCameraWindow } = require('../main/camera-window');
  const saved = {};
  const bounds = { width: 200, height: 200 };
  const camera = createCameraWindow({
    screen: {
      getPrimaryDisplay: () => displays[0], getAllDisplays: () => displays,
      getDisplayMatching(at) {
        assert.deepEqual(at, bounds);
        return displays.find(({ workArea: area }) =>
          at.x + at.width / 2 >= area.x && at.x + at.width / 2 < area.x + area.width &&
          at.y + at.height / 2 >= area.y && at.y + at.height / 2 < area.y + area.height
        ) || displays[0];
      },
    },
    placeable,
    prefs: { all: () => saved, set: (key, value) => { saved[key] = value; return true; } },
    surface: () => ({
      isDestroyed: () => false, destroy() {}, setAlwaysOnTop() {}, setVisibleOnAllWorkspaces() {}, showInactive() {},
      webContents: { send() {} },
      setBounds: (next) => Object.assign(bounds, next),
      getBounds: () => ({ ...bounds }), getPosition: () => [bounds.x, bounds.y],
      setPosition: (x, y) => Object.assign(bounds, { x, y }),
    }),
    isQuitting: () => false,
  });
  const sync = (screen, window = '', phase = 'idle') => camera.sync({
    account: { status: 'signed-in' }, sources: { camera: true, screen, window }, phase,
  });
  sync(initial);
  await new Promise(setImmediate);
  return { camera, saved, bounds, sync };
}

test('camera presets use the current work area and nudges clamp and save camAt', async () => {
  const { camera, saved, bounds } = await picture();
  assert.equal(camera.corner(), 'bottom-left');
  for (const [corner, x, y] of [
    ['top-left', -1176, 64], ['bottom-right', -224, 616],
    ['bottom-left', -1176, 616], ['top-right', -224, 64],
  ]) {
    camera.place({ corner });
    assert.deepEqual(saved.camAt, { x, y });
    assert.equal(camera.corner(), corner);
  }
  camera.place({ dx: 96, dy: 0 });
  camera.place({ dx: 0, dy: -96 });
  assert.deepEqual(saved.camAt, { x: -200, y: 40 });
  assert.equal(camera.corner(), null);
  camera.place({ dx: -24, dy: 0 });
  camera.place({ dx: 0, dy: 24 });
  assert.equal(camera.corner(), 'top-right');
  camera.drag(-200, 100);
  camera.drop();
  assert.equal(camera.corner(), null);
  assert.deepEqual(saved.camAt, { x: bounds.x, y: bounds.y });
});

test('camera placement rejects unknown, mixed, extra and invalid arguments', async () => {
  const { camera, saved, bounds } = await picture();
  const before = { ...bounds };
  for (const args of [
    {}, { corner: 'middle' }, { corner: ['top-left'] }, { corner: 'top-left', dx: 24, dy: 0 },
    { dx: 24 }, { dx: 24, dy: 0, more: true }, { dx: 24, dy: -96 }, { dx: 0, dy: 0 },
    { dx: '24', dy: 0 }, { dx: Infinity, dy: 0 }, { dx: 0, dy: 25 },
  ]) camera.place(args);
  assert.deepEqual(bounds, before);
  assert.equal(saved.camAt, undefined);
});

for (const action of ['displaysChanged', 'dispose']) {
  test(`the camera forgets its corner when ${action} removes the picture`, async () => {
    const { camera, bounds } = await picture();
    assert.equal(camera.corner(), 'bottom-left');
    bounds.x = 2000;
    camera[action]();
    assert.equal(camera.bounds(), null);
    assert.equal(camera.corner(), null);
  });
}

for (const [corner, x, y] of [
  ['top-left', 24, 49], ['top-right', 1216, 49],
  ['bottom-left', 24, 763], ['bottom-right', 1216, 763],
]) {
  test(`choosing the display to the right keeps the camera at ${corner}`, async () => {
    const { camera, saved, bounds, sync } = await picture([left, right], 'display:2');
    camera.set('camShape', 'wide');
    camera.place({ corner });
    sync('display:1');
    assert.deepEqual(bounds, { x, y, width: 200, height: 113 });
    assert.deepEqual(saved.camAt, { x, y });
    assert.equal(camera.corner(), corner);
    camera.place({ dx: 0, dy: 24 });
    assert.equal(bounds.y, y + 24);
  });
}

test('choosing the display above keeps a free position proportional and inside', async () => {
  const { camera, saved, bounds, sync } = await picture([left, above], 'display:2');
  camera.drag(226, -126); // a quarter across, three quarters down
  camera.drop();
  sync('display:3');
  assert.deepEqual(bounds, { x: -1000, y: -325, width: 200, height: 200 });
  assert.deepEqual(saved.camAt, { x: -1000, y: -325 });
  assert.equal(camera.corner(), null);
  camera.drag(-260, 0);
  camera.drop();
  sync('display:2');
  assert.deepEqual(saved.camAt, { x: -1200, y: 490 });
});

test('Camera options reflects a free position that lands exactly in a corner', async () => {
  const small = { id: 4, workArea: { x: 0, y: 0, width: 700, height: 500 } };
  const { camera, saved, sync } = await picture([left, small], 'display:2');
  camera.drag(24, -528);
  camera.drop();
  assert.equal(camera.corner(), null);
  sync('display:4');
  assert.deepEqual(saved.camAt, { x: 24, y: 24 });
  assert.equal(camera.corner(), 'top-left');
});

test('a drag wins until the source changes from a window back to the display', async () => {
  const { camera, bounds, sync } = await picture([left, right], 'display:2');
  camera.drag(1440, 0);
  camera.drop();
  sync('display:2');
  camera.set('camDevice', 'another');
  camera.set('camSize', 's');
  camera.set('camShape', 'tall');
  sync('display:2');
  assert.deepEqual(bounds, { x: 264, y: 676, width: 105, height: 140 });
  sync('display:2', 'window:a');
  assert.equal(bounds.x, 264);
  sync('display:2');
  assert.ok(bounds.x < 0);
});

test('a drag to another display lasts until a different display is chosen', async () => {
  const { camera, saved, sync } = await picture([left, right], 'display:2');
  camera.drag(1440, 0);
  camera.drop();
  const at = saved.camAt;
  sync('display:1');
  assert.equal(saved.camAt, at);
  camera.drag(-1440, 0);
  camera.drop();
  sync('display:1');
  assert.equal(saved.camAt.x, -1176);
  sync('display:2');
  sync('display:1');
  assert.equal(saved.camAt.x, 24);
});

test('late display discovery moves the camera unless it was moved by hand', async () => {
  const moved = await picture([left, right]);
  moved.camera.drag(150, 0);
  moved.camera.drop();
  moved.sync('display:1');
  moved.sync('display:1');
  assert.equal(moved.bounds.x, -1026);
  const untouched = await picture([left, right]);
  untouched.sync('display:1');
  assert.equal(untouched.bounds.x, 24);
});

test('a missing display at creation can become known later', async () => {
  const displays = [left];
  const { sync, bounds } = await picture(displays, 'display:1');
  displays.push(right);
  sync('display:1');
  assert.equal(bounds.x, 24);
});

test('an unknown, ambiguous or disconnected display never pulls the camera to primary', async () => {
  const displays = [left, right];
  const { camera, bounds, sync } = await picture(displays, 'display:1');
  const before = { ...bounds };
  sync('display:77');
  assert.deepEqual(bounds, before);
  displays.push({ ...above, id: 2 });
  sync('display:2');
  assert.deepEqual(bounds, before);
  displays.splice(2);
  displays.shift();
  sync('display:1');
  camera.displaysChanged();
  sync('display:2');
  assert.deepEqual(bounds, before);
  displays.push(left);
  camera.displaysChanged();
  sync('display:2');
  assert.deepEqual(bounds, before);
});

test('display changes leave the picture alone during capture and on Wayland', async () => {
  for (const phase of ['starting', 'recording', 'paused', 'stopping', 'stopped', 'idle']) {
    const { bounds, sync } = await picture([left, right], 'display:2', phase !== 'idle');
    sync('display:1', '', phase);
    assert.equal(bounds.x, -1176, phase);
  }
});
