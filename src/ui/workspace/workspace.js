// The main window: a title bar, the sidebar of places, and whichever page is showing.
// Each page is its own file; this one only chooses between them.
import { problems, esc } from '../shared/dom.js';
import { settings } from '../settings/settings.js';
import { titleBar } from './titlebar.js';
import { sidebar } from './sidebar.js';
import { PLACES } from './places.js';
import { recording, editing, barHead } from './recording.js';

// route: { place, id } — 'home', 'recordings', 'recording' with an id, or 'settings'.
// browse: { filter, order } — how Recordings is being looked at. tab: the open recording's tab.
// page: the open recording's mode, what is playing and the Make choices.
// dock: the recorder bar's controls for the title bar.
export function workspace(s, route, browse, tab, page, dock = '') {
  // Out of reach is not signed out: someone who has signed in is told what is wrong.
  if (s.account.status === 'checking')
    return '<main class="page-empty"><h1 role="status">Connecting…</h1></main>';
  if (s.account.status === 'offline')
    return '<main class="page-empty"><h1>Record.md can’t reach VideoDB</h1><p>Check your connection.</p><button class="btn" data-command="checkConnection">Try again</button></main>';
  if (s.account.status !== 'signed-in')
    return '<main class="page-empty"><h1>Sign in to continue</h1><button class="btn" data-ui="open-onboarding">Open setup</button></main>';
  const content =
    route.place === 'settings'
      ? settings(s)
      : route.place === 'recording'
        ? recording(s, route.id, tab, page)
        : (PLACES.find((p) => p.id === route.place) || PLACES[0]).view(
            s,
            browse,
          );
  // An open recording belongs to Recordings, or to Collections when it is another collection's.
  const current =
    route.place === 'recording'
      ? s.browsing
        ? 'collections'
        : 'recordings'
      : route.place;
  const known = PLACES.some((p) => p.id === current) || current === 'settings';
  // Editing a recording: its header joins the title bar and the sidebar folds to icons,
  // so the video, timeline and panel have the window.
  const edit =
    route.place === 'recording' ? editing(s, route.id, page) : null;
  return /* HTML */ `<div class="app">
    ${titleBar(s, edit ? barHead(s, edit, page) : '', dock)}
    <div class="body ${edit ? 'folded' : ''}">
      ${sidebar(s, known ? current : PLACES[0].id, !!edit)}
      <main class="view" data-enter="${esc(route.place === 'recording' ? `recording/${route.id}` : route.place)}" data-enter-kind="view">${problems(s)}${content}</main>
    </div>
  </div>`;
}
