# Configuration

## Sign-in and cloud access

Setup signs in with **Sign in with VideoDB**, the only way in: the console's OAuth 2.1 sign-in with PKCE opens in the browser and returns to a one-time loopback address on `127.0.0.1`. The console's access token lasts 30 days and has no refresh token. Record.md keeps it with the VideoDB user it belongs to, so the account (and the recorder's owner name for its recordings) stays the same across sign-ins. Record.md uses its own public client ID for the production console (`https://console.videodb.io`), registered as "Record.md by VideoDB" (PKCE, no secret) and built into `src/engine/videodb/browser-sign-in.js`; only for a console without one would it register itself (RFC 7591) and keep that registration in `sign-in-client.json`. The main process validates the sign-in with VideoDB before saving it in local `credentials.json` (version 2). A version 1 file, from a copy that was signed in with an API key, is still read. Record.md stores the credential without Keychain encryption, using an owner-only file (0600) and directory (0700) on POSIX systems. The credential is never included in renderer state or logs. Processes running as the same user can read the file. Recording requires a signed-in account and a connection: each Start asks VideoDB to authorise the recording, and an AI Assist take also opens a live session; see [Recording](videodb-integration.md#recording-managed-mode). Sign out from **Record.md → Sign Out** or Settings.

Recordings are stored in a private **Record.md Recordings** collection in the signed-in VideoDB account. The contract with VideoDB is in the [VideoDB boundary reference](videodb-integration.md).

## Files

Record.md keeps its data in the `Record.md` folder under the system application-support directory (`~/Library/Application Support/Record.md` on macOS). It never opens the folder used by releases up to 2.3.0, and nothing is migrated from it.

| Path | Purpose |
|---|---|
| `prefs.json` | Saved preferences: appearance, recording defaults (quality, chime, controls in recordings, what happens when a recording finishes), the camera picture's settings, the speaker notes, AI Assist's last goal and where its tips show, notifications, open at login, setup completion, the version that ran last, Share usage data and its consent ID (`usageGeneration`, made again at each opt-out). AI Assist mode itself is not saved: it is off at each launch. Written as the sign-in is: whole, owner-only (0600), and never into a data folder replaced while Record.md runs |
| `analytics/` | Usage data, in a release build while Share usage data is on: `queue.json` (events not sent yet, at most 2,000 and 7 days) and `state.json` (the install's random ID, whether the first recording was ready, whether the last run ended cleanly). Owner-only. Deleted when Share usage data is turned off; see [Usage data](#usage-data) |
| `updates/` | A downloaded update until it is in place, and how earlier installs went; see the [runbook](../runbook.md#publish-an-update) |
| `videodb-prod/` | The local credential, operation receipts and cached library metadata; see [persistence](videodb-integration.md#persistence-and-errors) |

`library.json` in `videodb-prod/` keeps each account's recordings by its scope fingerprint. A refresh never removes a recording because VideoDB's list left it out; see [persistence](videodb-integration.md#persistence-and-errors). Signing out keeps every account's entry, so the versions, marks and notes held only here are there again at the next sign-in; removing them means a [reset](../runbook.md#reset-local-state).

On the Mac, once Bloom (`com.videodb.bloom`) is no longer installed or running, Record.md moves Bloom's caches, preferences, saved state and logs to the Trash once (deleting one only if the Trash refuses it), and deletes Bloom's app from the Trash. From `~/Library/Application Support/Bloom`, taken only when it holds `videodb-prod`, `videodb-dev` or `async-recorder.db`, it moves only named entries to the Trash: what Bloom wrote there (those three, `config.json`, `app.log`, `bin`, `prefs.json`, `logs`, `updates`) and the standard Electron and Chromium folders and files. Anything else stays, and the folder goes only once it is empty. The list is `BLOOM_SUPPORT_ENTRIES` in `src/main/after-update.js`.

A recording's media is the recorder's: it keeps it until VideoDB confirms the recording and then clears it, so no copy of a sent recording is left behind. Record.md keeps no file, path or list of files; a `local-recordings.json` left by 2.3.12 or earlier is no longer read. Automated runs use a separate `Record.md Test` folder so they never read a person's data.

## Environment and flags

The packaged macOS app reads its update feed from `https://artifacts.videodb.io/record.md/latest-mac-v2.json`, and from `latest-mac.json` beside it while the first is not published (see [Publish an update](../runbook.md#publish-an-update)); `RECORD_MD_UPDATE_FEED` points it at one feed elsewhere, for testing a release; only a test build (`RECORD_MD_TEST_BUILD=1`, which marks the packaged `package.json` with `recordMdTestBuild`) or a run from source reads it, and a packaged release ignores it. The feed must match the key bundled with that copy. Windows and Linux rehearsal builds can use a separate test identity.

The Linux package reads `https://artifacts.videodb.io/record.md/latest-linux.json` and the Windows app `https://artifacts.videodb.io/record.md/latest-win.json`, both signed with the same release key. Only a packaged copy outside automated runs checks for updates. It updates itself only where it can replace itself: on Windows, the folder the per-user installer made, with `Uninstall Record.md.exe` beside the app; on Linux, `/opt/Record.md` with the package's root-owned update helper and `pkexec`; on the Mac, see the [runbook](../runbook.md#publish-an-update). Elsewhere Settings › General offers no Check for updates. See the [Linux and Windows build and update instructions](../runbook.md#build-and-install-locally).

Every copy of Record.md, packaged or run from source, uses VideoDB's production servers: the API at `https://api.videodb.io` and the console at `https://console.videodb.io`. There is no setting or flag for other servers.

| Flag | Effect |
|---|---|
| `--toggle-recording`, `--mark-recording` | Linux desktop shortcut commands for starting or stopping capture and marking the current recording |
| `--light`, `--dark` | Force a theme for review |
| `--skip-onboarding`, `--open-main`, `--open-preferences`, `--keep-open` | Start at a given surface, or stop the tray panel closing on blur, for review |
| `--fresh` | Automated run: in-memory preferences, separate data folder, no activation |
| `--fixture` | Automated run: the real engine on a fake service and recorder |
| `--capture-visible` | Leave the main window and the tray panel in the system's screenshots and recordings during a recording too, for checks that use them |

Pass flags after `--`, for example `npm start -- --dark`. Each flag can also be set as an environment variable, `RECORD_MD_<FLAG>=1` with dashes as underscores. A packaged app ignores `--fresh`, `--fixture`, `--skip-onboarding`, `--keep-open` and `--capture-visible`.

### Build-time settings

The build and release scripts read these environment variables; an installed Record.md does not.

| Variable | Effect |
|---|---|
| `RECORD_MD_ATTEMPT` | Positive integer shared by all builds and release preparation for one attempt. Choose a new number for every rebuild |
| `RECORD_MD_APPROVED_SHA` | Full fetched release branch SHA from the approval record for `verify-live.js` |
| `RECORD_MD_APPROVED_MANIFEST` | SHA-256 of the approved attempt record, taken from the same approval |
| `RECORD_MD_SIGNING_SHA1` | Selects an approved Mac fingerprint from `build/release-identity.json` for the release line. Defaults to its first entry |
| `RECORD_MD_TEST_BUILD=1` | Explicit test builds only. Outputs go in `dist-test/builds/v<version>/<platform>/`. Release builds and preparation reject all `RECORD_MD_TEST_*` variables, walkthrough overrides, `RECORD_MD_UPDATE_FEED` and `RECORD_MD_UPDATE_BASE` even when empty |
| `RECORD_MD_TEST_VERSION=x.y.z` | Optional Windows or Linux test version. With test mode enabled, `node build/test-feed.js linux` or `node build/test-feed.js win32` on the Mac prepares a single signed test feed under `dist-test/test-feed/`. Never publish this folder |
| `RECORD_MD_UPDATE_KEY` | The private key file that signs the update feeds, for `build/update-key.js` (which creates it) and `build/publish-update.js`. Default: `update-signing-key.pem` in the release signing folder under `~/Library/Application Support/` |
| `RECORD_MD_UPDATE_BASE` | Required for test feeds. Use HTTP on `127.0.0.1` or `localhost` with an optional port and path |
| `RECORD_MD_ANALYTICS_KEY` | Release builds only: the Amplitude project (ingestion) key for usage data. Set it with `RECORD_MD_ANALYTICS_URL`, both or neither; without them the build sends no usage data. Test builds ignore both |
| `RECORD_MD_ANALYTICS_URL` | The https address of VideoDB's proxy that takes the events |
| `RECORD_MD_DOCK_TEST_DIR` | Set by `src/tests/dock-ui.cjs` for the Electron app it launches: the isolated data folder and blank page the Dock check uses. Not set by hand |

The release builders write `<file>.build.json` beside each installer before moving the complete folder into `dist/builds/v<version>/<attempt>/<platform>/`. The stamp ties the SHA-256 of the file to its source fingerprint, release branch, commit SHA, attempt and test status. Keep the stamp with its installer until [release preparation](../runbook.md#publish-an-update).

## Usage data

Only a packaged release build sends usage data, and only while **Settings › General › Share usage data** is on (the default; the row shows only in such a build). Its settings are put beside the app at build time as `analytics.json` (in `Contents/Resources` on the Mac, `resources` on Windows and Linux) from the build machine's environment, never from the repository: see the build-time variables below. Without that file, as in a run from source, a test build or `npm run pack`, nothing is sent. An installed copy also sends nothing with `RECORD_MD_ANALYTICS=0` in its environment, in an automated run (`--fresh`, `--fixture`) or with `CI` set.

Events and their values are a fixed catalogue, `EVENTS` in `src/main/analytics-catalogue.js`, checked when an event is queued and again before it is sent; anything else is dropped. Events go to Amplitude's HTTP V2 format at VideoDB's proxy (`src/main/analytics.js`), each with `library` `record-md-desktop/<version>`, `platform` `Desktop`, `app_version` (a release `x.y.z` only), `os_name` (`macos`, `windows`, `linux` or `other`), `os_version`, `device_model` (the processor: `arm64`, `x64` or `ia32`), a random UUID `device_id` for the install, a UUID `insert_id` for each event, and a `session_id` for the launch (its start in milliseconds). Once signed in, `user_id` is the VideoDB user ID (`u-…`), as in Call.md, and every event's properties carry `plan` (`free`, `pro` or `unknown`). VideoDB's copy of the events keys the ID with a salt of its own, marks the team's accounts, and never copies the ID itself: the app holds no salt and no list of accounts. Signed out, only `app_installed`, `app_opened` and `sign_in` are sent, and `sign_in` never carries a user; update and crash events from the first minute after launch wait for the saved sign-in. What is sent is listed for users in the [guide](../guide.md#privacy-and-data).

## Platform permissions

macOS screen recording and microphone permissions are controlled in System Settings → Privacy & Security. Screen recording also covers system audio. The camera picture needs the Camera permission, which macOS asks for the first time the camera is turned on. The camera is shown on screen by Record.md; it is not a source the recorder captures. The packaged app identity is `com.videodb.record-md`; permission behaviour can differ between development Electron and an installed Record.md build.

## Logs and diagnostics

Record.md writes one log file a day, `record.md.log`, under the `logs` folder of its data folder, and keeps 7 days and at most 50 MB. Everything the main process prints is copied in, including the capture program's lines that the SDK passes on, at most 120 lines a minute, with keys and tokens removed. **Help → Export Diagnostics…** saves a zip with a README, `report.json` (Record.md, SDK, capture and system versions, permissions, account and recording states, no keys or titles). Each `report.json` value is checked against the shape it should have (a state, a choice, an id, a version), so a device, window, collection or account name, an email address or a path that reached one of its fields is left out, and the home folder is written as `~` in every form a path takes (JSON-escaped, forward slashes, file links, percent-encoded, another case, Windows short names) and the redacted logs. Exported logs keep timestamps, levels, recognized events, error codes, versions and states. They replace paths and free text with placeholders, including unrecognized or incomplete recorder output. The original log files stay unchanged. The report lists selected settings and records only whether speaker notes and the AI Assist goal are present and how long each is (0, 1–40, 41–200 or more than 200 characters). Nothing is sent anywhere.
