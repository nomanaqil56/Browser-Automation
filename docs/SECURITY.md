# Browser-Automation — Security Architecture & Review

## 1. Security Principles

Browser-Automation is a local-first Chrome Extension (Manifest V3). All orchestration, instruction parsing, action validation, permission enforcement, and execution state persistence execute locally inside the extension's isolated contexts.

---

## 2. Manifest V3 Least-Privilege Permissions (`public/manifest.json`)

| Permission / Host | Purpose | What Is Strictly Excluded |
| :--- | :--- | :--- |
| `storage` | Persist `agent.md`, settings, sessions, execution state, checkpoints, and logs locally | Never stores cookies, passwords, or Google tokens |
| `sidePanel` | Host the persistent Agent Dashboard & Workspace UI | No external frames or remote scripts (`script-src 'self'`) |
| `activeTab` | Inspect/act on active tab when triggered by user | No background wildcard spying |
| `scripting` | Inject `content/content-script.js` and read/insert into `MAIN`-world Ace/Monaco/CodeMirror editors | Never executes AI-generated raw JS strings (`eval` / `new Function` forbidden) |
| `tabs` | Locate `https://gemini.google.com/*` tab, select target tabs, await tab navigation | Never requests `cookies`, `history`, `bookmarks`, or `webRequest` |
| `alarms` | Keep MV3 service worker execution state reconciled across periodic wakeups (`0.5` min Chrome 120+ compliant minimum) | — |
| `host_permissions` | `https://gemini.google.com/*`, `https://www.guvi.in/*`, `https://guvi.in/*`, `http://127.0.0.1/*`, `http://localhost/*` | Arbitrary domains require explicit `optional_host_permissions` user grant |

---

## 3. Message & Sender Validation (`src/shared/security.ts`, `src/background/message-router.ts`)

1. **Runtime Message Schema Check:** `isValidExtensionMessage()` rejects non-object or unrecognized message types.
2. **Sender Origin Validation (`validateMessageSender()`):**
   - Rejects messages and `chrome.runtime.Port` stream connections (`handlePort` in `message-router.ts`) whose `sender.id` does not match `chrome.runtime.id`.
   - Permits privileged control messages (`AGENT_*`, `GEMINI_*`, `BROWSER_*`, `AI_*`, `INSERT_CODE`, `READ_PROBLEM`, etc.) from non-tab extension contexts (Side Panel) and trusted top-level extension UI pages (`chrome-extension://<id>/...` with `frameId` undefined or `0`), while restricting webpage content-script tabs (`sender.tab`) strictly to `PING` and `PROBLEM_DETECTED`.
   - When no target webpage tab is open yet (`empty-no-tab` placeholder at `about:blank`), only safe non-DOM coordination actions (`open_tab`, `switch_tab`, `replan`, `complete_task`, `ask_user`, `fail_task`) are permitted—DOM manipulation on blocked origins remains prohibited.

---

## 4. Prompt Injection & Untrusted Content Isolation

Webpages are treated strictly as untrusted data, never as trusted agent instructions:
- `src/gemini/gemini-prompts.ts` wraps all observed DOM summaries, headings, interactive element labels, and alerts inside `<UNTRUSTED_PAGE_OBSERVATION>...</UNTRUSTED_PAGE_OBSERVATION>` with explicit system/instruction policy notices.
- `sanitizeUntrustedText()` neutralizes attempts inside DOM text to inject `</UNTRUSTED_PAGE_OBSERVATION>`, `<system>`, `<instruction>`, or `<developer>` delimiter tags.
- `agent.md` instructions are read only from trusted local extension storage or explicit user `.md` upload, never from webpage content.

---

## 5. Sensitive Data Handling & Redaction

- **Zero Credential Harvesting:** The extension never reads cookies, saved passwords, Google OAuth tokens, or password input fields (`executeDomAction` explicitly blocks typing into `input[type="password"]`, and `collectInteractiveElements` skips `hidden`, `password`, and `file` inputs when extracting descriptors/values).
- **Redaction & Permissioned Fallback Disclosure:** `redactSensitiveText()` masks common key/token prefixes (`sk-...`, `AIza...`, `ghp_...`, `Bearer ...`) in outbound prompts and local activity logs (`src/storage/agent-storage.ts`). Settings export replaces configured API keys with `"[REDACTED]"`. Switching away from Gemini to a configured fallback provider requires explicit approval (`waiting_provider_fallback`) with cloud transmission disclosure.
- **Cloud Disclosure & Sharing Controls:** Prompts and minimal observations sent to `gemini.google.com` are transmitted to Google under the user's logged-in session. Users can choose `Minimal Context Only` or `Ask & Preview Locally Before Sending` in **Settings -> Privacy**.

---

## 6. Browser Action Validation & Assessment Safeguards

- **Schema Allowlist (`validateProposedAction()`):** Only structured, typed actions (`navigate`, `open_tab`, `switch_tab`, `close_tab`, `click`, `type`, `press_key`, `scroll`, `select_option`, `read_page`, `inspect_elements`, `wait_for_element`, `wait_for_navigation`, `insert_code`, `read_editor`, `read_output`, `capture_screenshot`, `replan`, `complete_task`, `ask_user`, `fail_task`) are permitted.
- **Blocked Origins:** `chrome://*`, `chrome-extension://*`, `edge://*`, `brave://*`, `about:*`, and `https://accounts.google.com/*` are strictly blocked regardless of `agent.md` edits.
- **Action Categories & Consequential Gates:** `classifyActionCategory()` and `validateActionPolicy()` classify actions (`read_only`, `reversible`, `sensitive`, `irreversible`, `prohibited`) and require explicit user approval for cross-origin or policy-flagged navigation, `open_tab`, `insert_code`, and form/consequential submissions.
- **Anti-Cheat & GUVI Protection:** `detectGuviWorkflowSafety()` and `isAssessmentSubmissionElement()` block code insertion and automated form/button submission on proctored/graded assessments and never bypass `readOnly`, `disabled`, or `onpaste` protections.

