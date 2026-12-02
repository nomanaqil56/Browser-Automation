# Browser-Automation — Testing Guide

## 1. Unit Tests (`tests/unit/`)

Run with:

```bash
npm run test
```

Suites:
- `security.test.ts`: Prompt-injection delimiter sanitization, secret/token redaction, and `validateMessageSender` enforcement (trusted extension UI pages vs. webpage content scripts vs. foreign extensions).
- `agent-md-parser.test.ts`: Default `agent.md` parsing, custom section overrides, missing section warnings, policy conflict detection (`conflicts`), and immutable safety boundary enforcement.
- `planner.test.ts`: Phase A–C plan JSON parsing, dependency satisfaction, priority ordering, completion checks, cycle detection, and `replaceRemainingTasks` dynamic replanning.
- `action-validator-guardrails.test.ts`: Action schema validation, blocked origin protection, GUVI/assessment submission blocks, approval gates, loop & oscillation detection, execution limits, and recovery plan classification.
- `browser-controller.test.ts`: Semantic element resolution (`accessibleName`, `label`, `role`, `text`), DOM action verification (`type`, `select_option`, `click`, `press_key`, `wait_for_element`), password field & Enter key protections, and GUVI practice vs. restricted assessment detection.
- `problem-parser.test.ts`, `language-detection.test.ts`, `editor-adapters.test.ts`, `response-parser.test.ts`, `storage.test.ts`, `errors-validators.test.ts`: Core coding intelligence, GUVI extraction, editor restriction enforcement, storage persistence, and error serialization.

## 2. Integration Tests (`tests/integration/`)

Run as part of `npm run test`:
- `gemini-content.test.ts`: Exercises `createGeminiContentController` against Gemini DOM states (connected, `unauthenticated` ServiceLogin, `blocked_captcha`, `ui_changed`), `MutationObserver` streaming completion, chrome stripping, and mid-generation auth expiry.
- `execution-engine.test.ts`: Exercises `AutonomousExecutionEngine` through multi-step Observe-Think-Validate-Act-Verify loops, `ExecutionCheckpoint` persistence, dynamic `replan` actions, `ELEMENT_NOT_FOUND` recovery, approval gates, and MV3 restart reconciliation (`paused_ambiguous`).
- `ai-provider.test.ts`, `message-routing.test.ts`, `sidepanel-ui.test.tsx`: Verifies OpenAI-compatible local/cloud providers, background/content routing, `agent.md` editing, Gemini status UI, and GUVI workflows.

Verified baseline: **16 Vitest files / 52 tests passing** (`npm run test`).

## 3. Real Browser E2E Tests (`tests/e2e/extension.spec.ts`)

Build first, then execute:

```bash
npm run build
npm run verify:dist
npm run test:e2e
```

Launches Chromium with `--load-extension=dist` (**3 Playwright Chromium E2E tests passing**):
1. **Full Autonomous Workflow via Gemini Web DOM + Target Web App:** `agent.md` editing/persistence, Gemini Web session connection, multi-step planning, text input, intentional missing-element error recovery, user approval gate, verified DOM action completion, **Pause → Resume** workflow verification, reload persistence, and run history recording.
2. **Live GUVI CodeKata Integration:** Honest `No Open Gemini Tab` reporting, optional Local AI configuration, live problem reading on `odd-or-even-sum` and `palindrome-check`, Monaco Workspace rendering, Ace editor code insertion, and debugging.
3. **Live Gemini Sign-In Detection & Emergency Stop:** Opens real `https://gemini.google.com/app` in an unauthenticated profile to verify honest `Gemini Sign-In Required` detection, and verifies active task interruption via the **Emergency Stop** control.
