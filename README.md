# DeepSeek Monitor

macOS desktop monitor for DeepSeek API usage. This app focuses only on DeepSeek API usage, saves local usage metrics in SQLite, and never stores full chat content.

## What It Tracks

- Account balance from DeepSeek Platform web session
- Monthly estimated spend
- API request count
- Total tokens
- Model usage, including `deepseek-chat` and `deepseek-reasoner`
- Daily token bar chart
- Last 7 days / 30 days summary

DeepSeek does not provide a full account-wide historical usage export through `DEEPSEEK_API_KEY`. This app syncs historical usage through the DeepSeek Platform web session and stores only usage metadata.

## Project Structure

```text
.
├── electron
│   ├── database.ts       # SQLite schema, settings, summaries, balance snapshots
│   ├── deepseek.ts       # DeepSeek balance and chat-completion calls
│   ├── ipc.ts            # Secure IPC handlers exposed to the renderer
│   ├── main.ts           # Electron window and app lifecycle
│   ├── preload.ts        # contextBridge API
│   └── pricing.ts        # Cost estimates from official DeepSeek pricing
├── src
│   ├── App.tsx
│   ├── main.tsx
│   ├── styles.css
│   ├── types.ts
│   └── components
│       ├── Dashboard.tsx
│       ├── ModelUsage.tsx
│       ├── Settings.tsx
│       ├── StatCard.tsx
│       ├── TokenBarChart.tsx
│       └── format.ts
├── index.html
├── package.json
├── tsconfig.json
└── scripts
    └── build-renderer.mjs
```

## Install

This project does not change shell profiles, macOS settings, or system configuration. Dependencies are installed only into this project directory.

```bash
npm install
```

`better-sqlite3` is a native dependency, so `postinstall` runs `electron-rebuild` inside `node_modules` to match Electron's runtime.

## Run in Development

```bash
npm run dev
```

The command builds the renderer with esbuild, builds the Electron main/preload files, and opens the desktop window.

## Build and Preview

```bash
npm run build
npm run preview
```

## Create a Named macOS App

Development mode runs Electron's own app bundle, so macOS can still show `Electron` in the system menu. To create a local app bundle named `DeepSeek Monitor.app`:

```bash
npm run package:mac
open "release/DeepSeek Monitor.app"
```

## How Usage Sync Works

Click `登录并同步` in Settings or `同步` on the dashboard. The app opens DeepSeek Platform if needed, uses the signed-in web session to download the monthly usage export, parses the usage CSV files, and inserts rows into SQLite:

```text
created_at
date_key
model
prompt_tokens
completion_tokens
total_tokens
prompt_cache_hit_tokens
prompt_cache_miss_tokens
reasoning_tokens
estimated_cost_usd
request_id
source
```

## Login Storage

The app no longer stores `DEEPSEEK_API_KEY`. DeepSeek Platform login state is held by Electron's normal browser session storage for this app profile.

## Pricing Notes

Cost is estimated from DeepSeek's official USD pricing page:

- `deepseek-chat`: input cache hit `$0.07` / 1M, input cache miss `$0.27` / 1M, output `$1.10` / 1M
- `deepseek-reasoner`: input cache hit `$0.14` / 1M, input cache miss `$0.55` / 1M, output `$2.19` / 1M

DeepSeek can change prices, so keep `electron/pricing.ts` in sync with the official pricing page before relying on billing estimates.
