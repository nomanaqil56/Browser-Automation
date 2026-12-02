# Changelog

## [2.0.0] — 2026-12-02

### Added
- **Gemini Browser-Session Reasoning (`src/content/gemini-content.ts`, `src/gemini/`):** Free logged-in `gemini.google.com` interface integration without API keys or credential/cookie extraction, using `MutationObserver` generation stabilization and strict JSON response parsers.
- **`agent.md` Instruction Engine (`agent.md`, `src/agent/agent-md-parser.ts`, `src/sidepanel/pages/AgentMdPage.tsx`):** Structured Markdown policy parsing with immutable safety invariants, conflict detection, file upload, and live policy preview.
- **Autonomous Planning & Continuous Execution Engine (`src/agent/`):** Phase A–C task graph planner with cycle detection and dynamic replanning (`replan`), `ActionValidator`, loop/oscillation detection, execution limits, centralized recovery engine, durable `ExecutionCheckpoint` persistence, pause/resume, approval/context-preview gates, and emergency stop.
- **General Browser Controller (`src/content/browser-controller.ts`, `src/browser/tab-controller.ts`):** Semantic element locators (`accessibleName`, `<label>`, ARIA role, visible text, placeholder, `data-testid`), `press_key` keyboard dispatch, `select_option` (native + SlimSelect), `MutationObserver` element waits, tab management, and GUVI practice vs. graded assessment safety detection (`src/adapters/guvi/guvi-workflow.ts`).
- **Security Layer (`src/shared/security.ts`):** Message sender validation (rejecting external extensions and privileged calls from content script tabs), prompt-injection boundary tag neutralization, and token redaction.
- **Agent Dashboard & Settings UI (`src/sidepanel/`):** Renamed product identity to **Browser-Automation**, added 4-stage `Execution Progress` indicator, task plan panel, live activity feed, approval/context-preview prompts, privacy controls, and run history.
- **Documentation & Tests:** Added `docs/PROJECT_PROGRESS.md`, `docs/SECURITY.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/CHANGELOG.md`, and unit/integration/Chromium E2E tests covering autonomous execution, Gemini web bridge, security controls, Pause/Resume, and Emergency Stop.

## [1.0.0] — 2026-12-01

### Added
- Initial Chrome Manifest V3 extension foundation (**CodePilot AI**): GUVI CodeKata adapter, Ace/Monaco/CodeMirror/Textarea editor integration, local LM Studio and OpenAI-compatible cloud providers, Monaco Side Panel Workspace, session storage, and initial Vitest/Playwright suite.

