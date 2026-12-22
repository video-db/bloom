# Build, install, verify and rollback

## Prerequisites

Use Node.js 22 and npm. Recording requires a VideoDB account and network access. macOS packaging uses the Apple signing tools invoked by `build/afterPack.js`.

## Run from source

```bash
npm ci
npm start
```

`npm start` runs Record.md with the real engine against VideoDB's production servers, as a packaged app does; there are no other servers to choose. First launch opens setup, where **Sign in with VideoDB** is the only way in: VideoDB's sign-in page opens in the browser and setup comes back signed in (**Create a VideoDB account** opens the VideoDB console if you need one). Then grant screen recording (which also covers system audio) and, optionally, the microphone. The sign-in is validated and saved locally without Keychain prompts. Updating from encrypted storage requires signing in once; see the storage details in the configuration reference. Flags and file locations are in the [configuration reference](reference/configuration.md).

Record.md remains in the macOS Dock while it is running. The tray icon appears only after sign-in, required permissions and setup completion. Until then, the recording shortcut opens setup, and the Recordings and Settings menu actions are unavailable. Signing out removes the tray, closes the main window and returns to setup. Active capture controls remain available to stop or recover an existing recording.

Record.md refreshes available displays and audio devices after a permission grant and whenever the tray panel opens. With more than one display, use the arrow beside the screen icon to choose one; with one display, it is selected automatically. If devices were connected or removed, close and reopen the tray to refresh the choices.

Start recording only after choosing the intended display or window and audio. Nothing captures automatically. Close a selected window or disconnect the selected display during the count, then retry twice with the shortcut. Verify nothing records until you choose again and that the resulting video shows only the chosen source. Audio turned off in the tray is omitted from the recording. On Stop the tray shows the recording as Processing and Start is available again at once; when processing ends the recording is ready, then verify playback and the copied link. Transcript readiness is separate. While a recording is processed the tray shows the recorder's progress ("Processing 43%"), which covers sending and VideoDB's work and stays below 100 % until the recording is ready, then briefly "Making it playable". If the recorder cannot deliver it, the recording moves under "Waiting for a better connection" and Record.md hands it back to the recorder after 1, 5 and 15 minutes, then every 30 minutes and at every launch; there is no Recover. Only a recording the recorder no longer has shows "Can’t be processed". Neither blocks recording or quitting. New recordings are transcribed once processed when “Transcribe new recordings” is enabled (on by default); this can spend credits. The summary request also suggests a short content-based name for date-named Record.md recordings; custom names are kept. Recordings without usable transcript content keep their date names. Existing missing transcripts can be prepared with Add. After an accepted request, Try again reads its result without submitting another indexing request. Downloads use a save dialog. Rename and delete reach VideoDB; delete asks first and has no Undo.

The recorder keeps a recording until VideoDB confirms it, then clears its copy; use Download to keep one. A recording still being delivered is picked up by the recorder at the next launch for the account that made it. Recordings that 2.3.14 or earlier had not sent are not carried over. There is no server-recording fallback. A recording cut short by a crash or a forced quit is salvaged by the recorder at its next start and delivered as partial.

## Automated checks

Run `npm test` for the state, engine, recorder-adapter and service tests. They use controlled Electron objects and a fake SDK: no network requests, no capture. Native notification delivery still needs an installed platform check.

The public text test checks tracked files, including its own source. To check private terms too, set `RECORD_MD_PRIVATE_TERMS_FILE` to a file outside the repository before running `npm test`. Use one case-insensitive JavaScript regular expression per line without delimiters. Blank lines are ignored. With the variable unset, only the local check is skipped.

With Playwright available, run the Electron walkthroughs one at a time (the app enforces one instance), each with `light` and `dark`:

