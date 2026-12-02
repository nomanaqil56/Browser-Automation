# CodePilot AI — Testing Guide

## Test Layers

### 1. Unit Tests (`tests/unit/`)
Run with:
```bash
npm run test
```
Covers:
- `problem-parser.test.ts`: GUVI CodeKata HTML extraction, missing-section warnings, execution output classification, Generic adapter fallback, and problem validation.
- `language-detection.test.ts`: Normalization across `C`, `C++`, `Java`, `Python`, `JavaScript`, GUVI `#editorModeSelectDesktop`, SlimSelect fallback, and `#ide-language-select`.
- `response-parser.test.ts`: `<think>` tag stripping, fenced JSON extraction, balanced JSON scanning, controlled code-block recovery, explanation & debug validation.
- `storage.test.ts`: Settings sanitization, API key redaction on export, recent problem deduplication, session restoration, and Markdown/JSON history export.
- `editor-adapters.test.ts`: Ace, Monaco, CodeMirror 5/6, and Textarea adapters, plus strict verification that `readOnly`, `disabled`, and `onpaste` protections are never bypassed and `userConfirmed: true` is enforced.
- `complexity-analyzer.test.ts` / `errors-validators.test.ts`: Static loop complexity estimation, constraint warnings, typed message validation, and user-friendly error formatting.

### 2. Integration Tests (`tests/integration/`)
Run as part of `npm run test`:
- `ai-provider.test.ts`: Uses a real local HTTP `127.0.0.1` OpenAI-compatible server to test `LocalAIProvider`, `CloudAIProvider`, `AIClient` SSE streaming, request cancellation (`AbortController`), auth failure handling, unreachable server handling, and all 5 languages.
- `message-routing.test.ts`: Verifies `BackgroundMessageRouter` <-> `createContentController` <-> `GuviCodeKataAdapter` <-> local OpenAI HTTP server end-to-end.
- `sidepanel-ui.test.tsx`: Verifies the React Side Panel UI (`<App />`) wired through `BackgroundMessageRouter` and `chrome.storage`.

### 3. End-to-End Browser Extension Tests (`tests/e2e/extension.spec.ts`)
Build first, then run:
```bash
npm run build
npm run test:e2e
```
Launches Playwright Chromium with `--load-extension=dist` and verifies:
- MV3 service worker registration & Side Panel loading with zero console/page errors.
- Real Monaco Editor rendering inside the Chrome Extension Side Panel.
- Settings persistence across reload.
- Real-time model discovery and streaming responses against a local HTTP OpenAI-compatible server.
- Live navigation to `https://www.guvi.in/code-kata/odd-or-even-sum/`, problem extraction, Python language detection, Ace Editor detection, explicit user-triggered insertion into GUVI's live Ace Editor, Explain/Chat/Debug flows, and navigation to `https://www.guvi.in/code-kata/palindrome-check/`.
- Honest `Disconnected` error state when local AI server is unreachable.

> **Testing Policy:** Automated E2E tests target only publicly accessible practice problems and never touch restricted or graded assessments.
