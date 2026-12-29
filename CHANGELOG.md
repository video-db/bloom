# Changelog

## Unreleased

- A version you make still shows when your library can't be saved, and is saved with the next change.
- Signing out or changing account switches AI Assist off and clears its goal.
- When your sign-in runs out, you can sign in again while a recording is still unfinished.
- Discard and Start over now stop the recording even when your library can't be saved.
- A note you're typing is kept when the recording stops, and when you tab past Save.
- Escape while typing with an input method no longer closes menus or discards your note.
- When a library save fails, Restart to update keeps the save notice and retries without repeatedly unpacking the update or saying other work is in progress.
- Restart to update is available again as soon as a quit is called off.
- AI Assist can prepare feedback after ten seconds of waiting for the transcript to stop. Updates wait at most a minute for each transcript to close.
- Recording progress resumes if the recorder fails to shut down during quit or sign-out.
- A run of failed recording checks shows the error once, until a check succeeds.
- The camera position selection clears when its display disappears or the picture closes.
- After restart or sign-in, an unfinished AI Assist take waits up to 24 hours for the recorder before showing “Can’t be processed”.
- The Ask AI arrow looks faded again while the recording is processing. Its keyboard focus ring stays clear.
- When Record can’t start yet, its button looks dimmed and keeps its logo.
- In the title bar, one press of Escape cancels the countdown and closes any open menu or dialog.
- Escape closes Start over or Discard and returns focus to its button even if the confirmation lost focus.
- In Windows High Contrast, selected sidebar items, tabs, segmented controls and window choices keep their system highlight instead of being hidden by the gliding background.
- In Windows High Contrast, Make’s colour swatches keep their sample colour with a selection ring distinct from focus.
- The video player’s bottom bar reaches its full dark scrim above the controls so white text and icons remain legible over bright or white frames, including on hover.
- Setup’s permissions step says “Nothing records until you press Record.”, and Settings’ microphone hint says “Your narration. You can turn it off for one recording in the panel.”
- Screen readers announce how many matches Search found, the current playback speed and when you copy text in Turn into. Changes in pace no longer repeat the same AI Assist tip.
- The Make agent’s working indicator stops spinning when reduced motion is enabled.
- The floating camera’s Small, Medium and Large size buttons report their pressed state (`aria-pressed`).
- In the docked bar’s Camera options, move the picture to a corner or use the arrow keys to adjust its position. Hold Shift to move further.
- The camera picture moves to the same place on the display you choose to record.
- Enter saves a new recording or collection name. Cancel still closes the dialog without saving.
- In the title bar, Start over and Discard keep the keyboard inside the confirmation until you answer. Keep recording and Escape return focus to the original button.
- The Agent keeps keyboard focus while Send changes to Stop and back. Screen readers announce the plan’s change count once.
- Picking a source or pressing Escape in the panel or title bar returns focus to the button that opened the list.
- The panel keeps focus on Pause and Resume. Screen readers announce the change once without reading the clock.
- In Make ▸ Look, adjust each crop edge with − and + or type a percentage without dragging.
- Make video uses the crop on screen, even if you haven’t pressed Done.
- In Make ▸ Look, use the arrow keys to move the crop frame. Hold Shift and press an arrow key to resize it from the right or bottom. Done returns focus to Crop.
- In Make, choose Hide or Zoom and press Enter to place a box at the playhead, ready to move or resize with the keyboard.
- After you return to the start of a recording, Re-record from the playhead starts there.
- In the main window’s title bar, Escape or a second press of Space cancels the countdown, even during the chime.
- A quick second key press on Record cancels the countdown; a held key counts once.
- Unfinished AI Assist uploads can resume when you sign back into the same account. Switching accounts keeps those uploads separate.
- Restart to update waits for AI Assist feedback even when playback is ready first. Signing out while the live transcript closes prevents a new review request.
- Returning to an account whose library could not be saved no longer lets an abandoned Turn into request block updates.
- Large libraries refresh less often during uploads when the displayed percentage stays the same.
- Record.md resumes checking upload progress after a temporary recorder error.
- Settings avoids announcing the same update status twice when it describes the focused button.
- Disabled update buttons keep a clear keyboard focus ring and no longer change colour or move when hovered or pressed.
- Settings ▸ Version keeps keyboard focus as Check for updates becomes Restart to update and while a recording holds it back.
- Record.md waits for unsaved library changes before restarting for an update and retries if a save fails.
- Quitting while an update is being checked no longer risks reopening Record.md.
- If the last background check of a downloaded update fails, Settings lets you check again.
- Finding an older video during a library refresh no longer cancels Restart to update.
- Settings ▸ Version says when Restart to update is waiting for work to finish: “restarts when current work finishes”, with the button off, instead of showing nothing until Record.md restarts by itself. If the update is found broken before the restart, it says “Couldn’t check”.
- Screen readers say why Restart to update or Check for updates is held back in Settings ▸ Version, by reading the status beside it. Settings also stops saying a restart is waiting as soon as a recording starts, instead of up to a minute later.
- Clearer contrast and one consistent style for switches, fields and buttons.
- Settings ▸ Account says what signing out keeps: “Connected to VideoDB. After you sign out, this account’s notes and versions stay on this Mac.” (“on this computer” on Windows and Linux).
- A new shortcut, ⌥⇧⌘R on a Mac (Ctrl+Alt+Shift+R on Windows), opens and closes the menu-bar panel from anywhere, with the keyboard on its first control, so the recorder's choices can be reached from the keyboard; Esc closes the panel too. Settings ▸ Shortcuts lists it. On Linux, where GNOME records the screen with Ctrl+Alt+Shift+R, Record.md sets no key for the panel: add your own in the system's keyboard settings with the command `record-md --toggle-panel`.
- Updating from Record.md 3.0 isn't supported. A 3.0 copy may still update itself to 3.1.0, within hours of its release; either way, uninstall it and install 3.1.0 fresh; see [Moving from Record.md 3.0](docs/guide.md#moving-from-recordmd-30).
- If your library can't be saved as you change account, Record.md tries again and keeps your last changes instead of losing them, and says it couldn't save if trying again doesn't help.
- Record.md's main window no longer appears in your display recordings on Mac and Windows. From the 3, 2, 1 count until Stop, it and the menu-bar panel are left out of the recording, and also of screenshots and other apps' screen sharing; between recordings they show as usual. Settings ▸ Show the controls in recordings keeps them in. Linux cannot leave a window out.
- Record.md's main window no longer appears in your display recordings on Mac and Windows. Like the recorder bar, it and the menu-bar panel are also left out of screenshots and other apps' screen sharing unless Settings ▸ Show the controls in recordings is on. Linux cannot leave a window out.
- Export Diagnostics keeps only states, choices, ids and versions in its report, so no device, window, collection or account name, and no home folder path, can reach it.
- Export Diagnostics now removes file paths and free text from recorder logs.
- On Windows, when Record.md restarts to install an update and the install fails, it opens again on the version you had instead of staying closed.
- On Mac, Record.md prepares for the move to Apple-notarised builds, so later updates keep installing.
- Make can hide a small part of the screen, down to 3% of the picture each way, from a box you draw or one the Agent suggests. A version Record.md cannot make now says so instead of doing nothing: “Record.md could not make this version with these choices. Change one and try again.”
- Make video works for a version that only crops, frames, zooms or hides part of the screen.
- The length Make shows is the made version's length, and a version made after re-recording from a point no longer shows marks from the replaced part on its timeline.
- After re-recording from a point, Make says the take's transcript is being prepared, or that it could not be loaded, instead of offering to add the recording's transcript.
- Your notes and versions no longer disappear when VideoDB's list of recordings comes back empty or incomplete. A recording leaves Record.md only once VideoDB confirms it is gone.
- Record.md no longer carries anything over from Bloom. On the Mac it no longer removes what Bloom left (its permission entries, its app in the Trash and its folders), and signing in no longer renames a "Bloom Recordings" collection: it stays as it is under Collections, and Record.md records into its own "Record.md Recordings".
- Signing out of, restarting or shutting down Windows during a recording stops it and closes Record.md without asking or installing an update; the recording is saved, or finished the next time you open Record.md.
- On Linux, logging out or a SIGTERM saves a recording and closes Record.md within seconds, without asking or installing an update.
- On Windows, the recorder bar takes the first click again after a Remote Desktop reconnect, unlocking, waking, a display change or being shown again.
- A recording that sleeps through 15 minutes or more is stopped once on waking, and saved like any other Stop.
- Better keyboard and screen-reader support in the main window, Make, the tray panel, the corner card, Settings and setup.
- Record.md does less work while recording, sending and refreshing a large library: the recording's clock no longer resends the whole library to every window each second, library changes made together are saved once, AI Assist's readings no longer redraw the main window, and a recording waiting for a better connection is checked less often while offline. The saved library and VideoDB's SDK are loaded once the first window is under way.
- On Windows and Linux, when Record.md cannot update itself, Settings no longer tells you to move it to Applications; it says “Record.md can’t update itself in this folder. Reinstall it to get updates.”
- After opening a recording, going back or choosing from a menu, the keyboard is on the page’s heading, the recording you came from or the menu’s button, not lost.
- Record.md no longer takes the keyboard from the app you are in when it opens a window you did not ask for: setup after a sign-in or permission is lost (during a recording, once it ends), and the recording opened after a Stop on waking from sleep.
- Your settings, including speaker notes, are saved so only you can read them, and Record.md never saves into a data folder that was replaced or redirected while it was running.
- An update waits to install itself until a re-recorded take is joined, practice feedback is ready, an Agent plan, Turn into or summary is written, and a download is saved.
- On Linux, the update helper that asks for your password checks Record.md’s signed update feed itself, so nothing else on the computer can use it to install a package of its own.
- On a free VideoDB account, the Make agent's plan and the AI Assist review are written by VideoDB's basic model instead of failing.
- Summaries, Turn into, the Make agent and the AI Assist review ask VideoDB once more when it could not write the text, and no longer come back empty or cut short. Turn into and the agent say when the account has no credit left.
- AI Assist: when the live transcript drops, it starts again, and the feedback includes what was said while it was down. Tips no longer react to a silence that was only a lost connection, and live tips start when they come late instead of never.
- Record.md sends usage events, such as a recording started or a start that failed and why, never anything from your recordings, so VideoDB can see what works and what does not. Turn it off with Share usage data in Settings › General.
- A switch pressed from the keyboard keeps the keyboard, in Settings (Share usage data included), the menu-bar panel's microphone, sound, camera and AI Assist mode, and the recorder's controls; screen readers hear every switch as a switch, on or off.
- Check for updates keeps the keyboard while it checks, and screen readers hear its answer. Setup keeps the keyboard on the Open at login switch and puts it on each new step's heading.
- In Windows High Contrast, a muted or off source is struck through in the menu-bar panel and on the recorder bar, sources that are on and Make's Zoom or Hide tool in use are highlighted, the Agent box, the search box and Make's divider show focus, and a switch's knob sits clear of its edge.
- The recorder's ⋮ menu takes the arrow keys as well as Tab, Esc gives the keyboard back to ⋮, and screen readers hear it as a list of buttons, like the app's other menus.
- Screen readers hear the menu-bar panel's sources named once, “Command copied” after Copy command, a Make block's new times once you stop moving it, trim handles as times, the keys the zoom frame and hidden box take, and when the Agent is working.
- In the floating recorder bar's speaker notes, Esc gives the keyboard back to the app you were in and leaves the notes open.
- The processing bar's fill stands out more from its track, in light mode especially.
- In dark mode, a switch that is on has a dark ring round its knob, so the knob stands out from the green track.
- Settings ▸ Shortcuts names the panel's key “Open the menu-bar panel” on a Mac and “Open the panel” on Windows, instead of “Open the tray”; on Linux it says to add a keyboard shortcut that runs `record-md --toggle-panel`.
- Setup's last step lists the panel's shortcut beside start or stop (on Linux, to add a keyboard shortcut that runs `record-md --toggle-panel`).
- In a build that sends usage data, setup's last step says so once: “Record.md shares which features are used, never what you record. Change this in Settings.”
- An AI Assist take whose review is cut short, by signing out or changing account while it is written, no longer shows its feedback as still coming for the rest of the session, and no longer holds back updates until Record.md restarts.
- A silent update no longer quits Record.md while an AI Assist take waits for its recording's transcript, so the take's full review still comes.
- Restart to update in Settings waits for a version being made, a summary, a download or other work a restart would cut off, then restarts, instead of cutting it off. An update installing itself while Record.md is idle checks again just before it quits, so a recording or download started meanwhile is never cut off.