| Command | Covers |
|---|---|
| `node src/tests/app-ui.cjs light` | The tray panel through every recording state, the corner card after Stop (Copy when ready, the ⋯ menu, close) and the other two choices of When a recording finishes, Ask AI, Copy for AI, Turn into (a bug report written, kept, copied and written again), Settings' AI apps and the menu's AI Apps…, the main window (the recording page in Watch and Make, making a version, playing, copying and removing it) and Settings, with a fake recorder and a fake editor |
| `node src/tests/window-ui.cjs light` | The floating camera (drawn without opening the camera), then recording a single window: named, switched, hidden and shown, the recording bar, paused, stopped |
| `node src/tests/bar-ui.cjs light` | The recorder bar: shown when the app is opened, fixed window and page-driven drag, sources switched in place, the chooser (screens and windows), Esc, the count-in and its cancel (a double-click does not cancel it), the same bar as the recording's controls, gone on Stop |
| `node src/tests/quit-ui.cjs` | Quitting while a recording is being processed exits with no question |
| `node src/tests/onboarding-ui.cjs light` | First run with a fake service and recorder: Sign in with VideoDB waiting, refused and offline, automatic advance, recorder failure, reopen, optional microphone, hand-off to the menu bar |
| `node src/tests/practice-ui.cjs light` | AI Assist mode (Practice in the code) with a fake recorder and the sample coach: the switch, goal and presets in the panel, a tip card above the recording bar, tips in the panel, the Feedback tab after Stop, the Settings section, and another take with the same goal |
| `node src/tests/sign-in-ui.cjs light` | Setup's Sign in with VideoDB with a stand-in browser: waiting, open again, cancel, cancelled in the browser, connected, and no key field |

On macOS, `node src/tests/dock-ui.cjs` checks native Dock visibility through tray creation/show/hide, workspace/setup and window closure, plus preservation of accessory mode for background automation. It uses isolated blank windows without accounts or capture.

The app and onboarding walkthroughs run the real engine against a fake service and recorder (`--fixture`). Neither contacts VideoDB, looks at the screen or opens the microphone, and the fixture mode is ignored by packaged builds. Set `RECORD_MD_ELECTRON_PATH` and `RECORD_MD_PLAYWRIGHT_MODULE` if the tools are not installed in this checkout. Screenshots are saved under `.context/` (override with `RECORD_MD_UI_EVIDENCE`); look at them after a change to what a person sees.

### The real recorder

`node src/tests/recorder-check.cjs` was written for the earlier standalone recorder and does not run against the managed recorder Record.md uses after 2.3.12, which hands no file back to read; until it is reworked to read the processed video, check a real recording through Record.md itself. It checks what a fake recorder cannot: it opens two test windows that show the time as coloured columns, records them with the real recorder in standalone mode, and reads the time back out of each frame. It reports how soon after Start the first frame is from, whether a paused stretch stays in the file as a held picture or is cut out (and so whether the pause positions Record.md stores match the file), that the window list has the test windows, that switching and hiding a window show in the file, that a window lying on top of the recorded one is not in a window recording, and whether the recorder's display ids match the system's. Add `--display` to also record the main display for three seconds (everything on it), and `--keep` to keep the files.

It needs the Mac unlocked, Screen Recording allowed for the terminal, Record.md quit (one recorder runs at a time) and ffmpeg. Nothing is sent anywhere and the files are deleted at the end. A locked Mac offers no displays, so the check refuses to run on one. It exits 0 when every check passes, 1 when one fails and 2 when it could not run.

For a change that must not alter any screen, set `RECORD_MD_STYLE_SNAPSHOT=1` and a different `RECORD_MD_UI_EVIDENCE` folder before and after; each screenshot then also saves every element's computed style and box. `node src/tests/helpers/compare-styles.cjs <before> <after>` lists what differs.

## Build and install locally

