# Browser-Automation — Manual Testing Guide (Google Chrome)

This step-by-step guide walks you through installing **Browser-Automation** (`3.0.0`) into **Google Chrome**, connecting your own signed-in **Gemini** web session, and running 10 safe acceptance tests.

---

## 1. Installation in Google Chrome

1. Ensure the production bundle exists at `d:\Coding\Projects\Personal Projects\Browser-Automation\dist` (if rebuilding, run `npm run build && npm run verify:dist`).
2. Open **Google Chrome**.
3. Go to `chrome://extensions` in the address bar.
4. Turn on **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked**.
6. Select the `dist` folder inside this repository (`d:\Coding\Projects\Personal Projects\Browser-Automation\dist`).
7. Confirm **Browser-Automation** (`v3.0.0`) appears with zero Errors badges.
8. Pin **Browser-Automation** from the Chrome Extensions toolbar puzzle icon, then click its toolbar icon to open the **Side Panel**.
9. *(Optional for Visual OS Mouse/Keyboard Mode)* Register the Windows Native Desktop Companion for your unpacked Extension ID (visible in `chrome://extensions` or **Settings -> Limits**):
   ```powershell
   powershell -ExecutionPolicy Bypass -File native\installer\install-native-host.ps1 -ExtensionId "<YOUR_EXTENSION_ID>"
   ```
   Then click **Companion Offline / Refresh** or **Settings -> Limits -> Test Companion** to confirm `connected`. Note that Windows Screen Capture requires an interactive unlocked desktop session.

---

## 2. Understanding Permissions & Privacy

- Default host access covers `https://gemini.google.com/*`, `https://www.guvi.in/*`, `https://guvi.in/*`, `http://127.0.0.1/*`, and `http://localhost/*`.
- When automating general websites (such as Wikipedia or documentation sites), Chrome keeps those origins restricted until you explicitly grant access using the Dashboard's **Grant Access & Retry** prompt or **Settings -> Browser -> Grant Current Tab Permission**.
- Open **Settings -> Privacy** to pick either **Minimal Context Only** (default) or **Ask & Preview Locally Before Sending** (reviews every prompt before sending to Gemini).

---

## 3. Connecting Gemini & Selecting a Target Tab

1. Open a browser tab to `https://gemini.google.com/app` and sign into your Google account (Browser-Automation automatically refreshes readiness when your Gemini tab loads).
2. In the Browser-Automation Side Panel (**Agent** tab), check the quiet status bar (or click **Verify**):
   - **Gemini Web Session Ready**: Composer and signed-in UI detected; ready for automation.
   - **Gemini Sign-In Required**: Click **Gemini**, sign into Google in that tab, and wait or click **Verify**.
   - **No Open Gemini Tab**: Click **Gemini** to open `gemini.google.com/app` (or click **Use Local** if LM Studio is running).
3. Your active webpage tab is automatically tracked under the top Target Browser Tab selector (use **Refresh Tabs** if needed, or click **Options** inside the composer to supply an optional start URL).

---

## 4. Controls & Monitoring Walkthrough

- **Start:** Enter your natural-language goal in the sticky bottom composer (**Auto** mode) and press **Enter** or click **Start**. Your browser window and Chrome Side Panel stay visible side by side while the subtle glowing border frames the active browser viewport—and clears automatically once completed or idle.
- **Monitor Progress:** Watch the compact glowing monochrome live activity stream (e.g., `"Analyzing the current browser..."`, `"Opening YouTube in a new tab..."`, `"Verifying playback..."`) synchronized directly with the browser viewport border. Click **Execution details** when you want to expand the collapsible step list, **Feed** / **Timeline** switcher, or task inspector, while the final answer adjusts to fit your task directly without template boilerplate.
- **Granting Site Access:** If the agent pauses with `"Site permission is required..."`, click **Grant Access & Retry** inside the Recovery banner and allow access in Chrome's popup.
- **Approvals & Previews:** Review cross-origin navigation, code insertion, or form actions in **User Approval Required**, then click **Approve Action** or **Decline & Pause**.
- **Pause / Resume / Retry / Emergency Stop:** Click **Pause** to pause cleanly, **Resume** to continue safely, **Retry Current Step** to reset retries on a blocked task, or **Stop** (Emergency Stop) to halt everything immediately.
- **Alternative AI Providers & Fallback:** In **Settings -> AI**, switch to **Local AI** (LM Studio at `http://127.0.0.1:1234/v1`) or **Cloud API** if desired. When a fallback model is configured while using **Gemini Web**, if Gemini is unavailable or times out, Dashboard shows **Fallback AI Available** asking for confirmation before switching.

---

## 5. Initial 10 Safe Acceptance Tests

> [!IMPORTANT]
> Only run initial acceptance tests against harmless public pages or local demo forms. Do not test with live purchases, banking, account deletions, sending messages, or graded/proctored assessments.

