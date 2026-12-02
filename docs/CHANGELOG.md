# Changelog

## [3.0.0] — 2026-12-03

### Autonomous Agent Transformation
- **Monochromatic Antigravity UI (`src/sidepanel/`):** Redesigned Header, Agent conversation view, `agent.md`, Code Workspace, History, and Settings in a unified black, charcoal, grey, and white visual system with minimal navigation (`Agent`, `agent.md`, `Code`, `History`, `Settings`), sticky composer (`Auto` | `Ask` modes + expandable `Options`), expandable `Page & Developer Tools`, live status/activity feed, inline approvals, and structured completion reports.
- **General-Purpose `agent.md` (`agent.md`, `src/agent/agent-md-parser.ts`, `src/agent/action-validator.ts`):** Removed GUVI-specific assumptions from default origins (`https://*/*`, `http://*/*`), added wildcard origin/subdomain pattern matching, and expanded general web workflow & dynamic inspection policies while keeping GUVI as an optional adapter.
- **Live Browser Activity Visualization (`src/content/activity-indicator.ts`, `src/browser/tab-controller.ts`):** Added Shadow-DOM-isolated animated viewport border & top pill overlay (`active`, `waiting`, `error`, `completed`) driven by real execution events (`inspecting`, `analyzing`, `clicking`, `typing`, `scrolling`, `navigating`, `verifying`), auto-hiding cleanly on completion or `idle`.
- **Verification Recovery & Browser Intelligence (`src/agent/execution-engine.ts`, `src/content/browser-controller.ts`, `src/gemini/`):** Added per-task `expectedResult`, `actualResult`, `evidence`, `missingRequirements`, and `recoveryHistory`; separated action execution (`ok`) from observed state change (`verifiedOutcome`); added autonomous verification-failure replanning (`buildVerificationReplanPrompt`), Shadow-DOM-safe `elementFromPoint` obstruction checks, bare `contenteditable` support, and automatic screenshot capture during recovery when permitted.
- **Automatic Initialization & Provider Probing (`src/background/message-router.ts`, `src/background/service-worker.ts`, `src/sidepanel/hooks/useExtensionState.ts`):** Added `AI_DETECT_PROVIDERS`, live Gemini/auth tab refresh events, and automatic active target tab syncing.
- **Verification (`task-1124`):** Typecheck (0 errors), ESLint (0 errors), Vitest (`16` files / `62` tests), Security (`8` tests), Playwright Chromium E2E (`4/4` including live viewport indicator verification), `verify:dist` (`21.22 MB`), and Microsoft Edge & Brave unpacked MV3 checks passed.

## [2.0.0] — 2026-12-02

### Final Stabilization & Manual Chrome Readiness (`0c6a397`)
- **Gemini Web Bridge Reliability (`src/content/gemini-content.ts`, `src/agent/recovery-engine.ts`):** Fixed `waitForSendEnabled` resolving disabled Send buttons (`GEMINI_UI_CHANGED`), replaced fixed `startNewChat` delay with `MutationObserver` reset waiting, detected Stop finishing without output (`GEMINI_INCOMPLETE_RESPONSE`), and improved Quill selection activation.
- **Security & Port Hardening (`src/background/message-router.ts`):** Enforced `validateMessageSender` on `handlePort` connections and incoming stream messages to close untrusted tab port exposure.
- **Execution Engine & Permission Recovery (`src/agent/execution-engine.ts`, `src/browser/tab-controller.ts`, `src/agent/action-validator.ts`):** Prevented target selection from hijacking open `gemini.google.com` tabs or crashing before `open_tab` when starting from Chrome New Tab, required genuine final verification (`verifyFinalObjective` fails/pauses honestly instead of reporting completed on verification errors), and captured `permissionRequiredUrl` on `PERMISSION_DENIED`.
- **Dashboard & Cross-Browser Verification (`src/sidepanel/`, `scripts/verify-browsers.mjs`, `docs/MANUAL_TESTING_GUIDE.md`):** Auto-synced active target tab on `AGENT_STATE_CHANGED`, added 1-click **Grant Access & Retry** button on permission blockers, expanded security/Gemini/engine tests (`16` Vitest files / `59` tests, `7` security checks, `4` Playwright E2E), verified Microsoft Edge & Brave unpacked loading with zero console errors, and authored [MANUAL_TESTING_GUIDE.md](MANUAL_TESTING_GUIDE.md).

