# Configuration

## Sign-in and cloud access

Setup leads with **Sign in with VideoDB**: the console's OAuth 2.1 sign-in with PKCE opens in the browser and returns to a one-time loopback address on `127.0.0.1`. The console's access token lasts 30 days and has no refresh token. Record.md keeps it with the VideoDB user it belongs to, so the account (and the recorder's owner name for its recordings) stays the same across sign-ins. Record.md uses its own public client IDs, one for each console, registered as "Record.md by VideoDB" (PKCE, no secret) and built into `src/engine/videodb/browser-sign-in.js`; only for a console without one would it register itself (RFC 7591) and keep that registration in `sign-in-client.json`. The other way is a VideoDB API key, under **Use an API key instead**. The main process validates either credential with VideoDB before saving it in local `credentials.json` (version 1 for a key, version 2 for a browser sign-in). Record.md stores the credential without Keychain encryption, using an owner-only file (0600) and directory (0700) on POSIX systems. Neither credential is ever included in renderer state or logs. Processes running as the same user can read the file. Recording requires a signed-in account; nothing is asked of VideoDB when a recording starts. Sign out from **Record.md → Sign Out** or Settings.

Recordings are stored in a private **Record.md Recordings** collection in the signed-in VideoDB account. The contract with VideoDB is in the [VideoDB boundary reference](videodb-integration.md).

## Files

Record.md keeps its data in the `Record.md` folder under the system application-support directory (`~/Library/Application Support/Record.md` on macOS). It never opens the folder used by releases up to 2.3.0, and nothing is migrated from it.

| Path | Purpose |
|---|---|
| `prefs.json` | Saved preferences: appearance, recording defaults (quality, chime, controls in recordings, what happens when a recording finishes), AI Assist mode, notifications, open at login, setup completion, the version that ran last |
| `updates/` | A downloaded update until it is in place, and how earlier installs went; see the [runbook](../runbook.md#publish-an-update) |
| `videodb-dev/` or `videodb-prod/` | Per-environment local credential, operation receipts and cached library metadata; see [persistence](videodb-integration.md#persistence-and-errors) |

A recording's media is the recorder's: it keeps it until VideoDB confirms the recording and then clears it, so no copy of a sent recording is left behind. Record.md keeps no file, path or list of files; a `local-recordings.json` left by 2.3.12 or earlier is no longer read. Automated runs use a separate `Record.md Test` folder so they never read a person's data.

## Environment and flags

The packaged macOS app reads its update feed from `https://artifacts.videodb.io/record.md/latest-mac.json`; `RECORD_MD_UPDATE_FEED` points it elsewhere, for testing a release. The feed must still be signed with the release key.

The Linux package reads `https://artifacts.videodb.io/record.md/latest-linux.json`, signed with the same release key. See the [Linux build and update instructions](../runbook.md#build-and-install-locally).

Release packages (macOS and Linux) use `https://api.videodb.io`. A launch from source uses `https://api.dev.videodb.io` unless `--production` is passed.

| Flag | Effect |
|---|---|
| `--toggle-recording`, `--mark-recording` | Linux desktop shortcut commands for starting or stopping capture and marking the current recording |
| `--production` | Use the production API from source |
| `--light`, `--dark` | Force a theme for review |
| `--skip-onboarding`, `--open-main`, `--open-preferences`, `--keep-open` | Start at a given surface, or stop the tray panel closing on blur, for review |
| `--fresh` | Automated run: in-memory preferences, separate data folder, no activation |
| `--fixture` | Automated run: the real engine on a fake service and recorder |

Pass flags after `--`, for example `npm start -- --production`. Each flag can also be set as an environment variable, `RECORD_MD_<FLAG>=1` with dashes as underscores. A packaged app ignores `--fresh`, `--fixture`, `--skip-onboarding` and `--keep-open`.

### Build-time settings

The build and release scripts read these environment variables; an installed Record.md does not.

| Variable | Effect |
|---|---|
| `RECORD_MD_TEST_VERSION=x.y.z` | `build/windows.cjs` and `build/linux.cjs` give the build this version instead of `package.json`'s, making a test copy for trying an update. With `--only linux` or `--only win32`, `build/publish-update.js` names this version in a test feed. A test copy is never published |
| `RECORD_MD_TEST_SERVERS=dev` | With `RECORD_MD_TEST_VERSION` only: the test copy uses VideoDB's development servers instead of production. The Windows and Linux builds refuse it without a test version |
| `RECORD_MD_UPDATE_KEY` | The private key file that signs the update feeds, for `build/update-key.js` (which creates it) and `build/publish-update.js`. Default: `update-signing-key.pem` in the release signing folder under `~/Library/Application Support/` |
| `RECORD_MD_UPDATE_BASE` | The address `build/publish-update.js` writes into the feeds for each version's files, for a feed served from elsewhere while testing. Default: `https://artifacts.videodb.io/record.md` |
| `RECORD_MD_DOCK_TEST_DIR` | Set by `src/tests/dock-ui.cjs` for the Electron app it launches: the isolated data folder and blank page the Dock check uses. Not set by hand |

The Windows and Linux builds write `<file>.build.json` beside the file they make in `dist/` (`build/source-stamp.cjs`): `source`, a SHA-256 fingerprint of `package.json`, `package-lock.json`, `src/`, `build/` and `vendor/`; `test`, whether `RECORD_MD_TEST_VERSION` was set; and `servers`, `production` unless `RECORD_MD_TEST_SERVERS` named others. `build/publish-update.js` refuses for a release a file without its stamp, a test copy, one on other servers, or one whose fingerprint differs from the checkout it publishes from. See the [runbook](../runbook.md#build-and-install-locally).

## Platform permissions

macOS screen recording and microphone permissions are controlled in System Settings → Privacy & Security. Screen recording also covers system audio. The camera picture needs the Camera permission, which macOS asks for the first time the camera is turned on. The camera is shown on screen by Record.md; it is not a source the recorder captures. The packaged app identity is `com.videodb.record-md`; permission behaviour can differ between development Electron and an installed Record.md build.

## Logs and diagnostics

Record.md writes one log file a day, `record.md.log`, under the `logs` folder of its data folder, and keeps 7 days and at most 50 MB. Everything the main process prints is copied in, including the capture program's lines that the SDK passes on, at most 120 lines a minute, with keys and tokens removed. **Help → Export Diagnostics…** saves a zip with a README, `report.json` (Record.md, SDK, capture and system versions, permissions, account and recording states, no keys or titles) and the redacted logs. Nothing is sent anywhere.
