# VideoDB boundary

The trusted-process service in `src/engine/videodb/` is separate from the engine's renderer-facing state surface. `npm start` runs the real state engine. Every copy, packaged or run from source, uses VideoDB's production API, `https://api.videodb.io`.

## Construction

Call `createVideoDBBoundary` from Electron main after `app.whenReady()`. Pass Record.md's own data directory; never the folder used by releases up to 2.3.0. Construction loads dependencies and any operation journal but performs no network requests, launches no capture process and requests no permissions.

```javascript
const { app } = require('electron');
const { createVideoDBBoundary } = require('./src/engine/videodb');

app.whenReady().then(() => {
  const service = createVideoDBBoundary({
    dataDir: app.getPath('userData'),
  });
});
```

The service always uses `https://api.videodb.io`; no other address can be chosen. The credential and operation files are kept under `videodb-prod/`, the folder installed copies already use. The SDK is installed as `videodb-capture` from the packed Node SDK 0.4.3 kept in the repository (`file:vendor/videodb-0.4.3.tgz` in `package.json`). The SDK recorder adapter uses public CaptureClient lifecycle APIs, not the native development wrapper. HLS playback code is bundled as the hls.js dependency; no player code is loaded from a CDN.

## Public operations

| Method | Contract |
|---|---|
| `signInWithToken({ token, userId, expiresAt })` / `restore()` | Sign in with VideoDB's console token, or restore the saved sign-in. Validate through collection discovery before saving local credentials or replacing the active scope. A failed connection preserves the previous scope. Return non-secret scope and collection identifiers; never return the token. `signIn(apiKey)` remains for a credential made with an API key; no window offers it |
| `signOut()` | Remove the saved credential and invalidate delayed reads. Pending or uncertain mutations block sign-out/account switching |
| `ensureCollection()` | Explicitly create a private Record.md Recordings collection only when missing. Sign-in and library browsing do not create one |
| `listRecordings()` / `getPlayback(id, collectionId?)` | Use the bound Record.md collection, or for `getPlayback` another collection of the same account when one is named; return projected metadata and validated HTTPS playback/thumbnail URLs. Existing thumbnail metadata is displayed without generation; missing or failed images keep the placeholder. No indexing or generation is triggered |
| `usage()` / `listCollections()` / `listCollectionVideos(id)` | Read-only views of the account: the credit balance, every collection by id and name with Record.md's own marked, and one collection's videos in the same projection. Videos from another collection are browsed read-only: the engine marks them and refuses rename, delete and transcript requests for them |
| `renameCollection(id, title)` / `deleteCollection(id)` / `reconcileCollectionAction(id)` | Rename preserves the existing description; deletion removes the collection and its media after UI confirmation. Mutations are journalled and uncertain outcomes require reconciliation. The bound Record.md recording destination is protected from rename/delete and its name is reserved. An uncertain deletion remains in the sidebar until confirmed, including after restart |
| `search(query)` | Semantic search over the spoken index of the bound Record.md collection through the SDK's legacy search; returns video id, start, end and the spoken text. An empty answer is an empty list. Covers only recordings that have been transcribed. The SDK's newer search and `ask` need indexes Record.md does not create |
| `rename(id, title)` / `deleteRecording(id)` | Persist an operation receipt before mutation, serialize conflicting mutations and resolve only on acknowledgement. A recording discarded from the recorder bar is stopped and delivered as usual (the recorder is told nothing new); Record.md keeps `discardedAt` in its own cache, hides it, and calls `deleteRecording` on the first launch or sign-in 7 days later, in the background. A failed delete is tried again at the next launch; an earlier delete left uncertain is settled with `reconcileRecording`, and the record goes once VideoDB no longer has the video |
| `pendingOperations()` | Return safe pending operation descriptions for recovery UI |
| `reconcileRecording(id)` / `reconcileCollection()` | Read remote evidence. Clear an uncertain rename only if its intended title matches, a delete only on confirmed absence, and collection creation only on one unambiguous matching collection. An unmatched read is not permission to replay |
| `transcript(id, collectionId?)` | Read text and word timestamps without indexing. Playback and transcript reads are independent; failed or empty refreshes retain cached transcript text and paragraph timings. Accepted indexing is remembered locally so Try again only reads the result. Empty text is `empty`, not proof of no speech; malformed or failed responses are errors |
| `summarise(paragraphs)` | Generate a short title, summary, key points and action items from transcript paragraphs with their start times, through the collection's text generation in JSON mode. Returns only validated text, with each point's time kept only when it falls inside the recording. Sends at most 24,000 characters of transcript |
| `generateText(prompt, { model, json, maxTokens, timeoutMs })` | Text generation on the bound Record.md collection; returns the model's output. Used by Turn into (`turn-into.js`: the `basic` model, at most 24,000 characters of timed transcript plus the summary, the result kept on the record as `turns`) and by Make's agent (`agent.js`: the `pro` model). Turn into sends nothing about the picture; the agent sends the screen read as text. Turn into's prompt treats the transcript as quoted data |
| `requestTranscript(id)` | Explicitly request spoken indexing, check `success:true`, and retain a confirmed receipt to deduplicate requests across restart. Uncertain indexing is not automatically retried |
| `prepareDownload(id)` | Return a validated HTTPS download URL and safe filename. The host still owns the save dialog and actual file transfer |
| `makeVersion({ videoId, ranges, subtitles, title, titleStyle, endText })` | Ask VideoDB's editor once for a new stream made of the kept ranges; see [Making a version](#making-a-version) |
| `recorderAuthorization({ owner, collectionId? })` | Mint a fresh recorder token with `generateRecorderToken`, bound to the Record.md collection (created if needed) or to the collection a recording was authorised for; `owner` is the recorder's user id. Never cached; see [Recording](#recording-managed-mode) |
| `createSession(operationId)` / `ownsSession(id)` / `reconcileSession()` | Kept from the session-backed recorder. Recording creates no capture session; only `reconcileSession` is still called, to clear an uncertain creation left by an earlier build |
| `captureCapabilities()` | Report missing public lifecycle methods. Reject a client without `getCapabilities`, `startRecording`, `stopRecording`, `listRecordings`, `relayRecording`, `waitForProcessing` or `getWindows` |

