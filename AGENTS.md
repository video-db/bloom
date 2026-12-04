# Record.md contributor and agent guide

Record.md is the Electron desktop recorder in `video-db/bloom`. Use `git` locally and `gh` for GitHub. Never include credentials, user recordings, generated installers or local agent context in commits.

## Code and checks

- `src/main/`: Electron lifecycle, tray, windows, notifications, preferences and the validated renderer bridge.
- `src/engine/`: the only code that talks to capture and VideoDB (`videodb/` real, `sample/` for design and tests).
- `src/preload.js`: main/renderer bridge; keep renderers context-isolated.
- `src/ui/`: renderers, one folder per surface (`panel/`, `workspace/`, `settings/`, `onboarding/`) plus `shared/`. See `src/README.md` for the layout and conventions.
- `build/`: native capture packaging and macOS signing hook.
- Install with `npm ci`; run with `npm start`; package with `npm run pack` or `npm run dist`.
- Run `npm test` for the state and engine tests, and the Electron walkthroughs in `src/tests/*.cjs` as described in `docs/runbook.md`. No lint script is declared.
- Do not assume main has the newest release. Check branch and package version before updating or building.

## Branches

This repository is public and is where Record.md is developed. Cut a feature branch from `stage` for each piece of work; when it is complete, open a pull request into `stage` and squash-merge it; `stage` goes into `main` for a release, and release files are built only from `main`. Delete a feature branch, locally and on GitHub, once every commit of it is in `stage`. Commit messages and pull request descriptions are public: name no people, internal machines or internal documents.

## Documentation

Follow the VideoDB documentation standard. The VideoDB team keeps it, and Record.md's decisions, trackers and interface change log, in its internal architecture docs (`Products/Bloom/docs`); they are not in this repository.

| Content | Canonical home |
|---|---|
| Setup, configuration, contracts, build/install/verify procedures, security policy and changelog | This repository: README, docs/reference, docs/runbook.md and standard root files |
| Architecture, decisions, learnings, gaps, plans and trackers | The VideoDB team's internal architecture docs, `Products/Bloom/docs` |

Update code-coupled documentation in the code PR. VideoDB staff open a paired PR in the internal architecture docs for knowledge changes, a decision's first; this repository's files, commits and PR text name no internal document, decision number or link to it. Link to canonical facts rather than copying them. Cross-repository links use full GitHub URLs.

VideoDB staff update the workstream tracker in the internal architecture docs before each step. Decisions are append-only with rejected alternatives; supersede with a new entry. Learnings describe a reusable practice and include evidence and how it was found. Open gaps, risks and proposals belong only in Record.md's gaps-and-optimisations.md. Descriptive pages state what exists. Label source-only verification honestly; do not claim an installed or production check without evidence.

Write each Markdown prose paragraph on a single source line; let the reader wrap it.

Keep each page's established structure; obtain the owner's approval before a structural redesign. Comments should briefly explain a non-obvious why; keep longer rationale in central decisions or learnings.

## Interface changes

The interface follows the approved designs. VideoDB staff record every change to what a person sees in the interface change log (`trackers/ui-change-log.md` in the internal architecture docs) before making it, with what, why and who asked, then add the commit. Wiring a surface to real data keeps its approved layout, controls and wording; if real data needs something the design lacks, stop and ask the owner. One interface change per commit, with the surface named in the message. Only the owner approves a design.

## Branding

The product is Record.md, renamed from Bloom on 30 Nov 2026, with its own app ID from 2 Dec 2026. Use Record.md in product text, `record-md` as the npm and Debian package name, and `record.md-<version>-<os>-<arch>` for release files; the update feed is `https://artifacts.videodb.io/record.md/`. The app ID is `com.videodb.record-md`; local data lives in the `Record.md` application-support folder, and the app never opens Bloom's earlier folders. A signed-in account's "Bloom Recordings" collection is renamed "Record.md Recordings" on first sign-in. Kept on purpose: the recorder's owner name `bloom-…` (so Record.md finishes recordings Bloom left unsent), the renderer bridge `window.bloom` and `bloom:` IPC channels, the release Mac's signing folder, and the internal architecture docs path `Products/Bloom`. SDK binary names and IPC identifiers are technical contracts, not product branding.
