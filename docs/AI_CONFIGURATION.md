# CodePilot AI — AI Configuration Guide

## 1. Local AI via LM Studio

CodePilot AI connects to any local OpenAI-compatible server, targeting **LM Studio** by default.

### Default Configuration
- **Base Endpoint:** `http://127.0.0.1:1234/v1`
- **API Key:** Optional (leave empty unless you enabled auth)
- **Temperature:** `0.2` (recommended for deterministic code generation)
- **Max Tokens:** `2048`
- **Timeout:** `60000` ms

### Setting Up LM Studio
1. Open **LM Studio** (`C:\Program Files\LM Studio\LM Studio.exe`).
2. Load or ensure your preferred coding model is available (for example `Qwen2.5-Coder-7B-Instruct` or `Qwen3.5-9B`).
3. Navigate to the **Developer / Local Server** tab and click **Start Server** on port `1234`.
   - Note: Even if **CORS** is `false` in LM Studio (`http-server-config.json`), CodePilot AI declares `http://127.0.0.1/*` and `http://localhost/*` in `host_permissions` and executes requests from the extension context so local inference works without CORS failures.
4. In CodePilot AI **Settings -> AI -> Local AI**:
   - Click **Discover Models** to fetch available models from `/v1/models`.
   - Choose your model from the dropdown (or enter its model identifier).
   - Click **Save & Test AI Connection**.
   - Verify the header badge updates to **Connected**.

### Reasoning Models (`<think>` Tags)
Models such as DeepSeek-R1 or Qwen thinking variants may emit `<think>...</think>` blocks before their response. CodePilot AI's `response-parser.ts` strips `<think>` blocks automatically before validating structured solution, explanation, and debug JSON payloads.

---

## 2. Cloud AI Providers

Switch to **Cloud AI Provider** in **Settings -> AI** to connect to OpenAI-compatible cloud APIs.

### Built-in Presets
- **OpenAI:** `https://api.openai.com/v1` (default model: `gpt-4o-mini`)
- **OpenRouter:** `https://openrouter.ai/api/v1` (default model: `qwen/qwen-2.5-coder-32b-instruct`)
- **Groq:** `https://api.groq.com/openai/v1` (default model: `llama-3.3-70b-versatile`)
- **Together AI:** `https://api.together.xyz/v1` (default model: `Qwen/Qwen2.5-Coder-32B-Instruct`)
- **Custom OpenAI-Compatible:** Any `/v1` OpenAI-compatible base URL.

### API Key Security
- API keys are stored solely in `chrome.storage.local` on the user's browser profile.
- API keys are never embedded in source files, `manifest.json`, or content scripts.
- Exporting settings via **Settings -> Storage -> Export Settings** automatically replaces keys with `"[REDACTED]"`.

---

## 3. Connection States

CodePilot AI never displays a simulated `Connected` status. Possible states:
- **Connected:** `/v1/models` succeeded and the configured model is available (or models exist to select).
- **Connecting:** Connection test in progress.
- **Disconnected:** Server unreachable / connection refused.
- **Auth Failed:** HTTP `401`/`403` or missing required Cloud API key.
- **No Model (`model_unavailable`):** Server reachable, but no models are loaded or the configured model ID was not found.
- **Failed (`request_failed`):** Unexpected HTTP or endpoint error.
