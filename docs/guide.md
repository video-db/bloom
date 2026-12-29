# Record.md guide

Everything the [README](../README.md) leaves out: what each part of Record.md does, shortcuts, platforms and their limits, where data lives, updates and uninstalling, moving from Record.md 3.0, troubleshooting, and building from source.

## Install

Download the build for your computer from the [README](../README.md#download).

| System | Installs to | Updates |
|---|---|---|
| macOS 13 or later (Apple silicon or Intel) | `/Applications/Record.md.app`, dragged from the disk image | In the background; a new version goes in when Record.md is not in use, or when you quit it |
| Windows 10 or later, x64 | `%LOCALAPPDATA%\Programs\record-md`, for you alone, no administrator needed | Downloaded in the background; the installer runs silently when you quit Record.md |
| Ubuntu 22.04 LTS or newer supported Ubuntu, x64 | `/opt/Record.md`, with the command `record-md` | Downloaded in the background; when you quit Record.md, Ubuntu asks for your password and installs it |

The recorder already required macOS 13 in 3.0.1. Starting with 3.1.0, the app also needs macOS 13 to open.

Every update is checked before it goes in: the update feed is signed, and each download must match the feed's checksum. Settings › General has **Check for updates**.

**On Record.md 3.0 or Bloom?** Updating from them isn't supported: see [Moving from Record.md 3.0](#moving-from-recordmd-30).

## Recording

- **Start and stop** from the recorder bar, the menu-bar panel, or the shortcut. Opening Record.md puts the recorder bar on your screen: choose the screen or a window, the microphone and the camera, and press Record; it counts 3, 2, 1, chimes and starts, and the same bar stays as Stop with the time and Pause, with ⋮ › Add a note…, and stays after Stop for the next recording; Close puts it away. While recording, Start over and Discard each ask first: Discard puts the recording aside, and Recordings ▸ Discarded brings it back with Restore for 7 days; Start over does the same and counts in a new recording with the same sources. While the main window is open the controls sit in its title bar instead, and come back out as the window closes, to where the bar was; a recording stopped while another app is in front leaves the bar out until you go back to the main window. ⋮ › Speaker notes opens a notepad for what you want to say, kept for the next recording and never put on a recording's timeline. On a Mac or Windows the floating bar, its notes and its menus are left out of the recording unless Settings ▸ Show the controls in recordings is on. So are the main window (with the controls in its title bar) and the menu-bar panel, from the 3, 2, 1 count until the recording stops, paused or not; between recordings they show as usual. While they are left out of the recording they are left out of screenshots and of screen sharing in other apps, such as Zoom or Meet, too. Linux cannot keep any window out of a recording; see [Platforms and limits](#platforms-and-limits). The panel shows each state plainly: starting, recording, paused, saving, finished.
- **What to record:** a display, or one window (switch or hide it without stopping), with your microphone and your computer's sound, each of which you can turn on or off. Record.md's own windows are not in the list of windows. If the chosen window closes or the display disconnects before recording starts, choose a window or display again. The shortcut also waits for your choice.
- **Notes at a moment:** while recording, ⋮ › Add a note… or the note shortcut opens a field for that moment; type a note or leave it empty, and Enter saves it. Each sits on the recording's timeline. These are yours, unlike AI Assist's tips, which VideoDB writes while you speak.
- **Camera:** an optional camera picture you can move, shown on screen while you record. When you choose another display to record, the picture moves to the same place there. It settles against the screen's edges and corners when dropped near them. The ⋯ under the pointer, or a right-click, opens the recorder bar's camera list: the cameras, Camera off, Shape (Circle, Rounded, Wide, Tall), Size and Mirror. In the docked bar, Position lets you choose a corner with a 24 px margin. With a corner button focused, the arrow keys move the picture 24 px, or 96 px with Shift. The list is not recorded.
- **AI Assist mode:** turn it on from the recorder bar (⋮ › AI Assist mode…) or the menu-bar panel, write a goal or pick a preset, and record. Tips appear just above the bar while you speak (or in the menu-bar panel, a choice in Settings), where the recording cannot see them (on Linux, see [Platforms and limits](#platforms-and-limits)); after Stop a Feedback tab checks the take against the goal, and Record another take keeps it. AI Assist takes are transcribed while you speak, which uses more VideoDB credit.
- **Recording quality:** Settings › Recording offers 720p (the default) or 1080p, which keeps small text sharper. It applies from the next recording. 1080p is a request: Record.md asks for it only when the recorder says it can record at that size, and otherwise records at 720p.
- **Sleep, sign-out and shutdown:** if the computer sleeps for 15 minutes or more during a recording, the recording is stopped and saved when it wakes; a shorter sleep leaves it running. Signing out, restarting or shutting down never asks a question and never installs an update: a recording is stopped first and saved, or finished the next time you open Record.md, and processing carries on then too.
- **Nothing waits for processing:** the next recording, its sources and AI Assist are ready as soon as the last one has stopped, while it is still being processed.
- **After Stop:** the recording is processed in your VideoDB account and shows "Processing" with progress, then "Ready to play". If it cannot be sent, it shows under "Waiting for a better connection" and is tried again by itself, and at each launch; an AI Assist take isn't always tried again while Record.md stays open. Quitting while it is processed does not lose it: the recorder carries on at the next launch. A recording cut short by a crash or a forced quit is delivered as far as it got. When you reopen Record.md, an AI Assist take that was still being sent shows as waiting and can still finish. If it hasn’t finished about a day after you reopen the app, it shows as "Can’t be processed". Feedback that wasn’t ready when you quit isn’t made later. A card in the bottom-left of the screen you recorded (for a window, the screen with the pointer; on Wayland, where the desktop puts it) shows the same, with Copy link (it copies the moment the link exists), Open, Make and Delete; it is never in a recording. Settings › Recording › When a recording finishes can instead copy the link when ready with no card, or open the recording.

## Watching, sharing and making a version

- **Recordings** are grouped by date. **Search** finds moments in what was said, in recordings that have a transcript, and shows each moment with its recording's title; titles alone are not searched. **Collections** in the sidebar opens your VideoDB account's collections as cards; collections other than Record.md's own open read-only.
- **Watch:** a large player with a timeline of chapters and your marks, beside the summary, transcript and marks; every time jumps the video.
- **Share:** Copy link gives a link that follows your VideoDB collection's sharing settings.
- **Turn into:** a tab beside Summary, Transcript and Notes that writes the recording up as a step-by-step guide, a bug report, a PR description, a message or a prompt for an AI agent, as Markdown from what was said. Copy takes it whole; Make another writes it again. It is kept with the recording and uses VideoDB credits.
- **Ask AI:** on a ready recording, Ask Claude or Ask ChatGPT copies a request that names the recording and opens a new chat to paste it into; Copy for AI copies the summary, timed transcript, link and IDs as Markdown for any assistant.
- **AI apps:** Settings › AI apps (or Record.md › AI Apps…) adds VideoDB to Claude, ChatGPT or Cursor through each app's own page, and gives the one command Claude Code and Codex run. Each app then signs in to VideoDB itself and can find your recordings in the Record.md Recordings collection.
- **Transcript and summary:** prepared after each recording (a setting), with key points, action items and chapters.
- **Make:** a tighter version, built from cards: **Cut** (silences, the start and end, any stretch), **Captions** in six styles, **Look** (a background and a crop), **Focus** (zooms and blurs drawn on the video), a title and an end card. **Re-record from here** records a new take from a paused moment, which VideoDB joins to the recording. The **Agent** tab (Beta) takes a request in plain words and shows a plan of changes to apply or leave out, undone in one step. The original is never changed, and each version has its own link.

## Shortcuts

| Action | Mac | Windows and Linux |
|---|---|---|
| Start or stop recording, from anywhere | ⇧⌘R | Ctrl+Shift+R |
| Add a note, from anywhere | ⇧⌘M | Ctrl+Shift+M |
| Open or close the menu-bar panel, from anywhere | ⌥⇧⌘R | Ctrl+Alt+Shift+R on Windows; on Linux, a key you add (below) |
| File › New Recording… (the menu-bar panel) | ⌘N | Ctrl+N |
| File › Recordings | ⌘1 | Ctrl+1 |
| Settings | ⌘, | Ctrl+, |
| Make's Agent | ⌘K | Ctrl+K |

The floating recorder bar never takes the keyboard, so typing in another app is never interrupted. From the keyboard, press ⌥⇧⌘R (Ctrl+Alt+Shift+R on Windows, or the key you added on Linux) to open the menu-bar panel, which puts the keyboard on its first control, and Tab through what to record, the microphone, your computer's sound, the camera and AI Assist mode; while recording it has Stop and a note for the moment. Esc, or the same shortcut, closes it. While the main window is open the bar's controls, Start over and Discard included, sit in its title bar, where Tab reaches them; in the ⋮ menu the arrow keys move between rows as well as Tab. ⇧⌘R and ⇧⌘M start or stop and add a note from anywhere. The corner card after Stop never takes the keyboard: from the keyboard, the menu-bar panel's finished card has Copy link and Open recording, and the recording's page has the rest.

In Make, choose Hide or Zoom and press Enter to place the default box at the playhead. The arrow keys move it and Shift+arrows resize it. In Look, choose Crop. Type an inset percentage or use − and + to move an edge out or in by two percentage points. At least 10% of the width and height stays visible. The arrow keys move the whole crop frame. Hold Shift and press Left or Right to resize from the right edge, or Up or Down to resize from the bottom edge. Choose Done to keep the crop, or Make video to use it right away.

During the 3, 2, 1 count, pressing Record again or the start-or-stop shortcut cancels it; so does Esc while the controls sit in the main window's title bar. In Make's Agent, Enter sends the request and Shift+Enter starts a new line.

GNOME on Wayland gives no app global shortcuts. Add your own in Settings › Keyboard › Custom Shortcuts with the command `record-md --toggle-recording` (start or stop) or `record-md --mark-recording` (mark). On Linux Record.md sets no key for the panel, on X11 or Wayland, because GNOME uses Ctrl+Alt+Shift+R to record the screen: add a keyboard shortcut that runs `record-md --toggle-panel`, or open the panel from the top bar. To add it:

1. Open Settings › Keyboard, then View and Customize Shortcuts › Custom Shortcuts.
2. Choose **+** (Add Shortcut). Name it "Record.md panel" and enter the command `record-md --toggle-panel`.
3. Choose Set Shortcut…, press a key combination no other app uses, and choose Add.

The key then opens the panel with the keyboard on its first control, and closes it again.

## Platforms and limits

- **Mac:** signed by VideoDB and notarized by Apple. The first time, macOS may ask whether to open an app downloaded from the internet; click Open. Screen Recording (which also covers your computer's sound), Microphone and Camera are asked for once.
- **Windows:** the installer is not code-signed yet, so Windows may say "Windows protected your PC" the first time; choose More info, then Run anyway. Uninstalling leaves an empty folder in `%LOCALAPPDATA%\Programs`. Signing out, restarting or shutting down during a recording: Record.md asks Windows to wait while it stops and saves the recording, then closes so Windows carries on by itself (a recording not saved in time is finished the next time you open Record.md); if you cancel the sign-out, open Record.md again. After a Remote Desktop reconnect, unlocking, waking or a display change, the recorder bar takes the first click again without the pointer having to move. Windows 10 before version 2004 cannot leave a window out of a recording: Record.md's windows show there as black boxes instead.
- **Linux (Ubuntu x64):** the first recording opens GNOME's "Share Screen" question; tick **Remember this selection** and it is not asked again. GNOME names the app "org.chromium.Chromium" in that question. On a computer without a graphics card (some virtual machines) Record.md draws in software. Linux cannot keep a window out of a recording, a screenshot or screen sharing: the main window and the menu-bar panel are in a display recording whenever they are on that display, with the controls and notes in the main window's title bar. On X11, when a whole display is recorded and there is another, the recorder bar and AI Assist's tips keep to the other display. With one display, or on Wayland, where the desktop places windows, the bar can be in a display recording and there are no live tips; feedback comes after. On Wayland you drag the bar by the bar itself. There is no Open at login switch on Linux. Logging out, shutting down or `kill` (SIGTERM, SIGHUP, or Ctrl+C in a terminal) saves a recording in progress and closes Record.md within a few seconds, without asking or installing an update; a recording not saved in that time is finished the next time you open Record.md.

## Privacy and data

- **In your VideoDB account:** recordings, transcripts, summaries and versions. Links follow the collection's sharing settings.
- **On your computer:** your sign-in, settings, a list of your recordings and logs from the last 7 days, in the data folder: `~/Library/Application Support/Record.md` (Mac), `%APPDATA%\Record.md` (Windows), `~/.config/Record.md` (Linux). The sign-in is kept in a file only you can read; it is not yet in the system keychain. The list holds what is kept only on this computer: your notes, the versions you made, and copies of titles and transcripts. A recording stays in the list until VideoDB says it no longer has it; a library that fails to load or loads only in part removes nothing.
- **After signing out**, that account's list stays on this computer, with its notes, versions and copies of titles and transcripts, so signing in again (or changing account and coming back) brings them back. Other accounts' lists stay too. To remove them, reset Record.md: quit it and delete the data folder above (see [Reset local state](runbook.md#reset-local-state)). This also removes your sign-in and settings, and a recording not yet sent is no longer shown.
- **Usage data:** a release build of Record.md sends usage events, which features are used and where they go wrong, to VideoDB's analytics (Amplitude, through VideoDB's own address). Setup's last step says so once: “Record.md shares which features are used, never what you record. Change this in Settings.” **Share usage data** in Settings › General is on by default; switch it off and Record.md stops at once, including a send under way, sends nothing more, and deletes the `analytics` folder in its data folder with the events waiting and the install's random ID (switching it on again makes a new ID). An administrator can also start Record.md with `RECORD_MD_ANALYTICS=0` in its environment. Builds from source, test builds and automated runs send nothing, and Settings shows no switch there.
  - **What an event is:** a name from a fixed list, such as Record.md installed or opened, a sign-in and how it ended, a recording started (from the recorder bar, the tray panel, the shortcut, a re-recorded part, an AI Assist take or setup; display or window; whether the microphone, system audio, camera and AI Assist were on), a start that failed (permission, the plan's limit, not enough credit, the recorder held by another app, no microphone, the connection, or other), a recording stopped (its length in bands such as 1 to 5 minutes, and why), ready, failed, discarded or deleted, your first recording, a version made in Make (which kinds of change, and whether it worked), the Agent's plan, Turn into (which kind), Ask AI (Claude or ChatGPT), a link copied (a recording's or a version's, by you or by itself when ready), Copy for AI or a recording opened from the corner card, an update (found, downloaded, installed, or failed) and a crash (Record.md itself or the recorder). Every detail is a value from a fixed list too.
  - **What comes with it:** the Record.md version, your operating system, its version and the processor type, a random ID made for this install and one for each launch. Once you sign in, your VideoDB user ID (`u-…`), never your email, and, once VideoDB has said, whether the account is on the Free plan. Signed out, only the install, the opening and how a sign-in went are sent, without a user ID; a sign-in never carries one. Record.md sends no IP address field; Amplitude may work out your country from the connection.
  - **What is never sent:** nothing from your recordings: no titles, transcripts, summaries, notes, speaker notes, AI Assist goals, prompts, people's names, email addresses, window titles or app names, device names, file paths, links or error messages. No settings profile is sent.
  - **How it is sent:** from the app itself, never from its windows, refusing redirects. Events wait in the `analytics` folder (readable only by you, at most 2,000 events and 7 days) when you are offline, go in batches, wait longer after each failure, and get a last send of at most 2 seconds when you quit.
- **Diagnostics:** Help › Export Diagnostics… saves a zip with a README, versions and states, and the logs. Exported logs omit file paths and free text. The report shows only the approximate length of your speaker notes and AI Assist goal. Keys, tokens, signed links, email addresses and recording titles are removed, it never names a microphone, camera, display, window, collection or account, your home folder is written as ~, and nothing is sent anywhere; you choose whether to share it.

## Uninstall

- **Mac:** quit Record.md and move it to the Trash. To remove its data too, delete `~/Library/Application Support/Record.md`.
- **Windows:** Settings › Apps › Record.md › Uninstall. Its data stays in `%APPDATA%\Record.md` until you delete it.
- **Linux:** `sudo apt remove record-md`. Its data stays in `~/.config/Record.md`.

## Moving from Record.md 3.0

Record.md 3.1.0 doesn't support updating from Record.md 3.0: uninstall 3.0 and install 3.1.0 fresh. On a Mac, 3.0 doesn't install 3.1.0 by itself. On Windows and Linux it still can, within hours of the release, but that update isn't supported or tested. If yours already has (Settings › General shows 3.1.0), reinstall it fresh the same way: the steps below work in 3.1.0 too, and a fresh install loses the same local data.

**What you keep and what you lose.** Your recordings stay in your VideoDB account, with their transcripts and summaries, and so does each version's video. What Record.md kept only on this computer goes with its data folder: your sign-in and settings, the versions you made as Record.md lists them under each recording, your marks and notes, the local copy of your library (titles and transcripts), and any recording not yet sent.

**Before uninstalling**, in Record.md 3.0 (or in 3.1.0, if it has already updated itself):

1. Let every recording finish: none should show Processing or Waiting for a better connection.
2. Copy the link of each version you want to keep, and paste the links somewhere safe.
3. Copy out any notes you want to keep from each recording.
4. To keep everything else for reference, quit Record.md and copy its data folder somewhere safe: `~/Library/Application Support/Record.md` (Mac), `%APPDATA%\Record.md` (Windows), `~/.config/Record.md` (Linux). Record.md 3.1.0 doesn't read a copy back. The copy holds your sign-in in plain form in `videodb-prod/credentials.json`; delete that file from the copy, or keep the copy private.

**Uninstall Record.md**, then delete its data folder:

- **Mac:** quit Record.md, move `/Applications/Record.md.app` to the Trash, and delete `~/Library/Application Support/Record.md`.
- **Windows:** quit Record.md, then Settings › Apps › Record.md › Uninstall. Delete `%APPDATA%\Record.md`, and the empty `%LOCALAPPDATA%\Programs\record-md` if it is left.
- **Linux:** quit Record.md, run `sudo apt remove record-md` (the app was in `/opt/Record.md`), and delete `~/.config/Record.md`.

Then install 3.1.0 from the [README](../README.md#download), allow screen recording (and the microphone, for your voice) when setup asks, and sign in with the same VideoDB account. If you leave the old data folder in place, 3.1.0 opens it as it is; that isn't supported, so delete it for a clean start.

**Bloom**, Record.md's earlier name, isn't supported either: install Record.md fresh and sign in with the same account. Recordings made with Bloom stay in your account's "Bloom Recordings" collection, under Collections. Record.md no longer removes what Bloom left on a Mac: move Bloom to the Trash and delete `~/Library/Application Support/Bloom` yourself.

## Troubleshooting

- **Recording could not start:** check that screen recording and the microphone are allowed (Mac: System Settings › Privacy & Security; Linux: choose the screen when GNOME asks). If your VideoDB account is out of credit, recording cannot start; add credit in the [VideoDB console](https://console.videodb.io).
- **Another recording app is running:** only one app on your computer can record through VideoDB's recorder at a time. Quit the other one (for example Call.md); Record.md checks again every 15 seconds and is ready by itself once it has closed.
- **Something else:** export diagnostics and attach the zip to a [GitHub issue](https://github.com/video-db/bloom/issues).

## Build from source

You need Node.js 22 (22.12.0 or later) and npm.

```bash
npm ci
npm start
```

| Task | Where |
|---|---|
| Configuration and the VideoDB boundary | [Configuration reference](reference/configuration.md), [VideoDB integration](reference/videodb-integration.md) |
| Build, package, install, verify, publish or reset | [Runbook](runbook.md) |
| Tests | `npm test`; the Electron walkthroughs are in the [runbook](runbook.md#automated-checks) |
| Contribute | [Contributor guide](../CONTRIBUTING.md) |
| Report a vulnerability | [Security policy](../SECURITY.md) |

| Path | What it holds |
|---|---|
| `src/main/` | Electron lifecycle, tray, windows, notifications, preferences, updates and the renderer bridge |
| `src/engine/` | Capture and VideoDB; the only code that talks to either |
| `src/preload.js` | The context-isolated renderer bridge |
| `src/ui/` | Setup, the menu-bar panel, the main window, Settings, the recorder bar and the camera picture |
| `src/tests/` | Unit tests and Electron walkthroughs |
| `build/` | Packaging for Mac, Windows and Linux, signing, update publishing, and the icons (`make-icons.cjs` draws them from `mark.cjs`) |
| `docs/` | This guide, the reference and the runbook |