### Added & Hardened (`5af7370`)
- **MV3 Lifecycle & Alarm Compliance:** Fixed `chrome.alarms` keepalive interval from `0.4` min to `0.5` min (`30s`, Chrome 120+ compliant), added `minimum_chrome_version: "120"`, and strengthened `hydrateOrReconcile()` + `resume()` idempotency checks on interrupted consequential checkpoints.
- **Permissioned AI Provider Fallback & Multi-Tab Gemini Discovery:** `GeminiWebBridge` scans multiple Gemini tabs to select an authenticated, ready session automatically. When Gemini is unavailable and Local/Cloud AI fallback is configured, `AutonomousExecutionEngine` pauses in `waiting_provider_fallback` with explicit user consent & cloud disclosure before switching providers.
- **Complex DOM & Multi-Tab Browser Controller:** Upgraded `src/content/browser-controller.ts` and `src/browser/tab-controller.ts` with open Shadow DOM & same-origin `<iframe>` traversal (`querySelectorAllDeep`), `containerContext` + `containerHint` / `ELEMENT_AMBIGUOUS` disambiguation, scrollable container waits, ARIA `[role="combobox"]`/`[role="listbox"]` selection, visible non-password `value` reporting, and `open_tab` / `switch_tab` / `close_tab` actions with bounded `tabObservations` memory.
- **Dashboard Inspection, Timeline & Completion Report:** Upgraded `DashboardPage.tsx` with clickable inline Task Inspection, chronological Timeline/Checkpoints view toggle, action category badges (`read_only`/`reversible`/`sensitive`/`irreversible`), recovery log panel, provider fallback approval card, and structured Completion Report.
- **CI Template, Verification & Cross-Browser Matrix:** Added GitHub Actions CI template ([`ci.workflow.yml`](ci.workflow.yml)), hardened `scripts/verify-dist.mjs`, added `scripts/verify-browsers.mjs` (Microsoft Edge & Brave verified), expanded Vitest to `56` tests across `16` files and Playwright Chromium E2E to `4` tests, and published [SUPPORTED_FEATURES.md](SUPPORTED_FEATURES.md), [PRIVACY_POLICY.md](PRIVACY_POLICY.md), and [RELEASE.md](RELEASE.md).

### Core Release Foundations (`bb73d67`, `92811e9`)
- **Gemini Browser-Session Reasoning (`src/content/gemini-content.ts`, `src/gemini/`):** Free logged-in `gemini.google.com` interface integration without API keys or credential/cookie extraction, using `MutationObserver` generation stabilization and strict JSON response parsers.
- **`agent.md` Instruction Engine (`agent.md`, `src/agent/agent-md-parser.ts`, `src/sidepanel/pages/AgentMdPage.tsx`):** Structured Markdown policy parsing with immutable safety invariants, conflict detection, file upload, and live policy preview.
- **Autonomous Planning & Continuous Execution Engine (`src/agent/`):** Phase A–C task graph planner with cycle detection and dynamic replanning (`replan`), `ActionValidator`, loop/oscillation detection, execution limits, centralized recovery engine, durable `ExecutionCheckpoint` persistence, pause/resume, approval/context-preview gates, and emergency stop.
- **Security Layer (`src/shared/security.ts`):** Message sender validation (rejecting external extensions and privileged content-script calls while trusting top-level extension UI pages), prompt-injection boundary tag neutralization, and token redaction.

## [1.0.0] — 2026-12-01

### Added
- Initial Chrome Manifest V3 extension foundation (**CodePilot AI**): GUVI CodeKata adapter, Ace/Monaco/CodeMirror/Textarea editor integration, local LM Studio and OpenAI-compatible cloud providers, Monaco Side Panel Workspace, session storage, and initial Vitest/Playwright suite.

