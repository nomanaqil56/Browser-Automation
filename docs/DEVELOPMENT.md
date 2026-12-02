# CodePilot AI — Development Guide

## Prerequisites

- **Node.js:** v20+ (tested on `v26.13.0`)
- **npm:** v10+ (tested on `11.20.0`)
- **Chromium Browser:** Google Chrome, Microsoft Edge, or Brave (with Developer Mode in `chrome://extensions` / `edge://extensions` / `brave://extensions`)
- **Optional Local AI:** LM Studio (`http://127.0.0.1:1234/v1`)

## Setup

```bash
npm install
```

To install Playwright Chromium for E2E browser tests:

```bash
npx playwright install chromium
```

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Vite watch mode rebuilding `dist/` (Side Panel, Background Service Worker, Content Script). |
| `npm run build` | Builds complete production extension into `dist/` including local Monaco workers. |
| `npm run verify:dist` | Validates `dist/manifest.json` and confirms every referenced icon, script, worker, and HTML asset exists. |
| `npm run typecheck` | Runs strict TypeScript compiler checking (`tsc --noEmit`). |
| `npm run lint` | Runs ESLint across all `.ts` / `.tsx` files. |
| `npm run test` | Runs Vitest unit and integration tests. |
| `npm run test:e2e` | Runs Playwright Chromium E2E tests against the unpacked extension in `dist/`. |

## Build Pipeline Details (`scripts/build-extension.mjs`)

Chrome Manifest V3 imposes strict module and Content Security Policy rules:
1. **Side Panel (`dist/sidepanel/index.html`):** Built via Vite + React + Tailwind CSS v4.
2. **Monaco Workers (`dist/assets/workers/`):** `editor.worker.js` and `ts.worker.js` are bundled locally as standalone IIFE scripts so `MonacoEnvironment.getWorker` loads them via `chrome.runtime.getURL(...)` without `blob:` URLs or external CDNs.
3. **Background Service Worker (`dist/background/service-worker.js`):** Built as a single self-contained ES module (`codeSplitting: false`).
4. **Content Script (`dist/content/content-script.js`):** Built as a single self-contained IIFE (`codeSplitting: false`) so it injects cleanly into webpages without static ES import errors.

## Adding a New Website Adapter

1. Create a folder under `src/adapters/<platform>/` implementing `WebsiteAdapter` from `src/adapters/adapter-interface.ts`.
2. Implement `matchesUrl`, `isProblemPage`, `extractProblem`, `detectLanguage`, `detectEditor`, `getEditorCode`, `insertCode`, `getExecutionOutput`, and `getObservationTargets`.
3. Register the adapter in `src/adapters/adapter-registry.ts` before `GenericCodingAdapter`.
4. Add matching URL patterns to `host_permissions` and `content_scripts` in `public/manifest.json` (or rely on optional host permissions via `chrome.permissions`).
5. Add unit/fixture tests in `tests/unit/`.
