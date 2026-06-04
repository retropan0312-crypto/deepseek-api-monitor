# DeepSeek Monitor

DeepSeek Monitor is a macOS desktop app for tracking DeepSeek API usage. It stores usage metadata locally in SQLite, shows account and token summaries, and does not store chat content or API keys.

## Features

- Account balance from the signed-in DeepSeek Platform web session
- Monthly and recent-range spend
- API request count
- Total token usage
- Model breakdown for DeepSeek models
- Daily token bar charts
- 7-day and 30-day summaries
- Manual import for DeepSeek usage export files
- Local reset for stored usage, balance, and login-session data

DeepSeek does not expose full account-wide historical usage through `DEEPSEEK_API_KEY`, so this app syncs usage through the DeepSeek Platform web session.

## Project Structure

```text
.
├── assets
│   ├── app-icon.png
│   └── app-icon.svg
├── electron
│   ├── database.ts      # SQLite schema, migrations, summaries, settings, balances
│   ├── historySync.ts   # DeepSeek Platform login/session sync and usage capture
│   ├── importer.ts      # ZIP/CSV/JSON usage import parsing
│   ├── ipc.ts           # IPC handlers exposed to the renderer
│   ├── main.ts          # Electron windows, app lifecycle, menu, database startup
│   ├── preload.ts       # contextBridge API
│   └── pricing.ts       # Cost estimates for manual usage records
├── scripts
│   ├── build-renderer.mjs
│   ├── import-deepseek-export.mjs
│   └── package-mac.mjs
├── src
│   ├── components
│   │   ├── Dashboard.tsx
│   │   └── format.ts
│   ├── App.tsx
│   ├── main.tsx
│   ├── styles.css
│   └── types.ts
├── index.html
├── package.json
├── package-lock.json
└── tsconfig.json
```

Build outputs are written to `dist/`, `dist-electron/`, and `release/`.

## Install

```bash
npm install
```

`better-sqlite3` is a native dependency. The `postinstall` script runs `electron-rebuild` so the native module matches Electron's runtime.

## Development

```bash
npm run dev
```

This builds the renderer, bundles the Electron main/preload files, and opens the desktop app.

## Checks

```bash
npm run typecheck
npm run build
```

`npm run build` produces the renderer bundle in `dist/` and Electron bundles in `dist-electron/`.

## Package for macOS

```bash
npm run package:mac
open "release/DeepSeek Monitor.app"
```

The packaging script creates `release/DeepSeek Monitor.app`, copies the runtime files and required native modules, generates the app icon, clears quarantine attributes, and signs the app locally with an ad-hoc signature.

If you need to distribute a zip, recreate it after packaging so it contains the latest app bundle.

## Usage Sync

The sync flow uses a persistent Electron browser partition named `persist:deepseek-platform`.

1. The app opens `https://platform.deepseek.com/usage`.
2. If the session is not logged in, interactive sync shows the login window.
3. After login, the app tries to read account and balance data from known Platform endpoints.
4. For each recent month, it first attempts JSON usage endpoints.
5. If JSON usage data is empty, it falls back to the monthly usage ZIP export.
6. Parsed usage records are upserted into SQLite by `source_ref`.

Stored usage rows include dates, model names, request counts, token counts, USD estimates, CNY costs, and source references.

## Manual Import

The app can import:

- DeepSeek monthly usage export ZIP files
- CSV usage files
- JSON row arrays

Supported imports are parsed by `electron/importer.ts` and inserted into the same local SQLite database.

## Data Storage

Runtime data is stored in Electron's `userData` directory for this app:

- `deepseek-monitor.sqlite`
- Electron session storage for the DeepSeek Platform login

The app does not store `DEEPSEEK_API_KEY`.

## Pricing Notes

Manual usage records use estimates from `electron/pricing.ts`.

DeepSeek can change pricing, so update `electron/pricing.ts` before relying on estimates for billing decisions.
