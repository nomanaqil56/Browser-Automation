# Browser-Automation (`v3.0.0`)

**Browser-Automation** (`v3.0.0`) is a general-purpose, Antigravity-inspired **Autonomous Visual Computer-Use Browser Agent** Chrome Extension (Manifest V3) paired with a Windows 11 Native Desktop Companion. It sees rendered browser screens, reasons via multimodal Vision AI (**Google Gemini API**, **OpenAI Vision**, **Local LM Studio VLM**, or **Gemini Web**), operates the browser via DPI-aware OS mouse & keyboard interactions (with controlled DOM fallback), displays a live viewport activity glow, masks credentials cleanly, and verifies completion before claiming success.

---

## Core Capabilities

- **Visual Computer-Use Primary Loop (`native/` + `src/computer-use/`):** Captures browser windows with Per-Monitor DPI awareness (`2560x1600` scaled displays supported), sends compressed screenshots to Vision AI, maps coordinates accurately onto Win32 physical screen space, and executes real OS `SendInput` mouse/keyboard controls via Chrome Native Messaging (`com.browserautomation.companion`), falling back to DOM execution only when configured and appropriate.
- **Multimodal Vision Providers & Honest Capability Detection:** Supports **Google Gemini API** (`gemini-2.5-flash`), **OpenAI Vision** (`gpt-4o-mini`), **Local LM Studio VLMs** (`Qwen2.5-VL`, `LLaVA`, etc.), and **Gemini Web** (`gemini.google.com` clipboard/file image attachment with honest `VISION_ATTACHMENT_UNSUPPORTED` detection), rejecting text-only models cleanly before false visual execution.
- **Masked Credential Protection:** Never logs, stores, screenshots, or auto-types sensitive passwords/OTPs — prompts inline via a masked `input[type="password"]` gate and wipes memory immediately after OS typing.
- **Monochromatic Antigravity-Inspired Interface (`v3.0.0`):** Conversation-first black, charcoal, grey, and white Side Panel with minimal controls (`Agent`, `agent.md`, `Code`, `History`, `Settings`), Companion setup helper, live task progress, inline approval/input gates, and structured verification reports.
- **Live Browser Activity Visualization:** Displays a subtle Shadow-DOM-isolated animated glowing border around the active webpage viewport when analyzing, inspecting, clicking, typing, scrolling, navigating, or verifying, clearly distinguishing active, waiting, error, and completed states and fading away automatically when idle or finished.
- **Free Gemini Browser-Session Integration + Automatic Initialization (`gemini.google.com`):** Automatically detects the active tab, reconciles saved session state, probes available Gemini/Local AI providers, connects through your signed-in Gemini tab without API keys or credential extraction, and offers minimal 1-click recovery prompts when sign-in or origin permissions are required.
- **General-Purpose `agent.md` Instruction Engine:** Operates across general websites and web applications (research, navigation, multi-tab workflows, data extraction, form interaction, comparison, repetitive workflows, and online dev tools) while keeping GUVI as an optional coding adapter.
- **Autonomous Execution & Verification Engine:** Runs the full lifecycle (`UNDERSTAND -> PLAN -> OBSERVE -> ANALYZE -> VALIDATE -> EXECUTE -> VERIFY -> RECOVER -> REPLAN -> CONTINUE -> COMPLETE`), tracking expected vs actual results and observed evidence per task and automatically replanning alternative recovery paths when final verification finds unmet criteria.
- **Semantic Browser Intelligence:** Deep Light DOM, open Shadow DOM, and same-origin `<iframe>` traversal, interactive container disambiguation (`containerHint`), click obstruction detection, bare `contenteditable` handling, ARIA comboboxes, optional visual screenshot capture, and loop/safety guardrails.
- **Optional Coding & GUVI Page Tools:** Expandable **Page & Developer Tools** and Monaco **Code** workspace preserve problem extraction, explanation, debugging, and Ace/Monaco/CodeMirror insertion with strict assessment protections.

---

## Architecture Overview

```
agent.md                        # Visual-primary autonomous agent instruction template
public/manifest.json            # Manifest V3 config (storage, sidePanel, activeTab, scripting, tabs, alarms, nativeMessaging)
native/                         # Windows 11 Native Desktop Companion (Python 3.11 + Win32 DPI-aware capture/SendInput + HKCU installer)
src/
  computer-use/                 # Chrome Native Messaging bridge, DPI coordinate mapper, vision prompts/parsers, ComputerUseEngine
  agent/                        # agent.md parser, planner, action validator, guardrails, recovery, visual + DOM execution engine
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

## Installing the Windows 11 Native Desktop Companion (Visual Computer Use)

After loading `dist/` in Chrome, Edge, or Brave, copy your Extension ID from `chrome://extensions` (or **Settings -> Limits** inside the side panel) and run the zero-admin HKCU installer once:

```powershell
powershell -ExecutionPolicy Bypass -File native\installer\install-native-host.ps1 -ExtensionId "<YOUR_EXTENSION_ID>"
```

To verify companion unit tests & host registration:

```powershell
python -m unittest discover -s native/tests -v
powershell -ExecutionPolicy Bypass -File native\installer\install-native-host.ps1 -CheckOnly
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