## [3.1.0] - 2026-12-23

### New

- Record.md now requires macOS 13 or later to open, matching the recorder’s existing requirement.
- If your selected window closes or a display disconnects before recording starts, Record.md waits for you to choose what to record again.

### Improved

- On Mac, Record.md skips updates that require a newer version of macOS or list an invalid minimum version.
- Record.md now uses recorder 0.3.7 on every platform. VideoDB can tell which recordings were made with Record.md.

### Fixed

- Pressing Record twice starts only one recording. Stopping, quitting or signing out while Record.md checks your selection cancels the pending start.
- Export Diagnostics no longer includes the text of your speaker notes or AI Assist goal.

## [3.0.1] - 2026-12-05

- On the Mac, once Bloom is no longer installed, Record.md removes what it left: Bloom's Screen Recording, Microphone and Camera entries in System Settings, Bloom in the Trash (so it leaves the app launcher), and Bloom's own data, caches, preferences and logs. Nothing is removed while Bloom is still installed.
- After setup, the recorder bar comes on screen instead of the tray panel.
- A recording stopped while another app is in front leaves the recorder bar where it is, instead of putting it into the main window behind.
- A note added from the recorder bar's ⋮ menu stays open until it is written.
- The corner card after a recording goes two minutes after processing ends, also when there is no link to copy yet or the recording could not be processed.
- Closing the main window brings the recorder bar back where it was, on the same display.

