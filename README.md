# Browser-Automation

**Browser-Automation** is a local-first **Autonomous AI Browser Agent** Chrome Extension (Manifest V3) that understands natural-language objectives, reads `agent.md`, plans multi-step workflows using your existing logged-in **Gemini web session** (`https://gemini.google.com`), controls browser tabs safely, observes results via DOM state inspection, recovers from errors, and persists execution across reloads and service worker restarts.

---

## Core Capabilities

- **Free Gemini Browser-Session Integration (`gemini.google.com`):** Connects through the normal Gemini website interface using your active Google browser login—no API key or paid Gemini API subscription required. Never extracts cookies, passwords, or auth tokens, and never fakes connection when signed out or blocked.
- **Primary `agent.md` Instruction System:** Ships with a root [`agent.md`](agent.md) specification and an in-extension **agent.md** editor/uploader defining identity, rules, decomposition standards, origin permissions, AI data-minimization policies, error recovery policies, completion criteria, and immutable safety boundaries.
- **Autonomous Planning & Continuous Execution Engine:** Implements an asynchronous **Observe → Think → Validate → (Approval / Context Preview) → Act → Verify → Persist → Recover** loop running inside the MV3 background service worker:
  - Phase A–C task decomposition with topological dependency validation, priority ordering, and completion criteria.
  - Strict JSON schema + origin/action validation before any action executes (never runs arbitrary AI-generated scripts).
  - Centralized recovery for missing elements (`ELEMENT_NOT_FOUND`), Gemini timeouts/delays, navigation interruptions, and partial outcomes, plus loop detection and configurable safety limits.
  - Full **Start**, **Pause**, **Resume**, **Retry**, **Clear Session**, and **Emergency Stop** controls, plus startup reconciliation after service worker suspension.
- **Semantic Browser Controller:** Locates interactive elements using accessible names, `<label>` associations, ARIA roles, visible text, placeholders, `data-testid`, and DOM hints (`MutationObserver` waits—never brittle fixed-delay polling).
- **GUVI CodeKata First Integration + Monaco Code Workspace:** Preserves full GUVI CodeKata problem extraction, language detection (`C`, `C++`, `Java`, `Python`, `JavaScript`), locally bundled Monaco Editor workspace, Ace/Monaco/CodeMirror/Textarea adapters, and debugging workflows—while strictly distinguishing practice sessions from restricted/graded assessments and never bypassing clipboard protections or auto-submitting answers.
- **Optional Local / Cloud AI Fallback:** Also supports local **LM Studio** (`http://127.0.0.1:1234/v1`) and OpenAI-compatible Cloud API providers in **Settings -> AI**.

---

## Architecture Overview

```
agent.md                        # Primary autonomous agent instruction template
public/manifest.json            # Manifest V3 config (storage, sidePanel, activeTab, scripting, tabs, alarms)
src/
  agent/                        # agent.md parser, planner, action validator, guardrails, recovery, execution engine
  gemini/                       # Gemini Web Bridge, prompt builders (untrusted DOM isolation), JSON parsers
  browser/                      # Background tab controller (navigation, permissions, screenshots, action routing)
  background/                   # MV3 service worker, message router, permissions helper
  content/                      # Target webpage controller + GUVI/Generic bridge + dedicated gemini-content.ts
  adapters/                     # Website adapter registry, GUVI CodeKata adapter & safety checks, Generic adapter
  editor/                       # Ace, Monaco, CodeMirror 5/6, and Textarea adapters
  ai/ & coding/                 # Optional OpenAI-compatible LM Studio / Cloud AI providers & coding tools
  storage/                      # Local persistence for agent.md, execution state/logs, settings, sessions, history
  sidepanel/                    # React 19 + Tailwind CSS v4 + Monaco Side Panel UI
tests/
  unit/                         # Agent, planner, validator, guardrails, controller, parser, editor, storage tests
  integration/                  # Gemini web DOM bridge, execution engine, AI provider, routing, UI tests
  e2e/                          # Playwright Chromium unpacked MV3 extension E2E tests
scripts/                        # Build pipeline (Vite MV3 + Monaco workers + gemini-content) & dist verifier
docs/                           # Architecture, AI config, GUVI integration, development, testing, and report docs
```

---

## Prerequisites

- **Node.js** v20+ and **npm** v10+
- **Chromium-based Browser** (Google Chrome, Microsoft Edge, or Brave)
- A Google account signed into `https://gemini.google.com` in your browser (or optional local LM Studio / OpenAI-compatible endpoint)

---

## Installation & Build

```bash
npm install
npm run build
npm run verify:dist
```

Production bundle output in `dist/`:

```
dist/
├── manifest.json
├── agent.md
├── icons/
├── assets/
├── background/
│   └── service-worker.js
├── content/
│   ├── content-script.js
│   └── gemini-content.js
└── sidepanel/
    └── index.html
```

### Loading Unpacked in Chrome / Edge / Brave

1. Run `npm run build` so `dist/` is up to date.
2. Navigate to `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `dist/` directory inside this repository.
5. Open a browser tab to `https://gemini.google.com/app` and sign in with your Google account.
6. Click the **Browser-Automation** extension toolbar icon to open the Side Panel.

---

## Usage Workflow

1. **Verify Gemini Connection:** In the **Dashboard**, check that the Gemini badge shows **Gemini Web Session Ready** (if signed out, click **Gemini** to sign in, then click **Verify**).
2. **Review or Customize `agent.md`:** Open the **agent.md** tab to inspect, edit, or upload a `.md` instruction file.
3. **Select Target Tab & Grant Access (if needed):** Pick the target browser tab in **Active Target Tab**. Domains outside default permissions (`guvi.in`, `gemini.google.com`, `127.0.0.1`, `localhost`) can be enabled via **Grant Access** or **Settings -> Browser -> Site Permissions**.
4. **Launch Autonomous Task:** Enter a natural-language objective on **Dashboard** and click **Start**. Monitor tasks, activity phases, approval prompts, or context previews in real time, and use **Pause**, **Resume**, or **Stop** (Emergency Stop) anytime.
5. **Privacy Notice:** Context sent through your Gemini browser tab is transmitted to Google under your Google account. Use **Settings -> Privacy -> Page Context Sharing Policy** (`Minimal Context Only` or `Ask & Preview Locally Before Sending`) to control what is shared.

---

## Testing & Verification

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run verify:dist
npm run test:e2e
```

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Manual Testing Guide (Chrome)](docs/MANUAL_TESTING_GUIDE.md)
- [Supported Features](docs/SUPPORTED_FEATURES.md)
- [AI Configuration](docs/AI_CONFIGURATION.md)
- [GUVI Integration](docs/GUVI_INTEGRATION.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Testing Guide](docs/TESTING.md)
- [Security Model](docs/SECURITY.md)
- [Privacy Policy](docs/PRIVACY_POLICY.md)
- [Known Limitations](docs/KNOWN_LIMITATIONS.md)
- [Release & CWS Guide](docs/RELEASE.md)
- [Project Progress](docs/PROJECT_PROGRESS.md)
- [Changelog](docs/CHANGELOG.md)
- [Development Report](docs/DEVELOPMENT_REPORT.md)
