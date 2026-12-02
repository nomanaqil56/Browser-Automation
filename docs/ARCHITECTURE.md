# CodePilot AI — Architecture

## Overview

CodePilot AI is a Chrome Extension (Manifest V3) organized into modular layers separating browser lifecycle, page/DOM adapters, editor integrations, OpenAI-compatible AI transport, coding intelligence, persistent storage, and the React Side Panel UI.

```
┌───────────────────────────────────────────────────────────────────────────┐
│                         Side Panel UI (React + Monaco)                    │
│  src/sidepanel/ (App, Dashboard, Chat, Code Workspace, History, Settings) │
└───────────────────────────────┬───────────────────────────┬───────────────┘
                                │ chrome.runtime            │ Port
                                │ sendMessage               │ (streaming)
┌───────────────────────────────▼───────────────────────────▼───────────────┐
│                      Background Service Worker (MV3)                      │
│  src/background/service-worker.ts · message-router.ts · permissions.ts    │
└──────────┬──────────────────────────────────┬─────────────────────────────┘
           │ chrome.tabs.sendMessage          │ fetch() (OpenAI-compatible)
           │ chrome.scripting.executeScript   │
┌──────────▼──────────────────────┐  ┌────────▼─────────────────────────────┐
│   Content Script (ISOLATED)     │  │   AI Engine & Coding Intelligence    │
│   src/content/ · src/adapters/  │  │   src/ai/ · src/coding/              │
│   src/editor/                   │  │   Local (LM Studio) + Cloud APIs     │
└─────────────────────────────────┘  └──────────────────────────────────────┘
```

## Module Responsibilities

### 1. Shared Foundation (`src/shared/`)
- `types.ts`: Strongly typed interfaces for problems, AI settings, providers, editor detection, execution output, sessions, and runtime messages.
- `constants.ts`: Default local endpoint (`http://127.0.0.1:1234/v1`), cloud presets (`OpenAI`, `OpenRouter`, `Groq`, `Together AI`, `Custom`), supported languages (`C`, `C++`, `Java`, `Python`, `JavaScript`), and storage keys.
- `errors.ts`: Categorized `CodePilotError` (`AI`, `BROWSER`, `EDITOR`, `PROBLEM`, `STORAGE`, `VALIDATION`), serialization, and user-facing error formatting.
- `validators.ts`: Runtime message validation (`isValidExtensionMessage`), language normalization (`normalizeLanguage`), problem completeness checks (`validateExtractedProblem`), insertion confirmation validation (`validateInsertCodePayload`), and structured AI output validators.

### 2. Background Service Worker (`src/background/`)
- `service-worker.ts`: Configures `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`, toolbar click fallback, tab removal cleanup, and navigation update broadcasts.
- `message-router.ts`: `BackgroundMessageRouter` handles message validation, automatic content script injection fallback via `chrome.scripting.executeScript`, `MAIN`-world editor reading/insertion for Ace/Monaco/CodeMirror when explicitly confirmed by the user, AI connection probing, and Port-based SSE streaming (`codepilot-ai-stream`).
- `permissions.ts`: Wraps `chrome.permissions` for optional host access management and restricts inspection of internal browser URLs (`chrome://`, Web Store, etc.).

### 3. Content Scripts, Website Adapters & Editor Integrations (`src/content/`, `src/adapters/`, `src/editor/`)
- `adapter-interface.ts` & `adapter-registry.ts`: Extensible `WebsiteAdapter` interface and `AdapterRegistry` allowing new programming platforms to be added cleanly without altering UI or AI code.
- `adapters/guvi/`: Live-inspected GUVI CodeKata & IDE adapter (`guvi-adapter.ts`, `problem-parser.ts`, `editor-adapter.ts`).
- `adapters/generic/`: Fallback heuristic adapter (`generic-adapter.ts`) for general coding sites.
- `editor/`: Supports **Monaco** (`monaco-adapter.ts`), **CodeMirror 5/6** (`codemirror-adapter.ts`), **Ace** (`ace-adapter.ts`, used on GUVI), and **Textarea** (`textarea-adapter.ts`) while strictly honoring `readOnly`, `disabled`, and `onpaste` restrictions.
- `content/dom-observer.ts`: Debounced `MutationObserver` + SPA navigation listeners (`popstate`, `hashchange`) with zero continuous polling.

### 4. AI Engine & Programming Intelligence (`src/ai/`, `src/coding/`)
- `provider-interface.ts`: Shared OpenAI-compatible HTTP client (`/models`, `/chat/completions`, SSE streaming chunk parser, timeout + `AbortSignal` cancellation, status error mapping).
- `local-provider.ts` & `cloud-provider.ts`: Separate local LM Studio and cloud provider implementations sharing the base transport.
- `model-manager.ts`: Model discovery and real connection status probing (never reports `connected` without an actual passing HTTP probe).
- `response-parser.ts`: Strips `<think>...</think>` blocks from reasoning models, extracts JSON safely, and performs controlled fenced code-block recovery if JSON formatting is broken.
- `coding/`: `solution-generator.ts`, `code-explainer.ts`, `code-debugger.ts`, `complexity-analyzer.ts`, and `language-config.ts`.

### 5. Storage & Session Persistence (`src/storage/`)
- `settings.ts`: Sanitized `chrome.storage.local` settings persistence with `[REDACTED]` API-key redaction on export.
- `session-manager.ts`: Persistent multi-turn `ConversationSession` storage, problem-to-session restoration, and `chrome.storage.session` page context caching to survive service worker suspension.
- `history.ts`: URL/title-deduplicated recent problems list and JSON/Markdown conversation export.

### 6. Side Panel UI (`src/sidepanel/`)
- Bundled locally with Vite + React + Tailwind CSS + Monaco Editor (with local workers in `dist/assets/workers/` to satisfy Manifest V3 `script-src 'self'` CSP).
