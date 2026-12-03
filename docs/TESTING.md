# Browser-Automation — Testing Guide

## 1. Unit Tests (`tests/unit/`)

Run with:

```bash
npm run test
```

Suites:
- `security.test.ts`: Prompt-injection delimiter sanitization, secret/token redaction, `validateMessageSender` enforcement, untrusted `chrome.runtime.Port` stream rejection, and adversarial `<UNTRUSTED_PAGE_OBSERVATION>` prompt-wrapping checks.
- `agent-md-parser.test.ts`: Default `agent.md` parsing, custom section overrides, missing section warnings, policy conflict detection (`conflicts`), and immutable safety boundary enforcement.
- `planner.test.ts`: Phase A–C plan JSON parsing, dependency satisfaction, priority ordering, completion checks, cycle detection, and `replaceRemainingTasks` dynamic replanning.
- `action-validator-guardrails.test.ts`: Action schema validation, blocked origin protection, GUVI/assessment submission blocks, approval gates, loop & oscillation detection, execution limits, and recovery plan classification.
- `browser-controller.test.ts`: Semantic element resolution (`accessibleName`, `label`, `role`, `text`, `containerHint`), open Shadow DOM and same-origin `<iframe>` piercing, ambiguous element disambiguation (`ELEMENT_AMBIGUOUS`), ARIA custom combobox dropdowns, DOM action verification (`type`, `select_option`, `click`, `press_key`, `wait_for_element`), password field & Enter key protections, and GUVI practice vs. restricted assessment detection.
- `problem-parser.test.ts`, `language-detection.test.ts`, `editor-adapters.test.ts`, `response-parser.test.ts`, `storage.test.ts`, `errors-validators.test.ts`, `computer-use.test.ts`: Core coding intelligence, GUVI extraction, editor restriction enforcement, storage persistence, error serialization, HiDPI coordinate mapping (`2560x1600`), vision model capability detection, Native Messaging bridge correlation/error classification, hotkey safety, and masked secret entry.

## 2. Integration Tests (`tests/integration/`)

Run as part of `npm run test`:
- `gemini-content.test.ts`: Exercises `createGeminiContentController` and `GeminiWebBridge` across Gemini DOM states (connected, `unauthenticated` ServiceLogin, `blocked_captcha`, `ui_changed`, multi-tab authenticated selection), disabled Send button rejection, empty Stop `GEMINI_INCOMPLETE_RESPONSE` detection, `MutationObserver` streaming completion, chrome stripping, and mid-generation auth expiry.
- `execution-engine.test.ts`, `visual-computer-use.test.ts`: Exercises `AutonomousExecutionEngine` through both Visual Computer-Use (OS mouse/keyboard loop, visual verification, masked credential entry, non-vision guard, mid-task companion disconnect recovery, viewport activity glow states, Gemini Web attachment check) and secondary DOM fallback loops (`Observe-Think-Validate-Act-Verify`, non-hijacking of Gemini tabs, `permissionRequiredUrl`, `ExecutionCheckpoint`, keepalive alarm compliance, provider fallback approval, dynamic `replan`, recovery, approval gates, and MV3 restart reconciliation).
- `youtube-playback.test.ts`: Exercises side-by-side browser window + Side Panel synchronization (`activateBrowserWindowForExecution`), docked Side Panel screen-coordinate exclusion (`safeMaxScreenX`, `sidePanelWidthPx`), unified `ExecutionEvent` text stream & viewport indicator mapping, HTML5 `<video>` playback verification (`paused === false`, advancing `currentTime`), user-requested URL navigation exemptions, and `buildTaskSpecificVerdict` response tailoring.
- `ai-provider.test.ts`, `message-routing.test.ts`, `sidepanel-ui.test.tsx`: Verifies OpenAI-compatible local/cloud providers, background/content routing, `agent.md` editing, compact glowing live activity stream (`live-activity-stream`), collapsible `Execution details` inspector/timeline view, provider fallback approval, tailored final verdict rendering (`completion-report-card`), and GUVI workflows.

Verified baseline: **19 Vitest files / 80 tests passing** (`npm run test`), **2 security files / 8 tests** (`npm run verify:security`), and **4 Python Windows Native Companion tests** (`python -m unittest discover -s native/tests -v`).

## 3. Real Browser E2E, Cross-Browser & CI Pipeline

Build and verify locally or install `.github/workflows/ci.yml`:

```bash
python -m unittest discover -s native/tests -v  # Windows 11 Native Companion tests (4 tests)
npm run ci               # typecheck + lint + test (80) + build + verify:dist
npm run verify:security  # security & guardrail unit focus (8 tests)
npm run test:e2e         # Playwright Chromium unpacked MV3 E2E (6 tests)
npm run verify:browsers  # Unpacked MV3 load & SW/UI error check in Chrome (if installed), Microsoft Edge & Brave
```

Playwright Chromium E2E suite (`tests/e2e/extension.spec.ts` — **6 Playwright Chromium E2E tests**):
1. **Full Autonomous Workflow via Gemini Web DOM + Target Web App:** `agent.md` editing/persistence, Gemini Web session connection, multi-step planning, text input, intentional missing-element error recovery, user approval gate, verified DOM action completion, **Pause → Resume** workflow verification, reload persistence, and run history recording.
2. **Live GUVI CodeKata Integration:** Honest `No Open Gemini Tab` reporting, optional Local AI configuration, live problem reading on `odd-or-even-sum` and `palindrome-check`, Monaco Workspace rendering, Ace editor code insertion, and debugging.
3. **Live Gemini Sign-In Detection & Emergency Stop:** Opens real `https://gemini.google.com/app` in an unauthenticated profile to verify honest `Gemini Sign-In Required` detection, and verifies active task interruption via the **Emergency Stop** control.
4. **Complex DOM & Multi-Tab Research Workflow:** Verifies `ELEMENT_AMBIGUOUS` recovery with `containerHint` across multiple `"Continue"` buttons, open Shadow DOM input/button control, same-origin `<iframe>` interaction, ARIA `[role="combobox"]` / `[role="listbox"]` selection, cross-tab `open_tab` + `switch_tab` comparison, and collapsible Execution details Inspector, Timeline, and Final Verdict views.
5. **Visual Computer-Use UI & Viewport Glow Check:** Verifies Google Gemini API vision preset detection, text-only model warning banner, Windows Native Companion installer command showing exact live Extension ID, and Shadow DOM viewport activity glow states in real Chromium.
6. **YouTube New-Tab Search & Verified Playback:** Opens a new tab, navigates to YouTube, searches `"Blender 3D modeling"`, selects a video result, starts real HTML5 `<video>` playback (`paused === false` with advancing `currentTime`), renders glowing monochrome live activity in the Side Panel, auto-clears the browser viewport glow on completion, and outputs a task-specific verdict without generic boilerplate.
