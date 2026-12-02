// The floating camera: a picture of the camera that sits on screen while the camera is on. It
// is moved by dragging, and its sizes show under the pointer. Its menu, from the "more" button
// or a right-click, holds its shape, mirroring and which camera it shows; the main process
// builds that menu and sends back what was chosen as this window's state.
// The picture is only shown here; nothing is recorded or sent by this window.
const SIZES = [
  ['s', 'Small'],
  ['m', 'Medium'],
  ['l', 'Large'],
];
// The camera's own wide frame. Every shape shows the middle of it.
const FRAME = { width: { ideal: 1280 }, height: { ideal: 720 } };

export function mountCamera(root) {
  // Automated runs draw the picture without opening the real camera.
  const still = location.hash === '#still';
  root.innerHTML = /* HTML */ `<div class="cam">
    <video autoplay muted playsinline></video>
    <p class="cam-note" role="status" hidden></p>
    <div class="cam-controls">
      <span class="cam-sizes" role="group" aria-label="Camera size">
        ${SIZES.map(
          ([key, name]) =>
            `<button data-size="${key}" aria-label="${name}" title="${name}"></button>`,
        ).join('')}
      </span>
      <button
        class="cam-more"
        data-menu
        aria-label="Camera options"
        title="Camera options"
      >
        <svg viewBox="0 0 14 4" aria-hidden="true">
          <circle cx="2" cy="2" r="1.5" />
          <circle cx="7" cy="2" r="1.5" />
          <circle cx="12" cy="2" r="1.5" />
        </svg>
      </button>
    </div>
  </div>`;
  const picture = root.querySelector('.cam');
  const note = root.querySelector('.cam-note');
  const say = (text) => {
    note.textContent = text;
    note.hidden = false;
  };
  if (still) say('Camera');

  let stream = null;
  let device; // the camera asked for: its ID, or '' for the system's default
  let opening = 0; // counts each time a camera is opened, so a slower, earlier one is dropped
  const close = (media) => media?.getTracks().forEach((track) => track.stop());
  const ask = (id) =>
    navigator.mediaDevices.getUserMedia({
      video: id ? { ...FRAME, deviceId: { exact: id } } : FRAME,
      audio: false,
    });
  // Opens the chosen camera in place of the one showing. A camera that is no longer there
  // gives way to the system's default.
  async function open(id) {
    device = id;
    const turn = ++opening;
    close(stream);
    stream = null;
    const media = await ask(id)
      .catch((error) => (id ? ask('') : Promise.reject(error)))
      .catch(() => null);
    if (turn !== opening) return close(media);
    if (!media) return say('The camera could not be opened.');
    stream = media;
    note.hidden = true;
    // Unplugged, or taken by something else.
    media
      .getVideoTracks()[0]
      ?.addEventListener('ended', () =>
        say('The camera stopped. Turn it off and on again.'),
      );
    root.querySelector('video').srcObject = media;
  }
  window.addEventListener('beforeunload', () => close(stream));

  // The cameras to choose from. They have names only once one of them is open. The main
  // process takes at most 12, each with at most 200 characters.
  const cameras = async () =>
    stream
      ? (await navigator.mediaDevices.enumerateDevices())
          .filter((d) => d.kind === 'videoinput' && d.deviceId)
          .slice(0, 12)
          .map((d) => ({ id: d.deviceId, label: d.label.slice(0, 200) }))
      : [];
  const openMenu = async () =>
    window.bloom.ui('camera-menu', {
      devices: await cameras().catch(() => []),
    });

  // Dragging moves the window. A drag region would swallow the pointer, and with it the
  // buttons, so the movement is reported and the main process moves the window.
  let last = null;
  picture.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    last = { x: event.screenX, y: event.screenY };
    picture.setPointerCapture(event.pointerId);
  });
  picture.addEventListener('pointermove', (event) => {
    if (!last) return;
    window.bloom.ui('camera-drag', {
      dx: event.screenX - last.x,
      dy: event.screenY - last.y,
    });
    last = { x: event.screenX, y: event.screenY };
  });
  const drop = () => {
    if (last) window.bloom.ui('camera-drop');
    last = null;
  };
  picture.addEventListener('pointerup', drop);
  picture.addEventListener('pointercancel', drop);
  picture.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // A Control-click begins as a drag, and the menu takes the release that would end it.
    drop();
    openMenu();
  });
  root.addEventListener('click', (event) => {
    const size = event.target.closest('[data-size]')?.dataset.size;
    if (size) window.bloom.ui('camera-size', { size });
    if (event.target.closest('[data-menu]')) openMenu();
  });

  return {
    receive({ prefs }) {
      for (const button of root.querySelectorAll('[data-size]'))
        button.classList.toggle('on', button.dataset.size === prefs.camSize);
      picture.dataset.shape = prefs.camShape;
      picture.classList.toggle('mirror', prefs.camMirror);
      if (!still && prefs.camDevice !== device) open(prefs.camDevice);
    },
  };
}
