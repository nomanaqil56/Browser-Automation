# Browser-Automation — Privacy Policy & Data Handling

**Effective Date:** 2026-12-02  
**Extension Version:** 2.0.0

## 1. Core Privacy Architecture
Browser-Automation is engineered as a local-first Chrome Manifest V3 extension:
- All `agent.md` parsing, dependency planning, guardrail validation, checkpointing, and storage occur locally inside the browser.
- The extension operates with **zero telemetry, zero analytics SDKs, and zero remote tracking**.

## 2. Data Stored Locally (`chrome.storage.local` & `chrome.storage.session`)
- User configuration (selected AI mode, local/cloud endpoints, safety limits, privacy policy selection).
- Custom `agent.md` instructions.
- Problem workspace sessions, chat history, autonomous task plans, durable `ExecutionCheckpoint` entries, and bounded local activity logs (`redactSensitiveText` masks common token patterns prior to logging).
- API keys entered manually for optional Cloud AI providers are stored solely in local extension storage and automatically redacted (`"[REDACTED]"`) when exporting settings.

## 3. Data Strictly Excluded
Browser-Automation **never**:
- Reads or exports browser cookies, session tokens, or saved passwords.
- Collects `input[type="password"]`, `input[type="hidden"]`, or `input[type="file"]` values in page observations.
- Collects browsing history across background/unrelated tabs.

## 4. Third-Party AI Transmission Disclosures
- **Gemini Web Session Mode (`gemini_web`):** When running autonomous reasoning via your open `https://gemini.google.com` tab, task objectives and compact sanitized page observations (`<UNTRUSTED_PAGE_OBSERVATION>`) are transmitted to Google under your active Google session subject to Google's terms and privacy policy.
- **Privacy Controls (`Settings -> Privacy`):**
  - `Minimal Context Only` (default): bounds context via `maxContextChars` and redacts detected keys/tokens (`sk-`, `AIza`, `ghp_`, `Bearer`).
  - `Ask & Preview Locally Before Sending`: pauses before every Gemini request to show the exact prompt text for manual approval (`waiting_context_preview`).
- **Local AI Mode (`local`):** Sends prompts only to your configured loopback server (e.g. LM Studio `http://127.0.0.1:1234/v1`).
- **Cloud AI Mode & Fallback Disclosure:** Switching from Gemini to a configured Cloud API provider during an error triggers an explicit confirmation prompt (`waiting_provider_fallback`) with a data-transmission notice before sending any webpage context externally.

## 5. User Control & Deletion
- Users can clear active execution state (**Clear Session**), delete stored runs/sessions (**History**), revoke optional site permissions (**Settings -> Browser -> Site Permissions**), or uninstall the extension at any time to purge all local extension storage.