Duplicate Record.md collection names are rejected instead of silently selecting a collection. A browser sign-in's scope fingerprint is its VideoDB user, so a new token keeps the same scope. A credential made with an API key is known by the key itself; a rotated key gets an isolated scope and requires a remote library refresh.

## Persistence and errors

`credentials.json` holds a versioned local sign-in record without encryption at rest, by design: the file and its folder can be read only by this user (see [configuration](configuration.md)). No Keychain API is called. The earlier `key.enc` file is ignored: sign in once after updating. Sign-out removes both credential files. `operations.json` contains a versioned allowlisted set of operation identities, intended rename titles and confirmation states, never credentials, media URLs or raw SDK responses. Writes use unique temporary files, restrictive permissions, file sync, directory sync on platforms supporting it, and atomic rename. `library.json` caches allowlisted recording fields and marks separately; media paths and playback URLs are excluded. Corrupt library data is copied aside before rebuilding from cloud recordings and native jobs. Corrupt files are retained and reported; they are not silently reset. This journal does not replace the native recorder's media/relay journal.

The default host request deadline is 30 seconds. A deadline ends the host wait, not the SDK request or a remote mutation. Uncertain mutations remain in the journal and are not replayed automatically. Confirmed indexing receipts survive restart. Uncertain indexing/session mutations without sufficient remote evidence remain pending for explicit recovery handling; a service caller must not display a generic Retry that resubmits them.

Errors crossing the service boundary use safe `code`, `message` and `uncertain` fields and omit SDK messages, causes, headers and URLs. Playback and download URLs are main-process transient results, not journal content. The host validates IPC senders and payloads, projects service results into engine state, and supplies the renderer with allowed actions; no renderer imports this module or the SDK.

## Verification

Run `node --test src/tests/videodb-service.test.js` for fake-SDK checks of collection isolation, acknowledgement, timeouts, late-result reconciliation, restart receipts, account switching, credential persistence and permissions, corruption and safe error mapping. These tests make no network requests and start no capture. `videodb-engine.test.js` verifies the capture state machine, source exclusion, pause timing, recovery and shutdown against a fake recorder; `local-recorder.test.js` verifies the SDK adapter, and `make.test.js` the cut plan, the editor call and versions. `app-ui.cjs light` and `dark` verify the views with the real engine on a fake service and recorder, with external media requests blocked. The --fixture mode is ignored by packaged builds. `node --check` applies to every module in this boundary. Installed binary checks and real recording/playback acceptance are separate evidence in the architecture tracker.

## Recording (managed mode)

