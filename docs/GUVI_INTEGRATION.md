# CodePilot AI — GUVI CodeKata Integration

## 1. Live DOM Inspection Findings

GUVI CodeKata (`https://www.guvi.in/code-kata/<slug>/`) and GUVI IDE (`https://www.guvi.in/ide/`) were inspected directly in Chromium using Playwright (`2026-12-01`).

### Key Platform Observations
- **Frontend Framework:** Qwik + Tailwind CSS.
- **Code Editor:** **Ace Editor** (`#editor.ace_editor` on CodeKata problem pages; `#ide-ace-editor.ace_editor` on `/ide/`).
- **Language Selector:** Hidden `<select>` synchronized with **SlimSelect**:
  - Desktop CodeKata: `select#editorModeSelectDesktop`
  - Mobile CodeKata: `select#editorModeSelectMobile`
  - Standalone IDE: `select#ide-language-select`
  - Visual label fallback: `.ss-main .ss-single`

## 2. Observed Selectors & Reliability

| Feature | Primary Selector(s) | Fallback Selector(s) | Reliability Notes |
| :--- | :--- | :--- | :--- |
| **Problem Root** | `#code-kata-problem-meta-container` | `.code-kata-question-desc`, `.question-container` | High — present across CodeKata practice pages. |
| **Problem Title** | `.question-container > div:first-child p.font-bold` | `.question-container p.font-bold`, URL slug | High — includes problem number and title (e.g., `1. Odd or Even Sum`). |
| **Difficulty** | `.question-status span.easy \| .medium \| .hard` | `.question-status span` | High when badge is rendered. |
| **Problem Body** | `.questionsMarked` | `.codekataQuestion` | High — uses `<strong>Problem Statement:</strong>`, `<strong>Input Description:</strong>`, `<strong>Output Description:</strong>`, `<strong>Constraints:</strong>`, `<strong>Sample Input:</strong>`, `<strong>Sample Output:</strong>` separated by `<br>` and `<p>`. |
| **Language** | `#editorModeSelectDesktop`, `#editorModeSelectMobile`, `#ide-language-select` | `.ss-main .ss-single` | High — `<select>.value` retains normalized option (e.g., `PYTHON 3`, `JAVA 8`, `C++`, `C`, `JAVASCRIPT`). |
| **Code Editor** | `#editor.ace_editor`, `#ide-ace-editor.ace_editor` | `.ace_editor`, `.monaco-editor`, `.cm-editor`, `textarea` | High — reading/insertion uses Ace API (`window.ace.edit(el)`) in `MAIN` world on explicit user action, with `.ace_line` DOM fallback. |
| **Console / Output** | `#ide-output-section .ide-output-display` | `#code-kata-editor-console-container [class*="result"]`, `[class*="output"]`, `pre` | Medium — CodeKata Test Result markup renders dynamically after user login + Run/Submit. |

## 3. Compliance & Safety Guarantees

1. **No Auto-Submission:** CodePilot AI never clicks `Run Code` or `Submit` automatically.
2. **Explicit User Control:** Code insertion into the page editor only occurs when the user clicks **Insert into Editor** (`userConfirmed: true`).
3. **Protection Respect:** `checkElementRestrictions()` checks `readOnly`, `disabled`, `aria-readonly`, `aria-disabled`, and `onpaste` / `data-disable-paste` attributes. If a page restricts paste or marks the editor read-only, insertion is blocked and the user is shown a clear explanation while retaining full code access in the Side Panel Monaco Workspace.
4. **Public Practice Testing:** Automated tests use publicly accessible CodeKata practice problems (`odd-or-even-sum`, `palindrome-check`) without bypassing authentication or graded assessments.
