// The camera picture's menu, and the list of cameras its window sends for it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cameraDevices, cameraMenu } = require('../main/camera-menu');
const { createPrefs } = require('../main/prefs');

const prefs = {
  camShape: 'circle',
  camSize: 'm',
  camMirror: true,
  camDevice: '',
};
const two = [
  { id: 'built-in', label: 'FaceTime HD Camera' },
  { id: 'desk', label: '' },
];
const build = (overrides = {}, devices = []) => {
  const chosen = [];
  const menu = cameraMenu({ ...prefs, ...overrides }, devices, {
    set: (key, value) => chosen.push([key, value]),
    turnOff: () => chosen.push('off'),
  });
  return { menu, chosen, item: (label) => menu.find((i) => i.label === label) };
};
const checked = (item) =>
  item.submenu.filter((i) => i.checked).map((i) => i.label);

test('the camera menu shows what is chosen and sets what is picked', () => {
  const { menu, chosen, item } = build({ camShape: 'wide', camSize: 'l' });
  assert.deepEqual(
    menu.map((i) => i.label || i.type),
    ['Shape', 'Size', 'Mirror', 'separator', 'Turn camera off'],
  );
  assert.deepEqual(
    item('Shape').submenu.map((i) => [i.label, i.type]),
    [
      ['Circle', 'radio'],
      ['Rounded', 'radio'],
      ['Wide', 'radio'],
      ['Tall', 'radio'],
    ],
  );
  assert.deepEqual(checked(item('Shape')), ['Wide']);
  assert.deepEqual(
    item('Size').submenu.map((i) => i.label),
    ['Small', 'Medium', 'Large'],
  );
  assert.deepEqual(checked(item('Size')), ['Large']);
  assert.equal(item('Mirror').type, 'checkbox');
  assert.equal(item('Mirror').checked, true);

  item('Shape').submenu[3].click();
  item('Size').submenu[0].click();
  item('Mirror').click();
  item('Turn camera off').click();
  assert.deepEqual(chosen, [
    ['camShape', 'tall'],
    ['camSize', 's'],
    ['camMirror', false],
    'off',
  ]);
  assert.equal(build({ camMirror: false }).item('Mirror').checked, false);
});

test('cameras are offered only when there is more than one', () => {
  assert.equal(build({}, [two[0]]).item('Camera'), undefined);
  const { chosen, item } = build({ camDevice: 'desk' }, two);
  assert.deepEqual(
    item('Camera').submenu.map((i) => i.label),
    ['System default', 'FaceTime HD Camera', 'Camera 2'],
    'the default first, and a camera without a name by its place',
  );
  assert.deepEqual(checked(item('Camera')), ['Camera 2']);
  item('Camera').submenu[1].click();
  item('Camera').submenu[0].click();
  assert.deepEqual(chosen, [
    ['camDevice', 'built-in'],
    ['camDevice', ''],
  ]);
  assert.deepEqual(
    checked(build({ camDevice: 'unplugged' }, two).item('Camera')),
    ['System default'],
    'a saved camera that has gone shows as the default',
  );
});

test('the list of cameras a window sends is checked before it is used', () => {
  assert.deepEqual(cameraDevices([]), []);
  assert.deepEqual(
    cameraDevices([{ id: 'a', label: 'One', groupId: 'dropped' }]),
    [{ id: 'a', label: 'One' }],
  );
  const many = (count) =>
    Array.from({ length: count }, (_, i) => ({ id: `c${i}`, label: '' }));
  assert.equal(cameraDevices(many(12)).length, 12);
  for (const refused of [
    undefined,
    'a',
    { length: 1 },
    many(13),
    [null],
    ['a'],
    [{ id: 'a' }],
    [{ id: '', label: 'No ID' }],
    [{ id: 7, label: 'a' }],
    [{ id: 'a', label: 'x'.repeat(201) }],
    [{ id: 'x'.repeat(201), label: 'a' }],
  ])
    assert.equal(cameraDevices(refused), null, JSON.stringify(refused));
});

test('everything the menu offers is a value the preferences take', () => {
  const saved = createPrefs(null); // kept in memory
  assert.deepEqual(
    (({ camShape, camSize, camMirror, camDevice }) => ({
      camShape,
      camSize,
      camMirror,
      camDevice,
    }))(saved.all()),
    prefs,
    'a round, mirrored picture of the default camera until something is chosen',
  );
  const refused = [];
  const menu = cameraMenu(saved.all(), two, {
    set: (key, value) => saved.set(key, value) || refused.push([key, value]),
    turnOff() {},
  });
  for (const item of menu.flatMap((i) => i.submenu || [i]))
    if (item.type === 'radio' || item.type === 'checkbox') item.click();
  assert.deepEqual(refused, []);
  for (const [key, value] of [
    ['camShape', 'star'],
    ['camMirror', 'yes'],
    ['camDevice', 7],
    ['camDevice', 'x'.repeat(201)],
  ])
    assert.equal(saved.set(key, value), false, `${key}: ${value}`);
});
