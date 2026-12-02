# Browser-Automation — Known Limitations

1. **Gemini Web UI Coupling:**
   - Primary autonomous reasoning interacts with `https://gemini.google.com` DOM controls (composer `<rich-textarea>` `.ql-editor`, Send/Stop controls, and login indicators). Significant upstream Gemini web UI changes or active CAPTCHA challenges will pause automation and surface `ui_changed` / `blocked_captcha` or `Gemini Sign-In Required` rather than attempting anti-bot bypasses.
   - Requires the user to remain signed into a Google account in an open Gemini tab unless Optional Local AI (LM Studio) or Cloud AI fallback is configured in **Settings**.

2. **Honest Authentication & Anti-Bot Compliance:**
   - The extension never extracts browser cookies or tokens, never bypasses login walls, CAPTCHAs, rate limits, or clipboard/paste restrictions, and never auto-submits graded GUVI assessments.

3. **Manifest V3 Service Worker Suspension:**
   - Chrome may suspend the MV3 background service worker after ~30 seconds of inactivity. Autonomous runs persist task plans, state, and `ExecutionCheckpoint` entries to local extension storage; after a restart during an in-flight action, `hydrateOrReconcile()` safely transitions the run into a paused state (`paused_ambiguous` when observed DOM/URL diffs indicate prior side effects) so the user can review and click **Resume**.

4. **Local LM Studio Fallback & CORS:**
   - LM Studio defaults to `"cors": false` on `127.0.0.1:1234`. Requests routed through extension background/UI host permissions (`http://127.0.0.1/*`, `http://localhost/*`) operate reliably, provided LM Studio's local server is running when Local AI mode is selected.

5. **E2E Automated Testing Scope:**
   - Automated Playwright E2E tests verify live unauthenticated `https://gemini.google.com/app` detection, live `https://www.guvi.in/code-kata/` extraction/Ace editor insertion, and full autonomous planning/execution/Pause-Resume against real bundled extension scripts (`dist/content/gemini-content.js`) fed via a local deterministic Gemini DOM harness (avoiding credentialed live Google login automation in headless CI).
