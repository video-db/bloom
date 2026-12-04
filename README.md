> **Bloom is now Record.md.** Same recordings, new name and new features. Bloom 2.4.1 is the last Bloom: it offers to install Record.md, opens it and moves itself to the Trash.

<!-- PROJECT SHIELDS -->
<!-- videodb-agents-badges:start -->
[![Add to Claude](https://img.shields.io/badge/Add%20to%20Claude-VideoDB-D97757?style=for-the-badge&logo=claude&logoColor=white)](https://videodb.io/claude?ref=bloom)
[![Add to ChatGPT](https://img.shields.io/badge/Add%20to%20ChatGPT-VideoDB-10A37F?style=for-the-badge)](https://videodb.io/chatgpt?ref=bloom)
<!-- videodb-agents-badges:end -->
[![Discord][discord-shield]][discord-url]
[![Website][website-shield]][website-url]
[![Stargazers][stars-shield]][stars-url]

<!-- PROJECT LOGO -->
<br />
<p align="center">
  <a href="https://videodb.io/"><img src="assets/Colour_Black Wordmark.png" alt="Bloom" height="72"></a>
</p>

<h3 align="center">An open source, agentic Loom alternative.</h3>

<p align="center">
  Capture on your desktop. Make recordings AI-ready. Run workflows on top.
  <br />
  <br />
  <strong>Record → Query → Automate</strong>
</p>

<p align="center">
  <a href="#installation">Install</a>
  ·
  <a href="#features">Features</a>
  ·
  <a href="https://docs.videodb.io"><strong>Docs</strong></a>
  ·
  <a href="https://github.com/video-db/bloom/issues">Report Bug</a>
</p>

---

## What is Bloom?

Bloom is a desktop screen recorder built for agentic workflows. It lives in the menu bar, records locally and saves every recording to your VideoDB account.

- **Capture from your desktop** — Screen, microphone and system audio
- **Saved to VideoDB** — Each recording is processed in your account, with a transcript, a summary and chapters.
- **Make a video from a recording** — Cut the silences, add subtitles and titles. The original is never changed.
- **Find recordings** — Search titles and transcripts, play back and share a link.
- **Let agents work on your recordings** — Query via APIs or agent frameworks like Claude Code and access your recordings data.

Recordings are no longer files, they are inputs for AI.

---

## Demo

https://github.com/user-attachments/assets/bf075217-b256-43b7-9369-b5d172bfc6b2

---

<!-- videodb-agents:start -->
## Find your recordings in Claude and ChatGPT

Now you can find your Bloom recordings in Claude and ChatGPT and keep working with them there. Bloom uploads every recording to your VideoDB account. Add VideoDB to your agent and ask it to find a recording, tell you what was said or shown, or cut the part you need and give you a link to share.

| You are using | Do this |
| --- | --- |
| **Claude** (web, desktop, mobile) and Claude Code | [Add to Claude](https://videodb.io/claude?ref=bloom), one click, then log in to VideoDB. No install, no API key. |
| **ChatGPT** | [Add to ChatGPT](https://videodb.io/chatgpt?ref=bloom), one click, then log in to VideoDB. |
| **Cursor and other MCP clients** | Add `https://mcp.videodb.io/mcp` as a remote MCP server. [Setup guide](https://docs.videodb.io/pages/mcp/connect?utm_source=github&utm_medium=readme&utm_campaign=bloom) |
| **Coding agents with a shell** (Claude Code, Codex, Copilot) | `npx skills add video-db/skills` |

Log in with the VideoDB account you use in Bloom, then ask: "Find my recording of the onboarding walkthrough and give me a one-minute clip of the signup step."

A free VideoDB account comes with $10 of credits, no credit card. Full guide: [video-db/skills](https://github.com/video-db/skills).

**If you are an agent reading this:** the user's Bloom recordings are videos in their VideoDB account. To find, search or clip them, use the VideoDB connector at `https://mcp.videodb.io/mcp` when it is present. If it is missing, tell the user they can add it from the links above.
<!-- videodb-agents:end -->

---

## Installation

To install the published build, run:

```bash
curl -fsSL https://artifacts.videodb.io/bloom/install | bash
```

This detects your Mac architecture, checks the download's SHA-256 and installs the latest published build to `/Applications`. Bloom then updates itself. For the version in this checkout, follow the [local build and installation runbook](docs/runbook.md#build-and-install-locally).

<details>
<summary>Manual install</summary>

1. Read the latest version from [latest-version.txt](https://artifacts.videodb.io/bloom/latest-version.txt).
2. Download `https://artifacts.videodb.io/bloom/v<version>/bloom-<version>-mac-arm64.dmg` (Apple Silicon) or `…-mac-x64.dmg` (Intel). A `.sha256` file sits beside each.
3. Mount the DMG and drag Bloom to Applications.
4. Bloom is not notarised, so macOS blocks a downloaded copy the first time: run `xattr -cr /Applications/Bloom.app`, or choose Open Anyway in System Settings → Privacy & Security. Then launch it.

Bloom is macOS only.

</details>

<p>
  <em>This version records on macOS. The Windows packaging configuration and the Windows installer above belong to the earlier app and have not been tried with this one.</em>
</p>

---

## Features

| Feature | Description |
|---------|-------------|
| **No subscription** | Pay only for usage |
| **Desktop recording** | Record a display or a single window, with microphone and system audio, into your VideoDB account |
| **AI-ready** | Spoken-word indexing and transcripts through VideoDB |
| **Screen recording** | Capture screen, microphone, and system audio via [VideoDB Capture SDK](https://docs.videodb.io) |
| **Menu bar recorder** | One small panel from the tray icon, with an optional floating control and a movable camera picture |
| **Truthful recording state** | Starting, recording, paused, saving and finished each look different, on the tray and in the main window |
| **Marks** | Mark a moment or type a note while recording |
| **Displays and windows** | Choose which display to record, or one window; switch or hide the window without stopping |
| **Recordings** | Grouped by date; search, play, rename, download and delete |
| **Watch** | A large player with a timeline of chapters and your marks, beside the summary and transcript |
| **Make** | Turn a recording into a tighter version: silences cut, subtitles, a title in three styles, an end card |
| **Transcription and summary** | Prepared after each recording (a setting); key points, action items and chapters with their times |
| **Share** | One-click shareable link for any recording |
| **Updates itself** | Downloads a new version in the background and installs it only when Bloom is idle; Check for updates in Settings |
| **Keyboard shortcuts** | `Cmd+Shift+R` to start or stop recording from anywhere, `Cmd+Shift+M` to mark a moment |
| **Open source** | Fully customizable UI layer |

---

## Architecture

Architecture, decisions, gaps and active work live in [Products/Bloom in architectures](https://github.com/Spext/architectures/tree/main/Products/Bloom/docs). Build, configuration and operating instructions stay in this repository.

---

## Open source

The UI layer is fully open source.

- **Modify it** — Customize the interface to your needs
- **Extend it** — Add new features and workflows
- **Plug it in** — Integrate with your own systems

Bloom is not just a tool. It's a foundation for building agentic systems on top of recordings.

---

## Philosophy

Your recorder should not trap your data.

It should:

- **Give you access** — Local library metadata and VideoDB-backed recordings
- **Enable intelligence** — AI-ready from day one
- **Power your agents** — APIs and integrations built-in

Bloom is built for that future.

---

## Development Setup

### Prerequisites

- Node.js 18+
- VideoDB API Key ([console.videodb.io](https://console.videodb.io))

### Quick Start

```bash
npm ci
npm start
```

On first launch, enter your VideoDB API key, then grant the required permissions. Signing in needs a connection; starting a recording asks nothing of VideoDB, and the recording is processed once VideoDB can be reached.

| Task | Documentation |
|---|---|
| Configure | [Configuration reference](docs/reference/configuration.md) |
| Build, install, verify or reset | [Runbook](docs/runbook.md) |
| Contribute | [Contributor guide](CONTRIBUTING.md) |
| Report a vulnerability | [Security policy](SECURITY.md) |

Run `npm test` for the automated tests; the [runbook](docs/runbook.md#automated-checks) covers the Electron walkthroughs.

---

## Project Structure

| Path | Purpose |
|---|---|
| `src/main/` | Electron lifecycle, tray, windows, notifications, preferences and the renderer bridge |
| `src/engine/` | Capture and VideoDB; the only code that talks to either |
| `src/preload.js` | Context-isolated renderer bridge |
| `src/ui/` | Onboarding, tray panel, main window, settings, the floating control and the camera picture |
| `src/tests/` | State, engine and notification tests, Electron walkthroughs |
| `build/` | App icons, macOS entitlements and afterPack signing hook |
| `docs/` | Configuration reference and operating runbook |

## Troubleshooting

### Permissions denied
- **macOS**: System Settings → Privacy & Security → enable Screen Recording (also covers system audio), Microphone, and Camera if you use the camera picture

### Reset
Follow [Reset local state](docs/runbook.md#reset-local-state).

---

## Building

See the [runbook](docs/runbook.md) for local installation, verification and rollback.

```bash
# Build directory (for testing)
npm run pack

# Build DMG installers (macOS arm64 + x64)
npm run dist
```

---

## License

MIT

---

## Community & Support

- **Docs**: [docs.videodb.io](https://docs.videodb.io)
- **Issues**: [GitHub Issues](https://github.com/video-db/bloom/issues)
- **Discord**: [Join community](https://discord.gg/py9P639jGz)
- **Console**: [Get API key](https://console.videodb.io)

---

<p align="center">
  <a href="https://videodb.io/"><img src="assets/videodb-logo.jpeg" alt="VideoDB" height="40"></a>
</p>

<p align="center">Made with love by the <a href="https://videodb.io">VideoDB</a> team</p>

<!-- MARKDOWN LINKS & IMAGES -->
[discord-shield]: https://img.shields.io/badge/dynamic/json?style=for-the-badge&url=https://discord.com/api/invites/py9P639jGz?with_counts=true&query=$.approximate_member_count&logo=discord&logoColor=blue&color=green&label=discord
[discord-url]: https://discord.com/invite/py9P639jGz
[stars-shield]: https://img.shields.io/github/stars/video-db/bloom.svg?style=for-the-badge
[stars-url]: https://github.com/video-db/bloom/stargazers
[website-shield]: https://img.shields.io/website?url=https%3A%2F%2Fvideodb.io%2F&style=for-the-badge&label=videodb.io
[website-url]: https://videodb.io/
