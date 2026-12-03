# Browser-Automation — Architecture

## Overview

**Browser-Automation** is a Manifest V3 Chrome Extension structured around four interconnected components plus shared persistence and validation layers:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    Side Panel UI (React + Tailwind + Monaco)                │
│  Dashboard · agent.md Editor · Chat · Code Workspace · History · Settings   │
└──────────────────────────────────┬──────────────────────────────────────────┘
                                   │ chrome.runtime messaging & state events
┌──────────────────────────────────▼──────────────────────────────────────────┐
│                 Background Service Worker (MV3 Orchestrator)                │
│  src/background/ · src/agent/ · src/browser/ · src/gemini/ · src/ai/        │
└───┬───────────────────────────────────────────┬─────────────────────────────┘
    │ chrome.tabs.sendMessage (Gemini Tab)      │ chrome.tabs.sendMessage / scripting (Target Tab)
┌───▼───────────────────────────┐   ┌───────────▼─────────────────────────────┐
│ Gemini Content Bridge         │   │ Target Browser Controller & Adapters    │
│ src/content/gemini-content.ts │   │ src/content/content-script.ts           │
│ Scoped strictly to            │   │ src/content/browser-controller.ts       │
│ https://gemini.google.com/*   │   │ src/adapters/guvi/ · src/editor/        │
└───────────────────────────────┘   └─────────────────────────────────────────┘
```

## Components

### 1. Local Browser Extension UI (`src/sidepanel/`)
- **Dashboard (`DashboardPage.tsx`):** Conversation-first monochromatic Antigravity-inspired Side Panel with agent status badge, synchronized active target tab selector, glowing live text activity feed (`ExecutionEvent` stream), collapsible **Execution details** disclosure (`Feed` / `Timeline` + task inspector), user approval & context-sharing preview gates, Start/Pause/Resume/Emergency Stop/Retry/Clear Session controls, tailored natural-language final verdicts, and preserved GUVI CodeKata quick tools.
- **`agent.md` Editor (`AgentMdPage.tsx`):** Load `.md` files, edit locally, reset to default, and inspect parsed policies (`identity`, `browserPermissions`, `aiCommunicationRules`, `errorRecoveryPolicies`, `safetyBoundaries`).
- **Chat & Monaco Workspace (`ChatPage.tsx`, `WorkspacePage.tsx`):** Locally bundled Monaco editor with offline workers in `dist/assets/workers/` compliant with MV3 CSP (`script-src 'self'`).
- **History & Settings (`HistoryPage.tsx`, `SettingsPage.tsx`):** Past autonomous runs, coding sessions, AI mode selection (`Gemini Web`, `Local AI`, `Cloud API`), execution limits, privacy sharing policies, local logs, and site permission management.

### 2. Gemini Web Session Bridge (`src/content/gemini-content.ts`, `src/gemini/`)
- Interacts strictly with the visible Gemini web interface (`https://gemini.google.com/*`).
- Verifies authentication state (`unauthenticated` if `ServiceLogin` or visible `Sign in` CTAs exist without an account badge; `blocked_captcha` if CAPTCHA/security challenges appear; `ui_changed` if expected composer/input controls disappear).
- Injects prompt text into Gemini's Quill `.ql-editor[role="textbox"]` composer, activates the enabled Send button, and monitors generation using `MutationObserver` until the Stop button disappears and the response text stabilizes.
- Prompt builders (`gemini-prompts.ts`) enforce trust boundaries by wrapping observed webpage content in `<UNTRUSTED_PAGE_OBSERVATION>` tags, include HTML5 media playback telemetry (`MediaPlaybackSummary`), and restrict payload length to `maxContextChars`.

