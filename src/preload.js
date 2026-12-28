// Bridge between the context-isolated renderers and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bloom', {
  getState: () => ipcRenderer.invoke('bloom:get-state'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('bloom:state', handler);
    return () => ipcRenderer.removeListener('bloom:state', handler);
  },
  // The recording's time alone, once a second while recording (main/state.js).
  onElapsed: (listener) => {
    const handler = (_event, elapsed) => listener(elapsed);
    ipcRenderer.on('bloom:elapsed', handler);
    return () => ipcRenderer.removeListener('bloom:elapsed', handler);
  },
  command: (name, args) => ipcRenderer.send('bloom:command', name, args || {}),
  onView: (listener) => {
    const handler = (_event, view) => listener(view);
    ipcRenderer.on('bloom:view', handler);
    return () => ipcRenderer.removeListener('bloom:view', handler);
  },
  // The recorder bar's window is told when it is shown or hidden, and where in the window
  // its capsule sits.
  onBar: (listener) => {
    const handler = (_event, message) => listener(message);
    ipcRenderer.on('bloom:bar', handler);
    return () => ipcRenderer.removeListener('bloom:bar', handler);
  },
  onCollectionAction: (listener) => {
    const handler = (_event, action) => listener(action);
    ipcRenderer.on('bloom:collection-action', handler);
    return () => ipcRenderer.removeListener('bloom:collection-action', handler);
  },
  // A small still of the screen for onboarding's proof that recording is allowed.
  screenPreview: () => ipcRenderer.invoke('bloom:screen-preview'),
  // Pictures of the screens and windows, for the recorder bar's chooser.
  sourcePreviews: () => ipcRenderer.invoke('bloom:source-previews'),
  // Window-level actions that are not capture commands.
  ui: (name, args) =>
    ['copy-command', 'copy-turn', 'ask-ai'].includes(name)
      ? ipcRenderer.invoke('bloom:copy', name, args || {}).catch(() => false)
      : ipcRenderer.send('bloom:ui', name, args || {}),
});
