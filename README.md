# Browser-Automation (`v3.0.0`)

**Browser-Automation** is a general-purpose, Antigravity-inspired **Autonomous AI Browser Agent** Chrome Extension (Manifest V3) that understands natural-language objectives, follows [`agent.md`](agent.md), uses your logged-in **Gemini web session** (`https://gemini.google.com`) or optional Local/Cloud AI models, drives real browser tabs safely, displays a live viewport activity border during execution, verifies outcomes before claiming success, and recovers gracefully from failures.

---

## Core Capabilities

- **Monochromatic Antigravity-Inspired Interface (`v3.0.0`):** Conversation-first black, charcoal, grey, and white Side Panel with minimal controls (`Agent`, `agent.md`, `Code`, `History`, `Settings`), live task progress, inline approval gates, structured completion reports, and expandable advanced/developer drawers.
- **Live Browser Activity Visualization:** Displays a subtle Shadow-DOM-isolated animated glowing border around the active webpage viewport when analyzing, inspecting, clicking, typing, scrolling, navigating, or verifying, clearly distinguishing active, waiting, error, and completed states and fading away automatically when idle or finished.
- **Free Gemini Browser-Session Integration + Automatic Initialization (`gemini.google.com`):** Automatically detects the active tab, reconciles saved session state, probes available Gemini/Local AI providers, connects through your signed-in Gemini tab without API keys or credential extraction, and offers minimal 1-click recovery prompts when sign-in or origin permissions are required.
- **General-Purpose `agent.md` Instruction Engine:** Operates across general websites and web applications (research, navigation, multi-tab workflows, data extraction, form interaction, comparison, repetitive workflows, and online dev tools) while keeping GUVI as an optional coding adapter.
- **Autonomous Execution & Verification Engine:** Runs the full lifecycle (`UNDERSTAND -> PLAN -> OBSERVE -> ANALYZE -> VALIDATE -> EXECUTE -> VERIFY -> RECOVER -> REPLAN -> CONTINUE -> COMPLETE`), tracking expected vs actual results and observed evidence per task and automatically replanning alternative recovery paths when final verification finds unmet criteria.
- **Semantic Browser Intelligence:** Deep Light DOM, open Shadow DOM, and same-origin `<iframe>` traversal, interactive container disambiguation (`containerHint`), click obstruction detection, bare `contenteditable` handling, ARIA comboboxes, optional visual screenshot capture, and loop/safety guardrails.
- **Optional Coding & GUVI Page Tools:** Expandable **Page & Developer Tools** and Monaco **Code** workspace preserve problem extraction, explanation, debugging, and Ace/Monaco/CodeMirror insertion with strict assessment protections.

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