Record.md records in managed mode, so VideoDB authorises each recording and the recorder sends it. Record.md bundles a snapshot of the Node SDK `release-0.4.3` (`47067cc`) with recorder 0.3.7 on macOS arm64/x64 and Windows/Linux x64. `local-recorder.js` is the only file that calls the SDK's recorder, through `CaptureClient({ apiUrl, clientName: 'record-md', getRecorderToken })`. The recorder sends `x-videodb-client: record-md` and its own `User-Agent` with each request to VideoDB, so VideoDB's telemetry can tell Record.md's recordings from other apps'; it carries no account or recording data. Record.md never sees a recording's file or path: the recorder keeps it, sends it to VideoDB after Stop and clears it once VideoDB confirms it.

The engine rechecks the chosen window or display at Start. A missing target, including a native `TARGET_NOT_FOUND` refusal, blocks further starts until the person picks a source. Remembered displays must match by both id and name. Renaming or renumbering a display requires a new choice. When the display set changes, a duplicate name or an unexplained removal also requires reselection.

The engine reserves one Start before checking the source, including for AI Assist and re-recorded takes. Stop, sign-out and shutdown invalidate that request. Preparation checks the request between collection, socket, session and token operations and closes unused Practice sockets. The adapter checks it again before dispatching managed or live capture. If the native request has already gone out, Stop waits for its answer before stopping capture.

Start checks `getCapabilities().managedDeferredRecording`, asks the service for a fresh token for the Record.md collection, then calls `startRecording({ live: false, owner, collectionId, uploadToken, name, channels })`. VideoDB authorises the recording before capture begins, so Start needs a connection; no live stream is created. `owner` is `bloom-` followed by the first 24 characters of the account's scope fingerprint, so the recorder keeps each account's recordings apart. The recorder's id for the recording is stored on Record.md's record from Start, so a capture cut short by a crash is recognised after a restart. Stop is `stopRecording()`, which answers once the recording is ready; the recorder then queues it for VideoDB by itself and the engine waits with `waitForProcessing({ recordingId })`. The recorder's `processing-progress` (`percent` 0–99, covering sending and VideoDB's work, never going back) reaches the engine as `recording-progress` with the share; the tray's bar and "Processing 43%" follow it, and `listRecordings` entries carry the same `progress` while delivering, so a reopened Record.md shows it at once. While a recording is delivered, `src/main/keep-awake.js` holds Electron's `prevent-app-suspension` power-save blocker. A recording stopped early (crash, forced quit) is still delivered, flagged `partial`; Record.md shows it like any other. Whenever the recorder needs a new token (`recording-token-needed`, `forceRefresh: true`), the adapter mints one for that recording's owner and collection; it returns nothing for another owner.

Record.md enters Recording when the recorder acknowledges local start and supplies its recording ID. Pause and resume use the source channel IDs supplied at Start. For callers that create live sessions, the SDK exposes instant start and delivers `recording-live` separately when live streams attach. Record.md’s deferred workflow needs only the local acknowledgement.

After a restart, `listRecordings({ owner })` says what the recorder still has. Listing sends nothing: a ready, uploaded or processing recording is handed back with `relayRecording({ recordingId, owner, uploadToken })` when the engine waits for it. A delivery the recorder reports failed with `retrying: true` is still being retried by the recorder (for up to 24 hours): Record.md shows it waiting for a better connection, does not hand it back, and shows the bar again once progress arrives with a measured estimate. Any other failure (unless `retryable: false`) waits for a better connection and is handed back after 1, 5 and 15 minutes, then every 30, and at every launch; there is no Recover. Record.md's wait for a delivery lasts 25 hours, and Stop waits as long as the recorder may take to finish (a quarter of the recording's length plus 30 s, at least 155 s) plus a margin. Handing back a recording the recorder already delivered reports the video without sending anything; the recorder also answers a repeated relay with the same video. A recording already in VideoDB that Record.md has no record of is left to the library, since the person may have deleted it. Quitting and signing out call `shutdown({ waitForProcessing: false })`: they never wait for a recording to reach VideoDB, and the recorder picks it up at the next launch. Sound comes from the Mac's default microphone and system audio only; there is one video source.

Recordings that releases up to 2.3.14 were still sending themselves are not known to this recorder. They are shown as "Can’t be processed". Their files are left where those releases kept them.

The camera is not a recorder source. `setCamera` only sets `sources.camera`; `src/main/floating.js` then shows Record.md's own round window with the camera's picture, which a display recording contains because it is on that screen and a window recording does not. The SDK is never asked for a camera.

