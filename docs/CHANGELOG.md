# Changelog

## [2.0.0] — 2026-12-02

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

