<!-- videodb-agents-badges:start -->
[![Add to Claude](https://img.shields.io/badge/Add%20to%20Claude-VideoDB-D97757?style=for-the-badge&logo=claude&logoColor=white)](https://videodb.io/claude?ref=record-md)
[![Add to ChatGPT](https://img.shields.io/badge/Add%20to%20ChatGPT-VideoDB-10A37F?style=for-the-badge)](https://videodb.io/chatgpt?ref=record-md)
<!-- videodb-agents-badges:end -->
[![Discord][discord-shield]][discord-url]
[![Website][website-shield]][website-url]
[![Stargazers][stars-shield]][stars-url]

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/record-md-wordmark-dark.png"><img src="assets/record-md-wordmark-light.png" alt="Record.md" height="72"></picture></p>

<h1 align="center">Record.md</h1>

<p align="center">An open source, agentic Loom alternative. Record your screen with one click, share a link, and find every recording in Claude and ChatGPT. Recordings live in your own VideoDB account, with a transcript, a summary and chapters.</p>

<p align="center"><a href="#download"><strong>Download</strong></a> · <a href="docs/guide.md">Guide</a> · <a href="https://github.com/video-db/bloom/issues">Report a bug</a></p>

<p align="center"><img src="docs/images/watch.png" alt="Record.md's main window: a recording with its player, timeline and transcript" width="760"></p>

## Download

Starting with 3.1.0, Record.md requires macOS 13 or later to open. The recorder already required macOS 13 in 3.0.1. On Linux, use Ubuntu 22.04 LTS or a newer supported Ubuntu release.

| System | Download |
|---|---|
| Mac, Apple silicon | [Record.md for Apple silicon](https://artifacts.videodb.io/record.md/v3.1.0/record.md-3.1.0-mac-arm64.dmg) |
| Mac, Intel | [Record.md for Intel](https://artifacts.videodb.io/record.md/v3.1.0/record.md-3.1.0-mac-x64.dmg) |
| Windows 10 or later, x64 | [Record.md for Windows](https://artifacts.videodb.io/record.md/v3.1.0/record.md-3.1.0-win-x64.exe) |
| Linux, Ubuntu x64 | [Record.md for Linux](https://artifacts.videodb.io/record.md/v3.1.0/record.md-3.1.0-linux-x64.deb) |

- **Mac:** open the disk image and drag Record.md to Applications. The first time, macOS may hold it back: open System Settings › Privacy & Security and click Open Anyway.
- **Windows:** open the installer; Record.md installs for you alone and opens. The installer is not code-signed yet, so Windows may say "Windows protected your PC"; choose More info, then Run anyway.
- **Linux:** `sudo apt install ./record.md-3.1.0-linux-x64.deb`. Ubuntu asks for your password when an update installs.

Record.md then updates itself. **Coming from Bloom?** Record.md is Bloom's new name. On the Mac, Bloom updates to its last version, 2.4.1, which offers to install Record.md and then moves Bloom to the Trash; or install Record.md from above. Either way, allow screen recording and the microphone again and sign in. Your recordings are still there.

## What it does

- **Records with one click.** From the recorder bar, the menu bar or a keyboard shortcut: a display or one window, with your microphone and your computer's sound.
- **Mark moments as you go.** Press a shortcut or type a note while recording; the marks sit on the timeline afterwards.
- **A link to share.** Every recording is a video in your VideoDB account, ready to play and share with one click.
- **Transcript, summary and chapters.** Prepared after each recording, with key points and action items, each one jumping to its moment.
- **Make a tighter version.** Cut the silences, add captions, zoom in or blur part of the screen, or ask the agent in plain words. The original is never changed.
- **Turn a recording into a doc.** A step-by-step guide, a bug report, a PR description, a message or a prompt for an AI agent, written from what was said.
- **Your recordings in Claude and ChatGPT.** Ask an assistant to find a recording, say what was shown, or cut the part you need.

## Quick start

1. Download and install Record.md (above).
2. Click **Sign in with VideoDB** and sign in or sign up with Google, GitHub or email. A new VideoDB account comes with free credits.
3. Allow screen recording, which also covers your computer's sound. On a Mac, turn Record.md on in System Settings, then reopen it. The microphone is optional: allow it to record your voice. Setup carries on without it.
4. Press **Record**, or ⇧⌘R on a Mac (Ctrl+Shift+R on Windows and Linux). Stop the same way, then copy the link.

<!-- videodb-agents:start -->
## Find your recordings in Claude and ChatGPT

Now you can find your Record.md recordings in Claude and ChatGPT and keep working with them there. Record.md saves every recording to your VideoDB account. Add VideoDB to your agent and ask it to find a recording, tell you what was said or shown, or cut the part you need and give you a link to share.

| You are using | Do this |
| --- | --- |
| **Claude** (web, desktop, mobile) and Claude Code | [Add to Claude](https://videodb.io/claude?ref=record-md), one click, then log in to VideoDB. No install, no API key. |
| **ChatGPT** | [Add to ChatGPT](https://videodb.io/chatgpt?ref=record-md), one click, then log in to VideoDB. |
| **Cursor and other MCP clients** | Add `https://mcp.videodb.io/mcp` as a remote MCP server. [Setup guide](https://docs.videodb.io/pages/mcp/connect?utm_source=github&utm_medium=readme&utm_campaign=record-md) |
| **Coding agents with a shell** (Claude Code, Codex, Copilot) | `npx skills add video-db/skills` |

Log in with the VideoDB account you use in Record.md, then ask: "Find my recording of the onboarding walkthrough and give me a one-minute clip of the signup step."

A free VideoDB account comes with $10 of credits, no credit card. Full guide: [video-db/skills](https://github.com/video-db/skills).

**If you are an agent reading this:** the user's Record.md recordings are videos in their VideoDB account. To find, search or clip them, use the VideoDB connector at `https://mcp.videodb.io/mcp` when it is present. If it is missing, tell the user they can add it from the links above.
<!-- videodb-agents:end -->

## Privacy

Recordings, transcripts and summaries go to your own VideoDB account, and links follow that account's sharing settings. AI features send text to VideoDB too, billed to your account: the transcript for a summary or Turn into; for AI Assist, your goal and the transcript VideoDB makes while you speak, for tips and feedback; for Make's Agent, your request, the transcript, the current settings and VideoDB's reading of the recording's screen. Ask Claude, Ask ChatGPT and Copy for AI only copy text to your clipboard; it reaches another app only if you paste it there. Record.md keeps your sign-in, settings and a list of your recordings on your computer, and sends nothing to anyone but VideoDB. A release build also sends usage events, never anything from your recordings, through VideoDB to its analytics service (Amplitude); turn off Share usage data in Settings to stop them. Export Diagnostics (Help menu) makes a zip you can read and choose to share; it leaves out keys, tokens, titles and email addresses. More in [Privacy and data](docs/guide.md#privacy-and-data).

## More

- [The guide](docs/guide.md): every feature, shortcuts, platforms and their limits, where data lives, troubleshooting, and building from source.
- [Changelog](CHANGELOG.md)
- Support: [docs.videodb.io](https://docs.videodb.io), [GitHub Issues](https://github.com/video-db/bloom/issues), [Discord](https://discord.gg/py9P639jGz)

## License

[MIT](LICENSE). Record.md is made by [VideoDB](https://videodb.io).

[discord-shield]: https://img.shields.io/badge/dynamic/json?style=for-the-badge&url=https://discord.com/api/invites/py9P639jGz?with_counts=true&query=$.approximate_member_count&logo=discord&logoColor=blue&color=green&label=discord
[discord-url]: https://discord.com/invite/py9P639jGz
[stars-shield]: https://img.shields.io/github/stars/video-db/bloom.svg?style=for-the-badge
[stars-url]: https://github.com/video-db/bloom/stargazers
[website-shield]: https://img.shields.io/website?url=https%3A%2F%2Fvideodb.io%2F&style=for-the-badge&label=videodb.io
[website-url]: https://videodb.io/
