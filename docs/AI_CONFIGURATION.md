# Browser-Automation — AI Configuration Guide

## 1. Gemini Web Session (Primary Default Mode)

By default (`ai.mode: "gemini_web"`), **Browser-Automation** delegates planning, step selection, error recovery analysis, and coding tasks to your **existing free Gemini browser login** at `https://gemini.google.com`.

### Requirements & Guarantees
- **No Paid API Subscription or API Key Required:** Uses the normal Gemini website UI in an open Chrome tab.
- **No Credential or Cookie Extraction:** The extension never reads cookies, saved passwords, or Google session tokens.
- **Honest Status Detection:** Click **Verify** on the Dashboard (or the header status pill) to check live status:
  - `Connected` (`Gemini Web Session Ready`) — Composer and send controls verified, no sign-in barrier active.
  - `Sign In Needed` (`unauthenticated`) — Gemini shows `Sign in` or redirected to Google Sign-In.
  - `Disconnected` (`tab_not_found`) — No `gemini.google.com` tab is currently open.
  - `Unavailable` (`ui_changed` / `blocked_captcha` / `rate_limited`) — Gemini selectors changed, CAPTCHA verification appeared, or a usage limit banner is visible.

### Configuration (`Settings -> AI -> Gemini Web`)
- **Preferred Gemini Tab:** Auto-detect any open `gemini.google.com` tab or pin a specific tab ID.
- **Auto-open Gemini Tab:** Automatically opens `https://gemini.google.com/app` when starting an autonomous task if no Gemini tab exists.
- **Start Fresh Gemini Chat Per Task:** Clicks **New chat** before sending the planning prompt for a new task.
- **Response Timeout:** Maximum wait duration for Gemini generation before triggering timeout recovery.

### Privacy Controls (`Settings -> Privacy`)
- **Page Context Sharing Policy:**
  - `Minimal Context Only` (default): Sends only bounded page summary, headings, interactive element descriptors, and current task info (`maxContextChars`).
  - `Ask & Preview Locally Before Sending`: Pauses before every Gemini request so you can inspect the exact prompt text and approve or cancel.
  - `Standard Task Summary`: Sends standard task context up to `maxContextChars`.
- **Cloud Transmission Notice:** Content approved or sent to Gemini Web is transmitted to Google under your logged-in Google account.

---

## 2. Optional Local AI via LM Studio

Switch to **Local AI** in **Settings -> AI** to use an offline OpenAI-compatible local server (default `http://127.0.0.1:1234/v1`):
1. Start **LM Studio** local server on port `1234` with a loaded model.
2. Click **Discover Models**, choose a model, and click **Save & Test AI Connection**.

---

## 3. Optional Cloud OpenAI-Compatible APIs

Switch to **Cloud API** in **Settings -> AI** for OpenAI, OpenRouter, Groq, Together AI, or custom `/v1` endpoints. API keys are stored only in `chrome.storage.local` and redacted (`"[REDACTED]"`) on settings export.