A Start that cannot be authorised (no connection, or the recorder lacks managed recording) or that the recorder refuses returns the engine to idle with nothing left behind; a Start that gets no answer leaves it in `stopped` until Stop, which ends in idle when the recorder says nothing was being recorded. A Stop that the recorder answers with `FINALIZE_FAILED` ends capture; the recorder salvages what it can and delivers it as `partial`.

Verified on 17 Nov 2026 with fake SDK clients (`local-recorder.test.js`, `videodb-engine.test.js`) and, on VideoDB's development servers before Record.md used production only, the token call with the saved Record.md collection. Record.md's adapter has not yet recorded with the real recorder.

## Making a version

`make.js` works out, from the transcript's word timings, the stretches of 0.8 s or more where nothing is said (kept with the recording as `quiet`) and the ranges a version keeps. `editing.js` is the only code that calls VideoDB's editor: an `EditorTimeline` with one video track of the kept ranges, a `CaptionAsset` with `src: 'auto'` for subtitles, and an `EditorTextAsset` over the first 2.5 s for the title. The title is one of three: over the first 2.5 s in a boxed text clip (the one style rendered so far), an opening card (text alone for 3 s on the timeline's background colour, with the video, subtitles and everything else starting after it), or a lower third (a smaller boxed text clip anchored `bottom_left` with a relative offset, for 4 s). An end card is text alone for 3 s after the last clip. Tracks are added video, subtitles, titles, because later tracks draw above earlier ones. A clip's length is cut to the hundredth of a second and never rounded up, since VideoDB refuses a clip longer than its source. Fonts are VideoDB's default, Clear Sans; it offers no other Latin family. `generateStream` is asked once with a 15-minute deadline and never repeated automatically. The result is a stream and player link in VideoDB; the recording's own video is not touched. `make-commands.js` keeps each version (name, links, length, the cuts it made, its chapters) in the recording's `versions`, which live only in this Mac's `library.json`: VideoDB has no record that a stream belongs to a recording, so another Mac shows the original alone. Editor output carries a VideoDB watermark on the accounts tried so far.

Make also places captions in six styles, a Look (the video on a background, or cropped), zooms as keyframed scale and offset, and hidden parts as a blurred still of their first moment (`focus.js`); long recordings cut only their 600 longest silences. Re-record from here makes a take, a recording with `takeOf` (the recording it continues and from when); once it is ready `joinTake` asks the editor for the recording up to that point followed by the whole take, adds the result to the collection as a new video, asks for its transcript, and Make works on it (`takes.js`). Make's Agent (`agent.js`) sends the request, the timed transcript and the current settings to `generateText` and returns a plan in Make's own settings, held to the editor's limits; nothing is made until Make video. For recordings up to 30 minutes it reads the screen once (`screen.js`).

Verified with a fake editor and a fake service in the unit tests, and on VideoDB's development servers on 2 Dec 2026, before Record.md used production only, from the app, driven by a script: an agent plan applied and a version made from it. Not every card has been made into a real version from the app.

## Engine and renderer integration

`engine.js` owns application state and emits cloned snapshots through getState/onState. Validated command acceptance does not mean asynchronous work succeeded; confirmed outcomes appear in state. `access.js`, `capture.js`, `jobs.js` and `library-commands.js` own account orchestration, capture transitions, native-job recovery and recording actions respectively. `collection-actions.js` owns journalled collection mutations and reconciliation. `explore-commands.js` owns what the app shows about the account beyond its own recordings: collections, the balance, the collection being browsed and the last search. `understand-commands.js` owns a recording's summary, and `paragraphs.js` turns word timings into the paragraphs both the transcript view and the summary use. VideoDB times each word as `{ text, start, end }` and marks silences with `-`; the service drops the markers. The SDK's recorder calls and native event names live only in `local-recorder.js`; `engine/index.js` and `videodb/index.js` import the SDK and pass its `CaptureClient` in. The renderer modules never import the SDK or receive credentials, native paths or raw event payloads.

This release includes Sign in with VideoDB, OS permission rechecks, a choice of display or single window, the default microphone and optional system audio, Start/Pause/Resume/Stop, muting a sound source while recording, marks, recovery of a recording whose processing failed, cloud playback, links, transcripts, summaries with chapters, versions made from a recording, rename/delete/download, settings and readiness notifications. Capture is authorised by VideoDB at Start, uses one video source and optional audio, and the recorder sends the finished recording as the final video. No server-storage fallback is introduced. An earlier recording never blocks a new one: Start is available as soon as the recorder says the last recording is ready, and an earlier recording goes on being processed while the next is made.

Quitting asks first only while Record.md is capturing or the file is still being written; the engine then awaits Stop before suspending the recorder. In every other state, including a recording being processed or needing recovery, Record.md quits without a question: it gives the recorder four seconds to suspend and otherwise ends the recorder process through `recorder.abandon()`, the one place the adapter reaches past the public SDK, so the recorder never outlives the app. Retained jobs are discovered at the next launch, which does not wait for that recovery. The current native format does not guarantee recovery of an unfinished MP4 after a forced process kill. Opening the app never starts capture automatically; recording requires its Start action. Live transcript and meeting detection are not part of this release.

**Renderer bridge.** [The sandboxed preload](../../src/preload.js) exposes `window.bloom`. [registerIpc](../../src/main/ipc.js) resolves the sender through `BrowserWindow.fromWebContents` and the window managers’ `roleOf`. An unknown or closed window has no role. Below, **interactive** means main (workspace and settings), panel, bar or onboarding. All seven surfaces receive the same methods. Main enforces the roles. The preload replaces falsy command and UI arguments with an empty object.

| Channel | Preload method | Main handler and checks |
|---|---|---|
| `bloom:get-state` | `getState()` | No arguments. Camera gets `camera.state()`, card gets `card.view()`, coach and interactive windows get `appState.withPrefs(engine.getState())`. Otherwise null. |
| `bloom:screen-preview` | `screenPreview()` | No arguments. Only onboarding calls `screenPreview.capture()`. Otherwise null. |
| `bloom:source-previews` | `sourcePreviews()` | No arguments. Bar, panel and main call `sourcePreviews.capture(engine.getState())`. Otherwise null. |
| `bloom:command` | `command(name, args)` | Interactive senders only. Calls `engine.command` with the checks below. IPC also remembers an accepted screen choice, saves up to 500 characters of a string practice goal and associates a newly started onboarding session with its window. |
| `bloom:copy` | `ui(name, args)` | Main only. Returns a promise of a boolean. Checks a non-array object and the three named actions below. |
| `bloom:ui` | `ui(name, args)` | Other actions go to the window handler. Requires a string name and a non-null, non-array object. Unknown actions do nothing. |
| `bloom:state` | `onState(listener)` | Main to renderer. `state.js` broadcasts snapshots. Camera and card send their own limited state. |
| `bloom:view` | `onView(listener)` | `windows.js` sends the pending view to main when ready. |
| `bloom:bar` | `onBar(listener)` | `bar-window.js` and `windows.js` send position, visibility and control messages to the bar or main. |
| `bloom:collection-action` | `onCollectionAction(listener)` | The collection menu sends `{ action, id }` to the requesting main window if still live. Copy ID stays in main. |

The four subscriptions pass only the payload to the listener and return an unsubscribe function. They do not validate the callback or payload. They never expose Electron’s event object.

**Window actions.** The first three rows use `bloom:copy`. The rest use `bloom:ui`. A dash in the argument column means the handler reads no fields. Unless noted, surplus fields are ignored.

| Action | Role and handler | Argument check |
|---|---|---|
| `copy-command` | Main → clipboard | String key owned by `COMMANDS`. |
| `copy-turn` | Main → clipboard | String id and kind, ready turn with string Markdown. |
| `ask-ai` | Main → clipboard, then optionally `openLink` | String id, ready record with video ID, app one of copy, claude or chatgpt. Recheck the window before opening chat. |
| `collection-menu` | Main → `collectionMenu` | String id matching a collection. |
| `main-ready`, `check-update`, `install-update` | Main → `mainRendererReady`, `updates.check`, `updates.install` | — |
| `dock-slot` | Main → `setDockSlot` | Finite x, y, width and height. |
| `open-link` | Main → `openLink` | String key, named HTTPS destination on an allowed host. |
| `card` | Card → `card.act` | String action. Handles close, copy, open, make and delete for its current record. |
| `camera-drag`, `camera-drop`, `camera-size`, `camera-menu` | Camera → drag, drop, set size or show bar menu | Finite dx and dy for drag. Size s, m or l via preferences. No fields for drop or menu. |
| `bar-drag`, `bar-reach` | Bar → `dragBar`, `barReach` | Truthy start, move or end. Finite dx and dy or cursor movement. Reach requires finite up, down, left and right, clamped to 0–2,000. |
| `bar-keyboard`, `bar-pointer`, `bar-close`, `bar-hidden` | Bar → keyboard, pointer, close or clear previews | Coerce on or inside to boolean for the first two. No fields for the others. |
| `bar-count`, `bar-note` | Bar or main → `setCounting` or `noteOnBar` with mark fallback | Coerce on to boolean for count. No fields for note. |
| `camera-set`, `camera-pick` | Bar or main → `camera.set` and broadcast | Set validates camShape, camSize or camMirror through preferences. Pick accepts a string id up to 200 characters and enables the camera. |
| `panel-height` | Panel → `resizePanel` | Finite height. |
| `get-api-key`, `relaunch` | Main or onboarding → fixed console URL. Only onboarding → restart | — |
| `reduced-motion` | Interactive or coach → windows and tray | Boolean value. |
| `set-pref` | Interactive → `prefs.set` | String key. [Preferences](../../src/main/prefs.js) checks known keys, types, choices, coordinates and lengths. |
| `open-main`, `open-preferences`, `close-panel`, `show-panel`, `open-onboarding` | Interactive → window manager | Optional string view and id for open-main. No fields for the others. |
| `copy-link`, `download` | Interactive → `copyRecordingLink` or downloads | Copy looks up id or latest result and optional string version, then checks the ready playback URL. Sample uses a fixed link. Download requires a string id outside sample mode. |
| `open-settings`, `preview-help`, `quit` | Interactive → system settings, About or quit | Key mic selects microphone, everything else selects screen. No fields for About or quit. |
| `onboarding-done` | Interactive → save completion and show bar | No fields. Outside sample mode require sign-in, screen permission and microphone permission if enabled. |

**Engine commands.** [The production dispatcher](../../src/engine/videodb/engine.js) rejects calls after disposal. [validCommand](../../src/engine/videodb/validate.js) requires an own command name of type string and a non-null, non-array object before dispatch to `commands[name](args)`. Only the empty-object group rejects all extra fields. An ID is a nonempty string up to 180 characters. Text limits below count JavaScript string units. The development [sample dispatcher](../../src/engine/sample/index.js) checks its own command table and [sample arguments](../../src/engine/sample/validate.js) separately.

| Handler names | Checked fields |
|---|---|
| `signInWithBrowser`, `cancelSignIn`, `signOut`, `checkConnection`, `refresh`, `checkPermission`, `prepareRecorder`, `refreshSources`, `refreshWindows`, `start`, `stop`, `pause`, `resume`, `newRecording`, `discardRecording`, `showLastTip`, `seenCoach`, `closeCollection` | Empty object. |
| `signIn` | Nonblank key up to 4,096. |
| `setCamera`, `setWindowHidden`, `muteCoach`, `setPractice` | Boolean value, or boolean on for setPractice. |
| `setMuted`, `setPermission`, `setSource` | Boolean value for mic or systemAudio (permission uses mic or screen). Source also accepts an ID value for screen or microphone. |
| `chooseWindow`, `switchWindow` | ID in id. Only chooseWindow allows an empty string. |
| `configure` | Required sources object with only boolean mic, systemAudio or camera entries. Optional boolean autoTranscribe, quality 720p or 1080p, practiceGoal up to 500, lastDisplay with string id and name up to 180 and 200. |
| `setPurpose`, `setPracticeGoal`, `search`, `mark` | Text up to 180, 500, 300 or 500 respectively. For mark, text and finite nonnegative at are optional. |
| `restoreDiscarded`, `recordAnotherTake`, `openRecording`, `openCollection`, `deleteCollection`, `reconcileCollectionAction`, `deleteRecording`, `reconcileRecording`, `requestTranscript`, `summarise`, `useOriginal`, `closeAgent`, `prepareScreen`, `retryTake`, `retryRecording`, `resumeUpload` | ID in id. |
| `renameCollection`, `renameRecording` | ID and nonblank text up to 120 or 180 respectively. |
| `removeVersion`, `recordTake`, `turnInto` | ID plus a version ID, finite nonnegative from with optional boolean onTake, or kind guide, bug, pr, message or agent respectively. |
| `askAgent` | ID, nonblank request up to 1,000, non-null object current with JSON length under 20,000, optional finite nonnegative playhead and boolean onTake. |
| `makeVersion` | ID and boolean silences, subtitles, title and chapters. The validator checks optional recipe and style choices, text and endText up to 80 each, boolean options, crop bounds, timed trim, up to 50 zooms and 50 hides, 100 manual intervals and 400 finite nonnegative keep times. |
