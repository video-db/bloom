// The cameras to choose from on the recorder bar, by name. The bar's window may read their
// names but not open one (main/index.js): the picture's own window does that.
let list = [];

export const cameras = () => list;

// onReady: called when the list has been read, so the bar can draw it.
export async function loadCameras(onReady) {
  try {
    list = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === 'videoinput' && d.deviceId)
      .slice(0, 12)
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
    onReady();
  } catch {
    // none can be listed: the list offers only "Camera off"
  }
}
