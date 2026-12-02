# Browser-Automation — Changelog

## Release 2.0.0+ — Security Hardening, Checkpoints & Dynamic Replanning (`92811e9`)
- **Security Controls (`src/shared/security.ts`, `src/background/message-router.ts`):** Added `validateMessageSender` enforcing runtime extension identity, allowing top-level extension UI pages (`chrome-extension://<id>/...`), and restricting webpage content-script tabs to `PING` and `PROBLEM_DETECTED`.
- **Prompt & Log Sanitization (`src/gemini/gemini-prompts.ts`, `src/storage/agent-storage.ts`):** Added `sanitizeUntrustedText` and `redactSensitiveText` across untrusted page observations and persisted diagnostic logs.
- **Checkpoints, `press_key` & Dynamic `replan` (`src/agent/execution-engine.ts`, `src/agent/planner.ts`, `src/content/browser-controller.ts`):** Added pre/post-action `ExecutionCheckpoint` tracking, `lastSuccessfulResponseAt`, restart observation diff reconciliation, keyboard `press_key` action with GUVI restriction guardrails, and `replaceRemainingTasks()` dynamic replanning.
- **`agent.md` Conflicts & UI Surfacing (`src/agent/agent-md-parser.ts`, `src/sidepanel/pages/{AgentMdPage,DashboardPage}.tsx`):** Detected contradictory `agent.md` rules (`conflicts[]`) and displayed conflict notices, checkpoint count, and last Gemini response timestamp in the Side Panel.
- **Verification Expansion (`tests/`):** Added `tests/unit/security.test.ts`, expanded unit/integration specs (16 Vitest files / 52 tests passing), and added `Pause -> Resume` verification in Playwright E2E (`3` Chromium E2E tests passing).

## Baseline Autonomous Agent Commits (on `main`)
- **`bb73d67`** — `chore: add 4-stage execution progress UI and align remaining branding`: Added 4-stage execution progress visualization and aligned Browser-Automation branding.
- **`2bd2eaa`** — `feat: upgrade side panel autonomous agent UI, tests, and documentation`: Upgraded Side Panel with Agent Dashboard, `agent.md` page, approval/preview gates, Gemini connection indicator, Playwright Chromium MV3 E2E suite, and updated documentation.
- **`c4b948d`** — `feat: implement browser controller, GUVI safety workflow, planner, and autonomous execution engine`: Added semantic DOM controller, `tab-controller.ts`, dependency planner, action validator, safety guardrails, recovery engine, GUVI practice/graded workflow safety checks, and `AutonomousExecutionEngine`.
- **`792fd1a`** — `feat: add agent.md instruction system, shared agent contracts, and Gemini web session bridge`: Added `agent.md` parser/template, autonomous contracts/validators, `gemini-content.ts`, Gemini prompt/response parsers, and agent storage.
- **`ff974a1`** — `feat: implement CodePilot AI Chrome Extension MV3 coding companion`: Established initial Vite 8 + React 19 + MV3 extension, Monaco Workspace, Ace/CodeMirror/Monaco/Textarea adapters, GUVI CodeKata extraction, and Local/Cloud OpenAI-compatible AI engine.
- **`ee8fc55`** — `Initial commit`.