### TEST 1 — Basic Navigation & Research
- **Objective:** `"Open Wikipedia, search for artificial intelligence, read the introduction, and summarize it."`
- **What to expect:**
  1. Browser window and Side Panel remain visible side by side while compact glowing activity text reports opening Wikipedia and typing the query.
  2. Approve opening `https://en.wikipedia.org` only if origin approval is required (sites named explicitly in your prompt open directly when permitted; click **Grant Access & Retry** if Chrome host permission is needed).
  3. Agent types `artificial intelligence` cleanly, reads the introduction, verifies completion, and replies with a concise, task-specific summary citing what was found.

### TEST 2 — Multi-Step Research
- **Objective:** `"Research three different explanations of browser automation, collect the key points, compare them, and prepare a short report."`
- **What to expect:** Decomposes research into sequential sub-tasks, navigates/reads sources safely with origin approvals as configured, verifies all sub-tasks finish, and presents a structured prose comparison tailored to the research goal.

### TEST 3 — Multi-Tab Workflow
- **Objective:** `"Open three documentation pages about Chrome extensions, inspect their content, compare their main points, and prepare a summary."`
- **What to expect:** Uses `open_tab` and `switch_tab`, tracks inspected pages in the **Active Target Tab** dropdown cleanly without overwriting your `gemini.google.com` tab, and summarizes differences in the final report.

### TEST 4 — Dynamic Content
- **Objective:** `"Open a public website containing expandable sections or dynamic content, inspect the available information, and summarize it."`
- **What to expect:** Expands sections with `click`, waits for DOM updates cleanly without fixed sleeps, inspects newly revealed text, and verifies completion.

### TEST 5 — Error Recovery
- **Objective:** `"Navigate to a page, attempt to locate a clearly specified element that is initially absent, wait appropriately, and recover if it does not appear."`
- **What to expect:** Status briefly shifts to `Recovering` with recovery details logged when the missing element triggers `ELEMENT_NOT_FOUND`, then uses `wait_for_element` / reinspects DOM and finishes or pauses cleanly with a clear explanation.

### TEST 6 — Approval Enforcement
- **Setup:** Open a local HTML test form or safe demo page (`http://localhost/...`) with `allow_form_submission: false` (default in `agent.md`).
- **Objective:** Fill fields cleanly and attempt form submission.
- **What to expect:** Fills non-password inputs automatically, then pauses at **User Approval Required** displaying category (`irreversible` / `sensitive`) and target URL before clicking submit. Clicking **Decline & Pause** stops cleanly without submitting.

### TEST 7 — Pause and Resume
- **Setup:** Start a multi-step research objective cleanly.
- **Steps:** While `Running`, click **Pause**. Inspect Dashboard & Timeline state, then click **Resume**.
- **What to expect:** Active Gemini generation cancels cleanly, status switches to `Paused`, and clicking **Resume** continues remaining pending tasks cleanly without losing progress.

### TEST 8 — Emergency Stop
- **Steps:** Start a harmless task and immediately click **Stop**.
- **What to expect:** Immediately interrupts active loops, aborts AI requests, sets badge to `Stopped`, disables further steps, and archives the run in **History**.

### TEST 9 — Provider Fallback (with LM Studio)
- **Setup:** Start LM Studio (`http://127.0.0.1:1234/v1` with a loaded model configured in **Settings -> AI -> Local AI**), then select **Gemini Web** mode and sign out of or close your Gemini tab.
- **Steps:** Start a task.
- **What to expect:** Agent does **not** silently switch providers; Dashboard pauses with **Gemini Unavailable — Fallback AI (LOCAL) Available**. Clicking **Approve Fallback & Continue** switches session reasoning to LM Studio cleanly.

### TEST 10 — Session Recovery Across Extension Reload
- **Steps:** Start a harmless multi-step task, wait until at least one checkpoint executes, open `chrome://extensions`, and click the Reload icon on Browser-Automation while the run is active, then reopen the Side Panel.
- **What to expect:** Restored state displays **Needs Input** (`paused_ambiguous`), explains what step was interrupted in **Status Note / Recovery**, and injects an idempotency verification check on **Resume** so consequential actions are not blindly duplicated.

---

## 6. Troubleshooting & Known Limitations

- **Gemini CAPTCHA / Rate Limit / Sign-In Prompt:** Solve CAPTCHAs or sign in directly in the `gemini.google.com` tab, then click **Verify** and **Resume** (extension never bypasses login/CAPTCHA gates).
- **Gemini Interface Changed (`ui_changed`):** Reload the Gemini tab (`gemini.google.com/app`) and click **Verify**, or switch temporarily to Local LM Studio in **Settings -> AI**.
- **Blocked Internal Pages:** Chrome blocks extensions from controlling `chrome://*`, `edge://*`, `about:*`, Chrome Web Store, and `accounts.google.com`. Switch to a normal `http://` or `https://` tab or use `Start` to let the agent open one with `open_tab`.
- **Cross-Origin Iframes / Closed Shadow DOM:** Content scripts cannot pierce cross-origin iframes or `mode: "closed"` shadow roots (open Shadow DOM and same-origin iframes are supported).