### 3. Agent Orchestrator (`src/agent/`)
- **`agent-md-parser.ts`:** Parses Markdown sections into `AgentInstructions` while keeping security invariants locked (`neverExtractCredentials`, `neverBypassAntiCheat`, `neverAutoSubmitAssessments`, `neverExecuteUntrustedScripts`).
- **`planner.ts`:** Validates dependency DAGs (cycle detection via DFS), selects highest-priority runnable tasks whose dependencies are complete, and checks overall plan completion.
- **`action-validator.ts`:** Validates every proposed action against `ProposedAction` schema, `allowedOrigins` / `blockedOrigins`, explicit user-requested destination URL exemptions (`isUrlExplicitlyRequestedByObjective`), GUVI assessment submission rules, and approval policies.
- **`safety-guardrails.ts`:** Sliding-window exact-repeat and A-B-A-B oscillation loop detection plus action count, AI call count, and duration limits.
- **`event-stream.ts` & `final-response-generator.ts`:** Unified `ExecutionEvent` publisher mapping every runtime action into synchronized Side Panel live status text and browser viewport glow indicators, plus `buildTaskSpecificVerdict` for concise/summary/structured/failure final responses.
- **`recovery-engine.ts`:** Failure classification and recovery guidance (`ELEMENT_NOT_FOUND`, `GEMINI_TIMEOUT`, `GEMINI_AUTH_EXPIRED`, `NAVIGATION_TIMEOUT`, etc.).
- **`execution-engine.ts`:** Asynchronous Observe → Think → Validate → Act → Verify → Persist engine with HTML5 media playback progression verification (`verifyMediaPlaybackIfRequired`), window/Side Panel synchronization, `chrome.alarms` keepalive, and `hydrateOrReconcile()` startup recovery (`paused_ambiguous` after worker suspension).

### 4. Browser Controller & Website Adapters (`src/content/browser-controller.ts`, `src/browser/`, `src/adapters/`)
- `tab-controller.ts` synchronizes Side Panel visibility with active automation tabs (`activateBrowserWindowForExecution`), opens new tabs inside the active browser window (`open_tab` + window activation), and measures docked Side Panel viewport insets (`measureSidePanelInsetPx`).
- Semantic element resolution prioritizing accessible names, `<label>` associations, ARIA roles, visible text, placeholders, `data-testid`, and CSS selector fallbacks.
- Supports `navigate`, `open_tab`, `click`, `type`, `scroll`, `select_option`, `wait_for_element`, `wait_for_navigation`, `read_page`, `inspect_elements`, `insert_code` (Ace/Monaco/CodeMirror/Textarea), `read_editor`, `read_output`, permitted `capture_screenshot`, plus live `inspectMediaPlayback` (`<video>`/`<audio>` `paused`, `currentTime`, `duration`) and auto-clearing viewport activity glow.
- `src/adapters/guvi/guvi-workflow.ts` detects practice vs. graded/proctored assessment contexts and enforces non-bypass and non-auto-submit rules.

### 5. Visual Computer-Use Engine & Windows Native Companion (`src/computer-use/`, `native/`)
- **Native Desktop Companion (`native/`):** Python 3.11 + Win32 `ctypes` (`SetProcessDpiAwarenessContext(-4)` Per-Monitor v2 DPI awareness, `ImageGrab` + `PrintWindow` fallback with 1280px JPEG compression under Chrome's 1 MB Native Messaging limit, `SendInput` OS mouse/keyboard input, browser-focus & virtual-desktop bounds guards, and emergency key/button release).
- **Zero-Admin Installer (`native/installer/`):** Registers `com.browserautomation.companion` into `HKCU` Registry for Chrome, Edge, Brave, and Chromium using the unpacked Extension ID (`install-native-host.ps1` / `uninstall-native-host.ps1`).
- **Extension Visual Bridge (`src/computer-use/`):** `NativeCompanionBridge` manages Chrome Native Messaging request correlation and auto-reconnect, `coordinate-mapper.ts` maps image/normalized coordinates onto physical scaled screen pixels while excluding docked Chrome Side Panel coordinates (`safeMaxScreenX`), `vision-prompts.ts`/`vision-parser.ts` enforce structured visual action reasoning including `open_tab`/`navigate`, and `ComputerUseEngine` executes verified OS actions plus masked secret typing (`executeMaskedSecretEntry`).
- **Vision Capability Detection (`src/ai/vision-capability.ts`):** Validates multimodal image support across Google Gemini API (`generativelanguage.googleapis.com/v1beta/openai`), OpenAI Vision, LM Studio VLMs, and Gemini Web image attachment.