1. Confirm the branch and `package.json` version. The current version is 3.0.1; main can have a different version.
2. Install dependencies with `npm ci`.
3. Build an unpacked app with `npm run pack`, or local test DMGs with `RECORD_MD_TEST_BUILD=1 npm run dist`. Test DMGs go in `dist/test-mac/` and may be signed ad hoc. For release builds see [Publish an update](#publish-an-update). The macOS installer configuration builds arm64 and x64 with DMGs named `record.md-<version>-mac-<arch>.dmg`.
4. Select the artifact matching the Mac architecture (`uname -m`: arm64 for Apple Silicon, x86_64 for Intel; x64 and AMD64 mean x86_64).
5. Quit Record.md through its tray menu. Move the existing `/Applications/Record.md.app` to Trash, then mount the local DMG and drag Record.md to Applications. Do not copy it over a running app.
6. If macOS blocks the locally built app, run `xattr -cr /Applications/Record.md.app`, then launch it. Local builds use ad-hoc signing and are not notarised releases.
7. Complete setup and permissions, then perform the checks below.

Data from releases up to 2.3.0 is not migrated; sign in again after installing. No data deletion is needed to replace the application bundle.

The packaging hook verifies the Electron executable, recorder and recorder library against each target architecture. Cross-building downloads the target recorder from the SDK’s pinned artifact URL, verifies its SHA-256 and replaces only the packaged copy before signing. ARM64 and x64 DMGs are separate artifacts; renaming a file does not change its version or architecture.

For Windows and Linux update rehearsals, run `RECORD_MD_TEST_BUILD=1 node build/test-feed.js init` once on the Mac before building either test version. Keep the test private key there. Copy only `dist/test-keys/public.pem` to the same relative location on Ubuntu. Test builds substitute that public key in their temporary copies. Bring each installer and its test stamp back together. Set `export RECORD_MD_UPDATE_BASE=http://127.0.0.1:8000` when preparing a test feed. Serve the marked `dist/test-feed/` folder on the test client’s loopback interface and point `RECORD_MD_UPDATE_FEED` at its platform JSON. Production copies reject these feeds.

Record.md for Linux is built on an Ubuntu 22.04 x64 machine with Node 22 and npm, so the package also installs on newer Ubuntu. For a test run `RECORD_MD_TEST_BUILD=1 node build/linux.cjs /path/to/capture-linux-x64.tar.gz` with the hosted 0.3.7 Linux recorder archive; the build checks the archive against the checksum SDK 0.4.3 pins, installs the lockfile-pinned SDK in a temporary copy of the checkout and produces `dist/record.md-<version>-linux-x64.deb`. `RECORD_MD_TEST_VERSION=x.y.z` gives a test copy its own version for trying an update; never publish one. Both the Linux and Windows builds write `<file>.build.json` beside their file (a fingerprint of the code it was built from, and whether it is a test copy); copy it into `dist/` with the file, since `build/publish-update.js` refuses a file without one, a test copy, or one built from other code than the checkout it publishes from. The package installs Record.md in `/opt/Record.md`, with the update helper `resources/install-update` (from `build/linux/`, root's once installed) and the polkit action that words the password prompt (`/usr/share/polkit-1/actions/com.videodb.record-md.update.policy`). Install with `sudo apt install ./record.md-<version>-linux-x64.deb` and run `record-md` in the desktop session.

For a release, copy the release `.deb` and its `.build.json` into `dist/` on the Mac that holds the release signing folder before running `node build/publish-update.js`, which puts it in `v<version>/` with the Mac files, with its update zip (`record.md-<version>-linux-x64.zip`, the package alone: VideoDB's artifacts publisher takes only zips as update packages), and signs `latest-linux.json` naming the zip. An installed Record.md checks that feed 3 minutes after it opens and every 4 hours, downloads and checks the zip, takes the package out of it (with Python; Ubuntu has no `unzip` by default), and installs it when Record.md quits: the helper checks it again (SHA-256 from the feed, package name, architecture, version, newer than the installed one) and installs it with apt after Ubuntu asks for the administrator password. `RECORD_MD_TEST_BUILD=1 node build/test-feed.js linux` makes a Linux-only folder for testing an update from a local feed (`RECORD_MD_UPDATE_FEED`); never publish it.

Record.md for Windows (x64, Windows 10 and later) is built on the Mac that holds the release signing folder. For a test, `RECORD_MD_TEST_BUILD=1 node build/windows.cjs` makes `dist/record.md-<version>-win-x64.exe`, a one-click per-user installer into `%LOCALAPPDATA%\Programs\record-md` that needs no administrator. It installs the packages in a temporary copy of the checkout with install scripts off, puts in the SDK's Windows capture program (`capture.exe`, `recorder.dll`) from the address and SHA-256 SDK 0.4.3 pins, and has electron-builder make the installer. The installer is not code-signed (no Windows certificate yet), so SmartScreen warns the first time. `RECORD_MD_TEST_VERSION=x.y.z` makes a test copy. For a local update test use `RECORD_MD_TEST_BUILD=1 node build/test-feed.js win32`. With a release installer in `dist/`, `node build/publish-update.js` puts it in `v<version>/` with its update zip (`record.md-<version>-win-x64.zip`, the installer alone) and signs `latest-win.json` naming the zip; an installed Record.md downloads and checks the zip, takes the installer out with Windows' own `tar.exe`, and runs it silently (`/S`) as Record.md quits, then opens again. On Windows and Linux the windows keep the system's title bar and the menu bar appears with Alt (Help → Export Diagnostics…).

On Wayland, single-window capture opens the desktop window picker. Test choosing a second window during capture, muting and restoring a microphone, and opening the camera bubble with a webcam attached. The global start/stop and mark shortcuts use the desktop’s GlobalShortcuts portal on native Wayland. On GNOME versions without that portal, bind custom keyboard shortcuts to `record-md --toggle-recording` and `record-md --mark-recording` in Keyboard settings. Verify them with another application focused.

For an Apple Silicon test installer only, run `RECORD_MD_TEST_BUILD=1 npm run dist -- --mac dmg --arm64`. Packaged builds, like a run from source, use VideoDB's production servers. This command creates a local installer and publishes nothing. Without the release identity the app bundle and its nested code are ad-hoc signed; it is not Developer ID signed or notarised. The build fails if the signature does not bind `com.videodb.record-md`, its Info.plist and resources. Verify an unpacked build with `RECORD_MD_TEST_BUILD=1 node build/verify-mac-signature.js dist/test-mac/mac-arm64/Record.md.app`. Ad-hoc signing does not guarantee permission continuity across rebuilt versions. Record the source commit and `shasum -a 256 dist/test-mac/record.md-<version>-mac-arm64.dmg` with each test handoff, because local checkpoints can share a package version.

To retest macOS permissions, quit Record.md and run `tccutil reset ScreenCapture com.videodb.record-md` and `tccutil reset Microphone com.videodb.record-md`. This leaves credentials and recordings intact. Older helper-only-signed builds may also have generic executable entries in System Settings; remove those entries there before testing the corrected installer. Do not reset permissions for every app. Screen/system audio uses one Record.md entry; microphone has its own macOS permission.

For test feedback, report issues in [the Record.md repository](https://github.com/video-db/bloom/issues) with the source commit, macOS version, Mac architecture, steps, expected result and actual result. Include redacted screenshots when useful; omit account keys, signed playback URLs and recordings. Record the result of each acceptance step below before treating the build as verified on a real account.

## Verify

Use `node --check <file>` for main-process, engine, preload and build scripts (CommonJS), and `node --input-type=module --check < <file>` for scripts under `src/ui/` (browser ES modules). Then run the automated checks above.

On the actual target platform, with a test account and a screen you are content to record:

1. Launch and confirm setup appears on first run only, and the tray icon appears when setup completes.
2. Sign in with VideoDB in the browser; confirm setup offers no other way in, and that cancelling in the browser leaves setup ready to sign in again with a plain message.
3. Grant permissions, choose a display or a single window, and record a short sample with the microphone and system audio on. Check both are in the recording and that a source turned off is absent.
4. Pause and resume, add a mark, then Stop. Wait through saving and confirm the tray shows the finished recording.
5. Turn the camera on from the tray: macOS asks once, then a round picture appears bottom left. Drag it (near an edge it settles against it), change its size and, from its ⋯ (which opens the bar's camera list), its shape and mirroring, record the display and confirm the picture is in the recording and the list is not; record a single window and confirm it is not.
6. Open the main window: check that the video plays and keeps playing when you change tab, that the timeline's chapters, marks and playhead follow it and that clicking or dragging the timeline moves the video, then check playback speed and full screen, the copied link, the transcript for a sample with speech, rename, download and delete.
7. Record a second time. Quit while it is still recording and confirm Record.md asks first; quit while it is being processed and confirm Record.md quits at once; reopen and confirm the recording becomes ready.
8. Open a recording with speech, switch to Make, and make one version in each title style with an end card. Confirm each plays in Watch, that Original is one click away and that Copy link copies what is playing.
9. Check both themes, native tooltips, both global shortcuts (start or stop, mark a moment) and notifications.
10. Repeat in a packaged build on each supported Mac architecture.

Redact keys, tokens and recording URLs before sharing any diagnostic output.

## Publish an update

A packaged Record.md checks `https://artifacts.videodb.io/record.md/latest-mac.json` three minutes after launch and then every four hours. When the feed names a newer version and its signature verifies, Record.md downloads that version's zip in the background, checks it, and puts it in place when Record.md is not in use (nothing recording, being sent or being made, no Record.md window open, the Mac untouched for a minute; or half an hour away with a window open), reopening to the menu bar. Otherwise it goes in when the person next quits Record.md. Nothing waits on it. From 2.3.13, Settings → General shows the status beside the version, with Check for updates, which becomes Restart to update once a newer Record.md is downloaded and checked; Restart to update waits while a recording is being made or processed.

1. Once, on the Mac that builds releases:
   - `node build/update-key.js` creates the key that signs the update feed, and prints the public key, which must match `src/main/update-key.js`.
   - `node build/signing-identity.js` creates Record.md's own code-signing certificate in a keychain of its own. Then trust it for code signing on that Mac, which asks for the Mac's password once: `security add-trusted-cert -r trustRoot -p codeSign -k ~/Library/Application\ Support/bloom-release/bloom-signing.keychain-db ~/Library/Application\ Support/bloom-release/bloom-signing.cert.pem` (export the certificate first with `security find-certificate -c "Bloom Release Signing" -p <keychain> > <cert.pem>`).
   - Both live in `~/Library/Application Support/bloom-release/` with their passwords. Keep a copy of that folder somewhere safe and never commit it. A lost update key means people install the next version by hand; a lost certificate means every Mac grants Record.md's permissions once more.
   - In VideoDB's artifacts publisher, Record.md's settings declare both macOS DMGs and both macOS update zips as required, and hold the public update key; set these once. A release with Windows and Linux also declares `win/x64.exe`, `win/x64.zip`, `linux/x64.deb` and `linux/x64.zip`: the publisher refuses a file whose target is not declared, and takes only zips as update packages.
2. After the version and lockfile land on main, choose a fresh positive attempt number. Set `export RECORD_MD_ATTEMPT=1` (replace 1 with that number) on both hosts. Keep `dist/attempts/` across builds. Each target reserves its number before packaging. Use a new number and rebuild every target after a failed build or repack.
   - Use clean Git checkouts with the same fetched `origin/main` and Node 22. Run `npm ci`. Preflight checks the commit, versions, SDK tarball against the lock and bundled Ed25519 key against the release line’s SHA-256 of the DER-encoded public key (SPKI) in `build/release-identity.json`. Unset test variables and update address overrides. The Mac must list the release line’s approved fingerprint from `build/release-identity.json` in `security find-identity -v -p codesigning` for the signing keychain. Verify both signing backups and rehearse recovery before relying on them.
   - On the Mac run `npm run dist` and `node build/windows.cjs`. On Ubuntu x64 run `node build/linux.cjs /path/to/capture-linux-x64.tar.gz` and bring back the Debian package and its matching `.build.json` to `dist/` on the Mac. Keep the private update key on the Mac.
3. Run `node build/publish-update.js` on the Mac. It repeats preflight, checks the private update key against the bundled key and verifies the build stamps. It checks the signature, leaf certificate, version and architecture inside each mounted DMG and extracted update ZIP and compares the two app hashes per architecture before signing any feed. Inspect `dist/release/attempt.json` for the full main commit, version, attempt, UTC time and all 20 file records. The Mac signer identifies the enclosed app. A null signer means the file has no separate signature. Keep this record private. A failed run may leave an earlier release in place.
4. Before approval run `git fetch origin main` and compare `git rev-parse origin/main` with the attempt’s main SHA. Stop if it moved. Record the version, attempt number, full fetched SHA and `shasum -a 256 dist/release/attempt.json` in the approval. For each publication checkpoint export `RECORD_MD_ATTEMPT`, `RECORD_MD_APPROVED_MAIN` and `RECORD_MD_APPROVED_MANIFEST` from that approval (use only the hex digests). The verifier compares the release record byte for byte with `dist/attempts/v<version>/<attempt>/attempt.json`, checks the approved digest and validates the files against the archived hashes before making any GET. Use VideoDB’s artifacts publisher only after approval. Stop at each checkpoint until the read-back succeeds. If the publisher cannot pause between stages, stop and arrange a staged publication. The verifier uses public GETs without credentials and repeats earlier comparisons. It cannot establish past upload order from a finished release.
   - Publish `v<version>/` first with eight packages (two Mac DMGs, Windows EXE, Linux DEB and their four ZIPs) and eight matching checksum sidecars. If the publisher generates sidecars, check them against the local copies. Run `node build/verify-live.js <version> files`.
   - Publish `latest-mac.json`, `latest-win.json` and `latest-linux.json` together. Run `node build/verify-live.js <version> feeds`. Each feed must match its verified local signature and packages.
   - Advance `latest-version.txt` last. Run `node build/verify-live.js <version>` to verify all 20 files at `https://artifacts.videodb.io/record.md/`. Stop on any mismatch.

Installed versions before 2.3.10 have no updater: install 2.3.10 by hand once. Record.md does not update itself from source, from a disk image, from a translocated copy (opened straight from Downloads without moving to Applications), or from a folder it cannot write to. Downloaded updates are kept in the `updates` folder of Record.md's data until they are in place.

Builds made on that Mac are signed with Record.md's certificate (the build log says "Signing with Bloom Release Signing"), so macOS keeps Record.md's permissions across updates. A local test build on a Mac without it is signed ad hoc, and macOS would forget Screen Recording at each update; Record.md then opens setup at the permissions step and says why. Never ship an ad hoc build after a certificate-signed one: the updater refuses it, and people would have to grant permissions again.

## Reset local state

1. Quit Record.md from its tray panel.
2. Remove the `Record.md` folder under the application-support directory (see the [configuration reference](reference/configuration.md#files)).
3. Relaunch and complete setup again.

Reset removes the saved sign-in, preferences and cached library metadata. It does not delete recordings from VideoDB. A recording that had not finished processing is forgotten by the reset: Record.md's list of such files is in the folder being removed, so its file is left in the recorder's folder and no longer shown.

## Rollback

Quit Record.md, remove the installed application bundle, and install the previously verified DMG. Recheck permissions and sign-in. Releases up to 2.3.0 keep their data in a different folder and do not share it with this app, so rolling back to one of them needs a fresh registration there.
