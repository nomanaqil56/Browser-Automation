# Browser-Automation — Development Guide

## Prerequisites

- **Node.js:** v20+ (verified on `v26.13.0`)
- **npm:** v10+ (verified on `11.20.0`)
- **Chromium Browser:** Google Chrome, Microsoft Edge, or Brave (with Developer Mode enabled)

## Setup

```bash
npm install
npx playwright install chromium
```

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Vite watch mode rebuilding `dist/`. |
| `npm run build` | Builds complete MV3 extension into `dist/` (Side Panel, Monaco workers, Service Worker, Content Script, Gemini Content Bridge, and `agent.md`). |
| `npm run verify:dist` | Validates `dist/manifest.json`, `dist/agent.md`, `dist/content/gemini-content.js`, `dist/content/content-script.js`, workers, and Side Panel assets. |
| `npm run typecheck` | Runs strict TypeScript checks (`tsc --noEmit`). |
| `npm run lint` | Runs ESLint across all `.ts` / `.tsx` files. |
| `npm run test` | Runs Vitest unit and integration test suites. |
| `npm run test:e2e` | Runs Playwright Chromium E2E tests against the unpacked extension in `dist/`. |

## Build Pipeline Details (`scripts/build-extension.mjs`)

1. **Side Panel (`dist/sidepanel/index.html`):** Vite 8 + React 19 + Tailwind CSS v4.
2. **Monaco Workers (`dist/assets/workers/`):** Bundled locally (`editor.worker.js`, `ts.worker.js`) for MV3 CSP compliance (`script-src 'self'`).
3. **Background Service Worker (`dist/background/service-worker.js`):** Single ES module (`codeSplitting: false`) hosting `BackgroundMessageRouter`, `AutonomousExecutionEngine`, `GeminiWebBridge`, and `BrowserTabController`.
4. **Target Content Script (`dist/content/content-script.js`):** Single IIFE script injected on GUVI and user-permitted sites for DOM observation, element actions, and editor adapters.
5. **Gemini Content Script (`dist/content/gemini-content.js`):** Dedicated IIFE script scoped to `https://gemini.google.com/*` for verified browser-session communication.
6. **Primary Instructions (`dist/agent.md`):** Copied from root `agent.md`.
