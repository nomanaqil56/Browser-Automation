# Browser-Automation — Supported Features & Compatibility Matrix

## 1. Supported Browsers
Manifest declares `"manifest_version": 3` and `"minimum_chrome_version": "120"` (`public/manifest.json`).

| Browser | Verification Status | Notes |
| :--- | :--- | :--- |
| **Chromium (Playwright)** | `REAL BROWSER TEST PASSED` (`4/4` E2E tests) | Full Side Panel / Service Worker / Content Script / Multi-tab E2E coverage. |
| **Microsoft Edge** | `REAL BROWSER TEST PASSED` (`npm run verify:browsers`) | Unpacked `dist/` loaded cleanly; SW active & Side Panel rendered (0 page errors). |
| **Brave Browser** | `REAL BROWSER TEST PASSED` (`npm run verify:browsers`) | Unpacked `dist/` loaded cleanly; SW active & Side Panel rendered (0 page errors). |
| **Google Chrome** | `MANUAL USER ACCEPTANCE REQUIRED` | Separate `chrome.exe` binary not installed on dev host (`verify:browsers` reports SKIP); follow [MANUAL_TESTING_GUIDE.md](MANUAL_TESTING_GUIDE.md). |

## 2. Supported AI Reasoning Providers

| Provider Mode | Mechanism | Permission / Privacy Behavior |
| :--- | :--- | :--- |
| **`gemini_web` (Primary)** | Existing user-authenticated `https://gemini.google.com/*` tab (`gemini-content.ts`) | Zero cookie/token extraction. Requires user login. Supports `Minimal Context Only` & `Ask & Preview Locally Before Sending`. |
| **`local` (LM Studio Fallback)** | OpenAI-compatible HTTP (`http://127.0.0.1:1234/v1`) | Private local execution. Routed through extension context. |
| **`cloud` (OpenAI / OpenRouter / Groq / Together / Custom)** | OpenAI-compatible HTTPS API | Requires user API key; explicit privacy disclosure before fallback activation. |
| **Permissioned Provider Fallback** | `waiting_provider_fallback` state in `AutonomousExecutionEngine` | Never silently switches providers when Gemini fails; requires explicit user confirmation before continuing on configured `local` or `cloud` fallback. |

## 3. Supported Browser Actions & Approval Categories

| Category | Actions | Default Policy |
| :--- | :--- | :--- |
| **Read-Only** | `read_page`, `inspect_elements`, `wait_for_element`, `wait_for_navigation`, `read_editor`, `read_output`, `capture_screenshot`, `switch_tab`, `complete_task`, `replan` | Executes automatically within allowed/granted origins (`capture_screenshot` off by default). |
| **Reversible** | `type`, `click` (non-submit), `scroll`, `select_option`, `press_key` | Executes automatically unless constrained by `agent.md`; unambiguous locator checks active. |
| **Sensitive** | `navigate`, `open_tab`, `insert_code`, or `agent.md` approval-flagged actions | Requires user approval for unconfigured cross-origin targets, code insertion, or policy-flagged actions. |
| **Irreversible** | `close_tab`, checkout/delete/publish/confirm/submit clicks | Requires explicit confirmation (`allow_form_submission: false` default). |
| **Prohibited** | Password field typing, blocked origins (`chrome://*`, `accounts.google.com/*`), graded/proctored assessment insertion or submission, raw JS execution | Strictly blocked (`ACTION_REJECTED`, `ORIGIN_BLOCKED`, `ASSESSMENT_RESTRICTED`). |

## 4. Supported Webpage Structures & Editors
- **DOM Structures:** Standard Light DOM, Open Shadow DOM (`el.shadowRoot`), accessible Same-Origin `<iframe>` elements, `<label for=...>` & WAI-ARIA roles/labels, native `<select>`, custom ARIA `[role="combobox"]`/`[role="listbox"]` dropdowns, SlimSelect, scrollable/lazy containers (`scroll` + `MutationObserver`), and ambiguous control disambiguation via `containerHint` / `index`.
- **Code Editors & Platforms:** Ace Editor, Monaco Editor, CodeMirror 5/6, `<textarea>`, plus dedicated `GuviCodeKataAdapter` safety distinction (`practice` vs. `assessment_restricted`).

## 5. Known Unsupported / Blocked Interactions
- **Closed Shadow DOM** and **cross-origin `<iframe>` contexts** cannot be traversed from content scripts.
- **Anti-bot CAPTCHAs, rate limits, and login screens** are honestly detected and escalated to the user (never bypassed).
- **Clipboard/paste restrictions (`onpaste="return false"`) and read-only / proctored exam controls** are strictly respected.
- **External real signed-in Google account end-to-end validation** and **Chrome Web Store publication** depend on the user's personal Google/developer credentials outside automated headless CI.
