# Browser-Automation — Known Limitations

1. **Gemini Web Interface Dependency:**
   - Because Gemini web-session reasoning interacts with the normal `https://gemini.google.com/*` DOM interface (without private API reverse engineering or cookie extraction), Google UI layout changes, regional rollouts, A/B experiments, rate limits, or CAPTCHA challenges can interrupt prompt submission or response parsing.
   - Mitigation: `inspectGeminiDomState()` checks explicitly for `ServiceLogin` / `Sign in` banners, CAPTCHA iframes/challenges, rate-limit alerts, and missing composer/input controls, surfacing `unauthenticated`, `blocked_captcha`, `rate_limited`, or `ui_changed` errors instead of silently failing. Users can also configure local **LM Studio** or OpenAI-compatible Cloud API fallback in **Settings -> AI**.

2. **Cloud Processing of Sent Context:**
   - Using your logged-in Gemini browser session means task prompts and the minimal page observation approved for a step are transmitted to Google servers under your Google account.
   - Mitigation: `Minimal Context Only` bounds context size (`maxContextChars`), skips `password`/`hidden` inputs, sanitizes secret prefixes, and `Ask & Preview Locally Before Sending` requires manual review before every Gemini request.

3. **Chrome Manifest V3 Service Worker Suspension:**
   - Chrome automatically suspends MV3 background service workers after short idle periods. Long uninterrupted waits cannot stay solely in memory.
   - Mitigation: `AutonomousExecutionEngine` persists state, task graphs, retry counters, action history, and `ExecutionCheckpoint` entries to `chrome.storage.local` on every transition, uses `chrome.alarms` keepalive while active, and enters `paused_ambiguous` on restart to verify DOM/URL state before repeating consequential actions.

4. **Platform-Specific Site Protections & Restricted Domains:**
   - Browser internal pages (`chrome://`, `edge://`, Web Store) and Google sign-in pages (`accounts.google.com`) cannot be inspected or automated. When no controllable `http(s)` tab is active yet, starting a task safely uses `open_tab` to launch a new tab rather than hijacking the Gemini tab or scripting internal pages.
   - Graded/proctored assessments and pages with `onpaste="return false"` or `readOnly` editors are intentionally blocked from automated insertion and submission.
   - Cross-domain automation outside `guvi.in`, `gemini.google.com`, `127.0.0.1`, and `localhost` requires granting optional host permissions via **Grant Access & Retry** in Dashboard or **Settings -> Browser**.
   - Closed Shadow DOM roots (`mode: "closed"`) and cross-origin `<iframe>` contexts cannot be accessed by extension content scripts.

5. **Automated Test Harness & Environment Boundaries:**
   - Automated E2E tests never store or automate real Google credentials. Authenticated Gemini multi-step workflows are verified end-to-end in Chromium using Playwright `context.route('https://gemini.google.com/app*', ...)` driving the real built `dist/content/gemini-content.js`, while real live `https://gemini.google.com/app` is verified in E2E for honest signed-out authentication detection.
   - Google Chrome binary (`chrome.exe`) is not present on the build host (Playwright Chromium, Microsoft Edge, and Brave Browser are verified locally); manual Chrome acceptance testing requires your signed-in Google account ([MANUAL_TESTING_GUIDE.md](MANUAL_TESTING_GUIDE.md)).

