# Contributing

We welcome contributions! Here's how to get started:

## Setup

```bash
git clone https://github.com/video-db/bloom.git
cd bloom
git switch release/3.1.0
npm ci
npm start
```

## Development

- **Run**: `npm start` — launches the Electron app directly
- **Main process**: `src/main/` — tray, windows, notifications, preferences, renderer bridge
- **Engine**: `src/engine/` — capture and VideoDB; the only code that talks to either
- **Renderer**: `src/ui/` — onboarding, tray panel and main window
- **Preload**: `src/preload.js` — context bridge between renderer and main

## Submitting Changes

1. Fork the repository and create a feature branch from the target `release/<version>` branch. The first is `release/3.1.0`.
2. Make your changes with clear commit messages
3. Run the [verification checks](docs/runbook.md#verify) and update code-coupled docs in the same PR.
4. Open a pull request into that same release branch for squash merging. The `stage` branch is retired.
5. GitHub runs `npm test` on the pull request. Fix any failure before asking for review.

Release files are built from the clean, fetched head of the release branch matching `package.json`. The tag `v<version>` points to the exact commit used for the build. After publication, only documentation pull requests updating README download links and release notes go to `main`.

Read [AGENTS.md](AGENTS.md) for documentation placement and contributor checks.

## Issues

Report bugs or request features at [GitHub Issues](https://github.com/video-db/bloom/issues).

## License

Contributions are licensed under MIT.
