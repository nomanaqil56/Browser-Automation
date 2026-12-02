# Browser-Automation — Security Architecture & Guardrails

Browser-Automation runs locally inside Chrome Manifest V3 (`public/manifest.json`) and enforces strict boundaries between untrusted web content, extension UI pages, and browser automation execution.

## 1. Zero-Credential Gemini Web Integration
- Connects exclusively through the user's normal logged-in Gemini web tab (`https://gemini.google.com`) via `src/content/gemini-content.ts`.
- Never reads or extracts cookies, Google account credentials, OAuth tokens, or session storage secrets.
- Verifies live login and UI readiness honestly (`Gemini Web Session Ready`, `No Open Gemini Tab`, `Gemini Sign-In Required`) without spoofing availability.

## 2. Message Sender Validation (`src/shared/security.ts`, `src/background/message-router.ts`)
Every incoming message in `handleMessage` passes through `validateMessageSender(msg.type, sender)`:
- Rejects messages whose `sender.id` does not match `chrome.runtime.id` (`UNAUTHORIZED_SENDER`).
- Permits privileged operations only from non-tab extension contexts (such as the MV3 Side Panel) and trusted top-level extension UI pages (`chrome-extension://<id>/...` with top-level frame `frameId` undefined or `0`).
- Restricts webpage content script tabs (`sender.tab` outside trusted extension pages) strictly to read-only observation updates: `PING` and `PROBLEM_DETECTED`.

## 3. Prompt Injection Defense & Secret Redaction
- **Prompt boundary sanitization (`sanitizeUntrustedText`):** Untrusted DOM summaries and extracted page fields in `src/gemini/gemini-prompts.ts` are processed with `cleanUntrusted()` before embedding inside `<UNTRUSTED_PAGE_OBSERVATION>` blocks, neutralizing embedded boundary/role injection tags (`</?UNTRUSTED_PAGE_OBSERVATION>` -> `[REDACTED_BOUNDARY_TAG]`, `</?(system|instruction|developer)>` -> `[REDACTED_ROLE_TAG]`).
- **Sensitive token redaction (`redactSensitiveText`):** Masks API keys and bearer tokens (`sk-...`, `AIza...`, `ghp_...`, `Bearer ...`) before constructing Gemini prompts and before persisting local diagnostic entries via `appendLocalAgentLog` (`src/storage/agent-storage.ts`).

## 4. Origin, Policy & Assessment Boundaries
- **`agent.md` enforcement & conflict checks (`src/agent/agent-md-parser.ts`):** Maintains immutable baseline guardrails (`neverExtractCredentials: true`, `neverBypassAntiCheat: true`), merges default blocked origins (`chrome://*`, `chrome-extension://*`, `edge://*`, `brave://*`, `about:*`, `https://accounts.google.com/*`), and surfaces configuration conflicts (`conflicts[]`) in `AgentMdPage`.
- **DOM interaction guardrails (`src/content/browser-controller.ts`):** Blocks prohibited interactions on sensitive fields (such as password inputs), restricts `press_key` (`Enter`) and submission flows inside GUVI restricted/graded assessments, and never attempts to bypass CAPTCHAs, rate limits, or clipboard protections.