## [3.0.0] - 2026-12-04

The first Record.md, Bloom's successor, for the Mac, Windows and Linux.

- Signing in is Sign in with VideoDB only: setup no longer offers an API key. Every copy of Record.md, including one run from source, uses VideoDB's production servers.

- Start over and Discard on the recorder bar while recording, after a thin rule at the end of its controls. Each asks first in a small card the bar draws itself, so nothing of it is recorded. Discard stops the recording and the bar is ready for the next one; Start over discards it and counts in a new one with the same screen or window, microphone and camera. A discarded recording is hidden from Home, Recordings and Search, can be brought back from Recordings ▸ Discarded with Restore for 7 days, and is deleted from VideoDB at the first launch after that (a delete that fails is tried again at the next launch).

- The recorder bar on Linux: its window is the size of the bar and whatever it has open, so it can be clicked (Linux cannot let clicks through a window's empty part). On X11 it is dragged as on a Mac; on Wayland the desktop places it, it is dragged by the bar itself, and what it opens shows below it. As Linux cannot keep a window out of a recording, when a whole display is recorded and there is another, the bar and AI Assist's tips keep to the other display; with one display there are no live tips on Linux, and feedback comes after.

- AI Assist's live tips show when the one display there is is recorded whole on a Mac and on Windows, where the tip card is kept out of the recording. The card keeps clear of the bar's camera list, ⋮ menu and notes, and follows the bar while a recording is paused.

- The recorder bar: the record shortcut during the 3, 2, 1 stops the count instead of starting at once; a double-click on Record no longer stops its own count; Esc folds what the bar has open while it has the keyboard; a problem already showing no longer stops the count at the chime; the bar comes back on screen when its display is unplugged, and is drawn in its place after its page reloads.

- AI Assist: a take started within seconds of the last one's Stop keeps its live tips.

- Turn into, a tab on the recording page: a step-by-step guide, a bug report, a PR description, a message or a prompt for an AI agent, written as Markdown by VideoDB from what was said (the transcript and the summary) and kept with the recording, with Copy and Make another. It needs a transcript and uses VideoDB credits.

- A card after Stop, in the bottom-left of the screen you recorded: the recording's picture, its title, "Processing 43%" and then "Ready to play", with Copy link ("Copy when ready" while it is processed, which copies the link the moment it exists), Open, Make and ⋯ › Delete…. It stays above your windows without taking the keyboard, is kept out of recordings and screenshots, and goes when you close it, open the recording, start another recording, or two minutes after the recording is ready. On Linux, which cannot keep a window out of a recording, it goes as soon as a recording starts. While it shows, the "Recording ready to play" notification is not sent.

- Ask AI on a recording, beside Copy link: Ask Claude and Ask ChatGPT copy a short request naming the recording and open a new chat for you to paste it into (nothing about the recording goes in the address); Copy for AI copies the summary, the timed transcript, the link and the recording's VideoDB IDs as Markdown for any assistant. Ready once the recording is. Copy for AI takes Copy transcript's place in the ••• menu.

- AI apps: Settings has a section for using your recordings in Claude, ChatGPT and Cursor (Add opens VideoDB's page for the app in your browser) and in Claude Code and Codex (Copy command copies the one command to run). Record.md ▸ AI Apps… opens it. Record.md opens or copies only; it changes no other app's files.

- Settings ▸ Recording ▸ When a recording finishes: Show the card (the default), Copy the link when ready (copied the moment the link exists, with nothing to press) or Open the recording (the main window opens on it at Stop). The line under Settings' heading no longer says where preferences are kept.

- The recorder bar. Opening Record.md (Spotlight, the Dock, or opening it again) puts one bar on the screen: choose a screen or a window by its picture, switch the microphone (its level shows in the button) and the camera, and press Record. It counts 3, 2, 1 on the button, chimes and starts; another press cancels. The same bar stays through the recording, with nothing changing place: the screen chooser becomes Pause, the microphone and the camera stay where they are, Mark joins them, and Record becomes Stop with the time. It replaces the separate floating control, and Close hides it while the recording goes on. After Stop it stays where it is, ready for the next recording. It never takes focus, so using it does not switch desktops or take the keyboard from the app you are in. It can be dragged, remembers its place, and is left out of recordings and screenshots unless Settings ▸ Show the controls in recordings is on. Opened at login, Record.md stays in the menu bar. Settings ▸ Chime when recording starts.

- The recorder bar docks in the main window: while the window is open its controls sit in the title bar, and the floating bar glides up into them; closing or minimising the window sends it back down (the bar travels on a Mac; on Windows and Linux the controls change place at once). During a recording, switching to another app brings the floating bar back so Stop stays in reach. New recording is gone from the title bar.

- The tray panel's button reads Record, as the bar's does, and its window button is Open Home.

- The ⋮ menu is drawn by the bar, just above it at its ⋮ end (below it at the top of the screen and in the title bar): it no longer covers its own button and Record, and it is kept out of recordings as the bar is. The system's menu it replaces was recorded with the screen.

- Recording quality: Settings ▸ Recording offers 720p (the default) and 1080p, which keeps small text sharper. The screen's shape is kept, and the choice is used from the next recording.

- AI Assist on the recorder bar: ⋮ › AI Assist mode… and the bar's lit AI Assist button open a card with the switch, your goal and the presets, so setting it up needs only the bar.

- Speaker notes: ⋮ › Speaker notes opens a glass notepad above the bar for what you want to say. It keeps its words, takes the keyboard only while open, and is never in the video.

- The recorder bar has a ⋮ menu: Add a note while recording, AI Assist mode, Speaker notes, Open Home, Settings and Quit, so nothing needs the menu-bar icon (a MacBook's notch can hide it). The bookmark button leaves the bar; ⇧⌘M still marks a moment.

- Nothing waits for the last recording to finish processing: the shortcut, AI Assist mode and Re-record work straight away, as Record does.

- The camera button on the recorder bar opens a list of the cameras by name, with Camera off; choosing one turns the picture on with that camera.

- The screen, window and microphone for the next recording can be changed while the last one is still being processed.

- The camera's options are on the recorder bar's camera list, opened from the camera button or from the picture's ⋯ (or a right-click): the cameras, Camera off, and while the camera is on Shape (Circle, Rounded, Wide, Tall), Size and Mirror. Nothing of it is in the recording. Dropped near an edge or corner of the screen it settles against it. Its white rim now shows over the live picture too.

- The menu bar shows the icon alone while recording; the time is on the recorder bar.

- Home has no heading or counts: it opens on the latest recordings as large tiles by day. Search sits in the title bar. Collections is a place in the sidebar and opens a page of cards.

- Practice mode is now called AI Assist mode.

- The line icons are Hugeicons (the free stroke-rounded set), drawn a quarter heavier than the set's own line so they do not read thin beside the text.

- Every window uses Figtree on every system, bundled with the app, at the same weights everywhere; times and numbers stay in Geist Mono. The VideoDB wordmark no longer appears in the sidebar or in setup.

- Motion: pages rise in when you move between them, the highlight glides to the chosen place, tab or option, and Search pulses while it looks and brings its results in one after another. All of it is short, and none of it plays when the system is set to reduce motion.

- When another recording app, such as Call.md, is using VideoDB's recorder, Record.md says so ("Another recording app is running. Quit it to record.") instead of asking you to check your connection, checks again every 15 seconds, and is ready by itself once that app closes.

- Sign in with VideoDB uses client IDs registered for Record.md on VideoDB's consoles, so VideoDB's sign-in page names Record.md and an installed copy no longer registers a client of its own.

- Open at login: on Linux, where it did nothing, Settings and setup no longer offer it; the Windows uninstaller removes Record.md's login entry (but not during an update). Ubuntu's password prompt for an update shows Record.md's icon.

- Windows and Linux updates are zips, as VideoDB's artifacts publisher requires: `latest-win.json` and `latest-linux.json` name `record.md-<version>-win-x64.zip` and `record.md-<version>-linux-x64.zip`, each holding the installer or the package alone. The bare installer and package still ship for people to download.

- Practice feedback: length and filler-word checks always come from Record.md's own counts.

- Make, the recording page's editor, is rebuilt as a column of cards with more room for the video: the recording's header joins the title bar and the sidebar folds to icons while editing. **Cut** removes silences (the 600 longest on long recordings, which VideoDB can join), trims the start and end on the timeline, cuts any stretch dragged across the Cuts lane, and keeps any silence you click. **Captions** come in six styles (Clean, Boxed, Karaoke, Highlight, Bold pop, Supersize) with size, position and highlight colour. **Look** puts the recording on a coloured background and crops it to part of the screen. **Focus** adds zooms and blurs: choose Zoom or Hide on the video and drag a box, or zoom at your marks; each is a block on its own lane, moved and stretched there, and the player zooms and blurs while it plays as the version will. **Re-record from here** records a new take from a paused moment; VideoDB joins it to the recording, and Make works on the joined video while the original stays as it was.

- Make's **Agent** tab, marked Beta (⌘K, Ctrl+K on Windows and Linux): ask in plain words ("start at the demo, add karaoke captions and zoom in on the pricing table") and VideoDB works out a plan, one row per change, from what was said and, for recordings up to 30 minutes, what is on screen. Leave out any row, then apply the rest in one step and undo them in one step without touching your own edits. Nothing is made until you press Make video; asking uses VideoDB credit.

- Windows and Linux draw Record.md in its own bundled font, as the Mac does (Windows used Segoe UI). Settings, Home and setup no longer speak of the Mac, macOS or the menu bar on Windows and Linux, and Settings there has no macOS Permissions section.

- A Make version that keeps the recording's last seconds is always made: VideoDB could refuse it when the last kept stretch ended exactly at the end of the recording, which a Walkthrough usually does.

- Practice mode: switch it on in the panel, write a goal (or pick a preset), and record. Tips appear beside the floating control, or in the panel (Settings ▸ Practice mode), only where the recording cannot see them; on a single display recorded whole they are held back and feedback comes afterwards. After Stop, a Feedback tab checks the take against the goal, with pace, filler words, length and each moment, and Record another take keeps the goal. Practice takes are transcribed while you speak, which uses more VideoDB credit.

- The panel starts on the display chosen last time, after a restart too, whenever that display is connected; otherwise it starts on the first display as before.

- Bloom is now **Record.md**. Everything is renamed: the app, its installers and update feed (`artifacts.videodb.io/record.md/`), its app ID (`com.videodb.record-md`) and its data folder. On the Mac, Bloom 2.4.1, Bloom's last version, offers to install Record.md and then moves Bloom to the Trash; Record.md can also be installed directly. Allow Screen Recording, Microphone and Camera again, and sign in. Recordings carry over: the account's "Bloom Recordings" collection is renamed "Record.md Recordings" on first sign-in.

- Record.md for Windows (x64): a per-user installer, `record.md-<version>-win-x64.exe`, with the Windows recorder 0.3.6. It updates itself from a signed `latest-win.json`: the installer is downloaded and checked in the background and runs silently when Record.md quits. Not code-signed yet, so Windows warns the first time.

- Sign in with VideoDB: setup opens VideoDB's sign-in page in the browser and comes back signed in. An API key stays available under "Use an API key instead". A browser sign-in lasts 30 days; Record.md then asks to sign in again. Recordings stay with the same VideoDB account across sign-ins.

- Help ▸ Export Diagnostics… saves a zip with Record.md's logs from the last 7 days and a short report (versions, permissions and recording states). Keys, tokens, signed links, email addresses and recording titles are left out, and nothing is sent anywhere. Record.md now keeps a log file a day, including what the capture program reports.

- Record.md includes the Node SDK 0.4.3 (bundled) with the four recorder 0.3.6 platform pins and instant-start live-session interface. Record.md requests authorized deferred recording with `live: false` and uses the selected channel IDs for pause and resume.

- Record.md for Ubuntu x64 (`record.md-<version>-linux-x64.deb`), built on Ubuntu 22.04 with the Linux recorder 0.3.6: production servers and Sign in with VideoDB, as on the Mac. It updates itself from a signed `latest-linux.json`: the package is downloaded and checked in the background and installed when Record.md quits, after Ubuntu asks for the administrator password. GNOME desktops can bind start/stop and mark commands as custom keyboard shortcuts. The earlier Linux preview, on the development servers, is replaced.

## [2.4.1] - 2026-12-04

- The last Bloom. Bloom is now Record.md: Bloom offers to install Record.md, opens it and moves itself to the Trash.

## [2.4.0] - 2026-11-19

- The recorder now sends a recording to VideoDB itself, reports how far it has got, and clears its copy once VideoDB has it; Bloom no longer handles recording files at all. Uses SDK 0.5.3 (`release-0-5-3` at `65b1fc9`, recorder `0.3.3-managed.7`), which retries a delivery by itself for up to 24 hours, picks up deliveries left from the last run, keeps recording through display sleep, keeps its folder private and removes its receipts 7 days after a recording is complete.
- The progress bar follows the recorder: "Processing 43%" covers sending and VideoDB's work, and stays below 100 % until the recording is ready. A Bloom reopened during delivery shows the progress at once.
- A recording the recorder could not deliver waits for a better connection and is handed back to the recorder by itself; one it no longer has can't be processed. A recording cut short by a crash or a forced quit is still delivered.
- Starting a recording needs a connection to VideoDB, which now authorises a recording before capture begins.
- Quitting or signing out never waits for a recording to reach VideoDB; the recorder carries on at the next launch.
- Recordings that 2.3.14 or earlier had not yet sent show as "Can’t be processed": the recorder does not have them.
- A recording being made says "Recording" in Recordings, not "0:00 · Processing".

## [2.3.14] - 2026-11-19

- The display stays on while recording. Before, a recording stopped capturing when the Mac turned the display off, and Stop could not finish it.
- The processing percentage no longer disappears and comes back while a recording is processed.

## [2.3.13] - 2026-11-18

- Recordings of any length are processed. Before, a recording larger than about 70 MB on an ordinary connection (a few minutes of screen) could never be processed, and Recover failed the same way, because each request was cut off after 60 seconds. There is now no limit on a recording's length or size.
- The Mac does not go to sleep on its own while a recording is being processed, and Bloom waits as long as VideoDB needs to make a long recording playable instead of sending it again.
- Processing shows its progress ("Processing 43%", with a bar), then "Making it playable", then "Ready to play · Understanding" while the transcript is made.
- Processing continues by itself. If the connection is too slow or drops, the recording waits under "Waiting for a better connection" and Bloom tries again after 1, 5 and 15 minutes, then every half hour and at every launch. Recover is gone. Recordings that 2.3.12 or earlier could not process are processed at the first launch of this version, while their file is there.
- Settings → General: Check for updates, which becomes Restart to update once a newer Bloom is ready.

## [2.3.12] - 2026-11-17

- Setup: allowing the microphone is shown at once. Before, setup could stay at "Waiting…" until Bloom was reopened.

## [2.3.11] - 2026-11-17

- Bloom is signed with its own certificate. macOS now keeps Screen Recording, Microphone and Camera for Bloom across updates, and a permission granted to any genuine copy of Bloom applies to the installed one. Moving from 2.3.10 asks for Screen Recording once more; after that, not again.
- Updates are accepted only when signed with the same certificate as the running Bloom.
- Fixed: the updater's own tests could register stand-in apps under Bloom's identity, which could take the Screen Recording permission meant for Bloom.

## [2.3.10] - 2026-11-17

- Bloom updates itself. It checks for a new version in the background, downloads and verifies it (a signed feed, the file's hash, the app's identity and signature), and puts it in place only when Bloom is not in use, reopening to the menu bar; otherwise at the next quit. Nothing is shown and nothing waits on it. Releases add a signed feed and a zip per architecture beside the DMGs (`node build/publish-update.js`).

- After an update, if Screen Recording no longer works, Bloom clears its out-of-date permission entry and opens setup at the permissions step with a line saying why, so the person can turn it on again. Needed while builds are not signed with a stable certificate.

## [2.3.9] - 2026-11-17

- A recording's file is deleted from the Mac once the recording is ready to play; one that is still being processed or needs recovery keeps its file.
- A Start that the recorder refuses no longer leaves Bloom in a state that Stop, Start and Quit could not leave. Recover finds a recording whose Stop never answered, and never sends again a recording that is already ready.
- Signed in but unable to reach VideoDB now says so, with Try again, instead of asking you to sign in or finish setup.
- Setup: the Open Bloom at login switch works, and the two buttons on the first step no longer touch.
- Going to Home or Search leaves a collection that was being browsed. Coming back from Settings keeps the recording page as it was. The page keeps its scroll position and keyboard focus when it updates.
- A recording cannot be started in the moment Bloom is quitting. Each window may ask only for the permissions it needs. Display changes re-place the floating control and camera. A window whose page crashes is loaded again.
- The title styles in Make are three small pictures with their names.
- Sign out is no longer greyed out by a recording that needs recovery; it waits only while a recording is being made or processed.
- Settings: the "Where recordings go" row is removed.
- Make: the title has three styles (over the video, an opening card before the recording, or a small label in the lower left) and there is an optional end card with your own closing words. The chosen title is previewed over the picture, the Titles lane shows each one, and the length says when cards add time.
- Recordings are grouped by date as Finder does: Today, Yesterday, Previous 7 Days, Previous 30 Days, then by month and year. Filter and sort are behind one icon in the header, with the same options.
- The "Make it a" recipe in the Make panel is one compact line.
- Make a video from a recording: the recording page has a Watch and Make switch. Make shows what a Walkthrough would change (silences cut, subtitles, a title card, chapters), on the timeline and in lanes under it, with the new length, and "Make video" produces a new version. The original is never changed. The page returns to Watch with the version playing; the Original is one click away and Copy link copies what is playing.
- The page explains what a version is (a new video made from the recording; the original is never changed; each has its own link) and a version can be removed without touching the original.
- Wording: nothing in Bloom says where a recording is kept. "Kept on this Mac", "saved on this Mac" and mentions of the file are gone from the tray, the recording page, Settings, the quit questions and error messages.
- The recording page is rebuilt for watching: the video is large with its own playbar (play, time, speed, full screen); under it a timeline shows chapters, your marks and the playhead; Summary, Transcript and a new Marks tab sit beside the video and every time in them jumps the video. Chapters are made with the summary; regenerate an older summary to get them. Playback carries on when the page updates instead of restarting. "Add transcript" is now in the Transcript and Summary tabs.

## [2.3.8] - 2026-11-14

- Dragging the camera picture to the left or top edge of the screen no longer stops Bloom with a JavaScript error.

## [2.3.7] - 2026-11-14

Not distributed: dragging the camera could stop the app.

- Recordings finish processing: 2.3.6 sent the recording's folder instead of its video, so every recording ended as "Needs recovery". A recording kept by 2.3.6 recovers with Recover.
- While recording, the microphone and system audio icons in the tray mute and unmute that source.

## [2.3.6] - 2026-11-14

Not distributed: recordings did not finish processing.

- A floating camera: the camera icon in the tray shows a round, mirrored picture of your camera on screen, bottom left. Drag it anywhere; three sizes appear under the pointer. It can be turned on or off while recording. It is part of a display recording because it is on that screen; it is not part of a single-window recording, and the tray says so.
- Muting a source from the floating control no longer races with Pause and Resume, a pause no longer asks again for a source that is already muted, and a mute that fails is said.
- A floating recording control: a small translucent capsule with Stop and the time, Pause, Mark, the microphone and system audio each muted on their own, and Hide window. It appears while a window is recorded, or on a display that is not the one being recorded, so it is never in the recording. It can be dragged and turned off in Settings.
- Record a single window: the chooser beside the screen icon lists open windows by app. While recording a window you can switch to another or hide it behind a plain card. A window that has closed is never replaced by the whole display.
- Recording uses the SDK's standalone mode: no session or token is needed to start, the recording is a file on this Mac, and Bloom sends it to VideoDB itself. An earlier recording keeps being processed while you record the next. Recording uses the default microphone, so the microphone chooser is gone.
- Quit: a second, older check could still ask "Bloom is still processing a recording" after the quiet quit and leave Bloom running; it now applies to the sample engine only.

## [2.3.5] - 2026-11-13

- An earlier recording never blocks the next one: Start is available as soon as a recording's file is on this Mac, including after a failed recording or a failed recovery. A recording still being processed is set aside while you record and continues afterwards.
- Bloom asks before quitting only while it is recording or still writing the file; otherwise it quits at once and continues processing on the next launch. Launch no longer waits for earlier recordings.
- Setup: the microphone row waits for macOS's answer and turns on as soon as access is given, instead of staying "Off" after access was granted. The line about where recordings go is removed from the Permissions step.
- Wording: recordings are "Processing" and then ready; a failed one "Needs recovery" with "Recover". "Upload" and "Retry" no longer appear.
- Setup: "Reopen Bloom" after granting screen recording restarts without the quit warning when nothing is being captured or finalised; a retained failed upload no longer blocks it.
- Search: a search with no matches shows "No moments found" instead of a connection error.

## [2.3.4] - 2026-11-13

### Rebuilt app
- Bloom is rebuilt: a menu-bar recorder with one tray panel for every recording state, a three-step setup, and a main window with a recording browser, transcript and player. The previous app's code is removed.
- Recording is local, with marks, pause and resume; each recording is finalised, uploaded and processed with durable recovery after a quit or lost connection.
- The API key is validated before saving locally; sign-out is available from the menu and Settings.
- Bundled HLS playback, confirmed rename, delete and download, a single-instance guard and a quit prompt while a recording is saving.
- The main window is an app with a sidebar: Home, Recordings and Search, the account's VideoDB collections (others open read-only), and the credit balance. One recording opens alone, with its transcript as paragraphs with times.
- A recording opens on its Summary: a few sentences, key points and action items, each with the time it comes from. New recordings are transcribed once uploaded (a setting, on by default).
- `npm start` runs the app; `npm test` runs the automated tests.

### Internal testing fixes
- Save the API key locally without Keychain prompts, remove encryption wording, and show actionable sign-in errors. Updating from encrypted storage requires entering the key once.
- Restore setup when reopening Bloom, refresh displays after permission changes, and retain the Dock icon.
- Sign the complete macOS app bundle as Bloom and verify its identity before packaging.
- Package separate Apple Silicon and Intel installers with matching native capture binaries.

### Removed
- The floating control bar, camera bubble, separate permission and display-picker windows, and the local SQLite database with its `sql.js`, `dotenv` and older `videodb` SDK dependencies.
- Data from earlier releases is not migrated; sign in again after updating.

### Documentation
- Added configuration, local-install and verification instructions.
- Consolidated reset instructions, corrected source-backed feature/configuration descriptions and shortened the repository map.

### Repository
- Added shared ignore rules for local agent context, environment overrides, database sidecars, recordings and generated installers.

### Branding
- Aligned package license metadata with the MIT license file.

## [2.3.0] - 2026-04-06

### Audio
- Better audio input device support

### Library
- Updated VideoDB SDK to 0.2.6

## [2.2.0] - 2026-03-25

### Platform Support
- Windows support — recording, device selection, and permissions now work on Windows
- Windows installer (NSIS) for easy distribution

### Stability
- Improved capture process lifecycle to prevent orphaned processes
- Fixed recording failures caused by stale binary instances

### UI
- Native window controls on each platform

## [2.1.1] - 2026-03-25

### Library
- Delete recordings with slide-out animation and undo support
- Keyboard navigation — arrow keys to browse, Delete to remove
- Auto-select next recording after deletion
- Settings popover now shows recording shortcut and collection info

### Floating Bar
- Bar appears automatically when recording starts via keyboard shortcut
- Distinct on/off icons for screen toggle during recording
- Refreshed source toggle icons

## [2.1.0] - 2026-03-23

### Theme
- Full light and dark theme across all windows
- Theme syncs instantly between floating bar and library

### Library
- Dedicated "Bloom Recordings" collection for organized storage
- Settings popover with theme toggle and branding
- Chat button with VideoDB-styled design
- Custom tooltips and Material Symbols icon set

### Floating Bar
- Theme-aware controls, dividers, and icon tints
- Display picker with light theme support

## [2.0.0] - 2026-03-19

### Rebrand
- Bloom name, icon and branding refresh

### Floating Bar
- Always-on-top bottom bar with click-through and drag support
- Display picker with multi-monitor support
- Source toggles for mic, audio, camera, and screen
- Guided permissions flow with animated previews
- Context-aware system tray

### Library
- Sidebar list with inline video player
- Search, sort, rename, download, and share
- Chat with any recording via [VideoDB Chat](https://chat.videodb.io)
- Auto-sync pending recordings on open

## [1.5.2] - 2026-03-17

- Recording timer, global shortcut (Cmd+Shift+R), system tray, and notifications
- Light/dark theme support and share links with subtitles
- Pre-built DMG downloads for macOS

## [1.5.1] - 2025-02-24

- Removed Python backend — all logic runs inside Electron
- Simplified startup to `npm start`

## [1.5.0] - 2025-02-18

- Updated to VideoDB SDK v0.2.0
- Added Windows support

## [1.0.0] - 2025-02-05

- Initial release — screen, mic, and system audio capture with camera overlay and in-app playback
