# CodePilot AI

**CodePilot AI** is an installable Manifest V3 Chrome Extension coding companion that runs in the browser Side Panel alongside supported programming websites—starting with **GUVI CodeKata**—and integrates with local **LM Studio** or configurable OpenAI-compatible cloud AI providers.

---

## Key Features

- **Persistent Side Panel Workspace:** Opens from the browser toolbar and preserves active problem context, chat messages, and workspace code across tab switches, reloads, and MV3 service worker restarts.
- **GUVI CodeKata & Generic Page Adapters:** Extracts visible problem statements, input/output descriptions, constraints, sample examples, difficulty, selected language, and visible execution/compiler output using debounced `MutationObserver` and SPA navigation detection.
- **Real Local & Cloud AI Engine:**
  - **Local AI (LM Studio):** Connects to `http://127.0.0.1:1234/v1` (or custom URL), discovers models via `/v1/models`, streams responses over SSE, supports mid-stream cancellation, and handles offline/model-missing errors transparently.
  - **Cloud AI:** Presets for OpenAI, OpenRouter, Groq, Together AI, and custom OpenAI-compatible endpoints with locally stored API keys (redacted on export).
- **Programming Intelligence (5 Languages):** Solution generation, beginner-friendly walkthrough explanations, error debugging (compiler, runtime, expected vs. actual output), and complexity analysis for **C**, **C++**, **Java**, **Python**, and **JavaScript**.
- **Built-in Monaco Code Workspace:** Locally bundled Monaco Editor (100% MV3 CSP compliant) with syntax highlighting, formatting, editing, copy, and explicit user-triggered insertion into supported webpage editors (**Ace**, **Monaco**, **CodeMirror 5/6**, and **Textarea**).
- **Respectful Automation:** Never auto-submits assessments, never bypasses CAPTCHAs or paste/read-only protections, and requires explicit user confirmation before inserting code into page editors.

---

## Technology Stack

- **Extension:** Chrome Manifest V3, Side Panel API, Storage API (`local` & `session`), Runtime Messaging & Streaming Ports, Scripting API
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Monaco Editor (`monaco-editor`)
- **Build & Tooling:** Vite 8, ESLint 10, TypeScript 5.9
- **Testing:** Vitest, React Testing Library, jsdom, Playwright Chromium

---

## Architecture

```
public/
  manifest.json              # Manifest V3 config, narrowly scoped permissions
  icons/                     # 16, 32, 48, 128 PNG icons
src/
  background/                # MV3 service worker, message router, permissions helper
  content/                   # Content script, DOM MutationObserver, detectors
  adapters/                  # Adapter registry, GUVI adapter + parser, generic adapter
  editor/                    # Ace, Monaco, CodeMirror 5/6, Textarea page adapters
  ai/                        # Local/Cloud OpenAI-compatible providers, SSE, response parser
  coding/                    # Solution generator, explainer, debugger, complexity analyzer
  storage/                   # Settings, conversation sessions, recent problem history
  sidepanel/                 # React UI (Dashboard, Chat, Monaco Workspace, History, Settings)
  shared/                    # Types, constants, categorized errors, validators
tests/
  unit/                      # Unit tests
  integration/               # Provider, messaging, and UI integration tests
  e2e/                       # Playwright Chromium unpacked extension E2E tests
  fixtures/                  # HTML fixtures
scripts/                     # Icon generator, Vite MV3 multi-bundle build, dist verifier
docs/                        # Detailed architecture, dev, testing, AI, and GUVI docs
```

---

## Prerequisites

- **Node.js** v20+ and **npm** v10+
- **Chromium-based Browser** (Google Chrome, Microsoft Edge, or Brave)
- **LM Studio** (for local offline AI inference) or an API key for a compatible cloud provider

---

## Installation & Build

```bash
npm install
npm run build
npm run verify:dist
```

This generates the complete unpacked extension in `dist/`:
```
dist/
├── manifest.json
├── icons/
├── assets/
├── background/
├── content/
└── sidepanel/
```

---

## Installing in Chrome / Edge / Brave

1. Run `npm run build` so `dist/` is up to date.
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `dist` directory inside this project (`D:\Coding\Projects\Personal Projects\Extension\dist`).
5. Pin **CodePilot AI** to the toolbar and click its icon to open the persistent Side Panel.

---

## LM Studio Setup

1. Launch **LM Studio** and ensure a coding model (e.g., `Qwen2.5-Coder-7B-Instruct` or `Qwen3.5-9B`) is downloaded/loaded.
2. Open **Local Server** in LM Studio and start it on port `1234` (`http://127.0.0.1:1234/v1`).
3. Open CodePilot AI **Settings -> AI -> Local AI**, click **Discover Models**, select your model, and click **Save & Test AI Connection**.

---

## GUVI CodeKata Workflow

1. Open a GUVI CodeKata practice problem (e.g. `https://www.guvi.in/code-kata/odd-or-even-sum/`).
2. Click the **CodePilot AI** toolbar button to open the Side Panel.
3. Click **Read Problem** on the Dashboard (or allow auto-detection) and review/confirm the extracted problem and detected language.
4. Click **Generate Solution** to stream the implementation and open it in the Monaco **Code Workspace**.
5. Review or edit the code, then click **Insert into Editor** to insert into GUVI's Ace Editor.
6. Run your code independently on GUVI; if errors occur, click **Debug Code** to pull visible error output and generate a root-cause fix.

---

## Testing

```bash
# Typecheck + Lint + Unit & Integration tests
npm run typecheck
npm run lint
npm run test

# End-to-end Chromium extension tests (requires production build in dist/)
npm run build
npx playwright install chromium
npm run test:e2e
```

---

## Security & Limitations

- **API Keys:** Stored exclusively in `chrome.storage.local`; never hardcoded or sent to content scripts, and redacted on settings export.
- **No Anti-Cheat / Assessment Bypass:** Respects `readOnly`, `disabled`, and `onpaste` restrictions; never auto-submits code.
- **Platform Selectors:** GUVI CodeKata uses Qwik + Ace Editor + SlimSelect as verified on 2026-12-01. If GUVI updates its frontend markup, manual problem edit and Workspace copy remain available while updating `src/adapters/guvi/`.
- **Additional Websites:** Only `guvi.in` and `127.0.0.1`/`localhost` have default host permissions. Use **Settings -> Browser -> Grant Active Site** for other websites via optional host permissions.

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Testing Guide](docs/TESTING.md)
- [AI Configuration](docs/AI_CONFIGURATION.md)
- [GUVI Integration](docs/GUVI_INTEGRATION.md)
- [Development Report](docs/DEVELOPMENT_REPORT.md)
