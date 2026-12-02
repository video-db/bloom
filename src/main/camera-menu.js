// The camera picture's menu: its shape, size, mirroring, which camera it shows, and off.
const SHAPES = [
  ['circle', 'Circle'],
  ['rounded', 'Rounded'],
  ['wide', 'Wide'],
  ['tall', 'Tall'],
];
const SIZES = [
  ['s', 'Small'],
  ['m', 'Medium'],
  ['l', 'Large'],
];
const MOST_CAMERAS = 12;
const LONGEST = 200; // characters in a camera's ID or name

// The cameras the picture's window says it found, checked before they are used: a short list
// of { id, label }. Null when it is anything else.
function cameraDevices(sent) {
  if (!Array.isArray(sent) || sent.length > MOST_CAMERAS) return null;
  const text = (value) => typeof value === 'string' && value.length <= LONGEST;
  if (!sent.every((d) => d && text(d.id) && d.id && text(d.label))) return null;
  return sent.map(({ id, label }) => ({ id, label }));
}

// prefs: the saved camSize, camShape, camMirror and camDevice. devices: from cameraDevices.
// set(key, value) saves a preference and applies it; turnOff takes the picture away.
function cameraMenu(prefs, devices, { set, turnOff }) {
  const choice = (key, choices, chosen) =>
    choices.map(([value, label]) => ({
      label,
      type: 'radio',
      checked: value === chosen,
      click: () => set(key, value),
    }));
  // A saved camera that is not plugged in shows as the default, which is what is open.
  const device = devices.some((d) => d.id === prefs.camDevice)
    ? prefs.camDevice
    : '';
  return [
    { label: 'Shape', submenu: choice('camShape', SHAPES, prefs.camShape) },
    { label: 'Size', submenu: choice('camSize', SIZES, prefs.camSize) },
    {
      label: 'Mirror',
      type: 'checkbox',
      checked: prefs.camMirror,
      click: () => set('camMirror', !prefs.camMirror),
    },
    // With one camera there is nothing to choose.
    ...(devices.length > 1
      ? [
          {
            label: 'Camera',
            submenu: choice(
              'camDevice',
              [
                ['', 'System default'],
                // A camera can come without a name.
                ...devices.map((d, i) => [d.id, d.label || `Camera ${i + 1}`]),
              ],
              device,
            ),
          },
        ]
      : []),
    { type: 'separator' },
    { label: 'Turn camera off', click: () => turnOff() },
  ];
}

module.exports = { cameraDevices, cameraMenu };
