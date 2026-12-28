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
- Check the target release branch and package version before updating or building.

## Branches

Use one `release/<version>` branch per version, starting with `release/3.1.0`. Create feature branches from the target release branch and open pull requests back to it for squash merging. The `stage` branch is retired. Commit messages and pull request descriptions are public. Keep people’s names, internal machines and internal documents out of them.

Build release files from a clean checkout at the fetched head of `origin/release/<version>`, where `<version>` matches `package.json`. Tag the exact built commit there as `v<version>`. After publishing, use documentation-only pull requests into `main` for README download links and release notes. Keep all implementation changes on the release branch.

## Documentation

| Content | Where |
|---|---|
| Setup, configuration, contracts, build/install/verify procedures, security policy and changelog | README, docs/reference, docs/runbook.md and the standard root files |

Update code-coupled documentation in the same PR as the code. Link to canonical facts rather than copying them. Cross-repository links use full GitHub URLs. Label source-only verification honestly; do not claim an installed or production check without evidence.

Write each Markdown prose paragraph on a single source line; let the reader wrap it.

Keep each page's established structure; obtain the owner's approval before a structural redesign. Comments should briefly explain a non-obvious why.

## Interface changes

The interface follows the approved designs. Wiring a surface to real data keeps its approved layout, controls and wording; if real data needs something the design lacks, stop and ask the owner. One interface change per commit, with the surface named in the message. Only the owner approves a design.

## Branding

The product is Record.md, renamed from Bloom on 30 Nov 2026, with its own app ID from 2 Dec 2026. Use Record.md in product text, `record-md` as the npm and Debian package name, and `record.md-<version>-<os>-<arch>` for release files; the update feed is `https://artifacts.videodb.io/record.md/`. The app ID is `com.videodb.record-md`; local data lives in the `Record.md` application-support folder, and the app never opens Bloom's folders. From 3.1.0, Record.md 3.0 and Bloom are not supported as a starting point: people uninstall them and install fresh ([Moving from Record.md 3.0](docs/guide.md#moving-from-recordmd-30)), so no code carries data or settings over from either. Kept on purpose: the recorder's owner name `bloom-…` (VideoDB sees it as the recorder's user ID, and the recorder keeps each recording under it), the renderer bridge `window.bloom` and `bloom:` IPC channels and the signing folder's name. SDK binary names and IPC identifiers are technical contracts, not product branding.
