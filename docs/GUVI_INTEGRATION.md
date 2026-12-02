# Browser-Automation — GUVI CodeKata Integration

## 1. Live DOM Inspection Findings

GUVI CodeKata (`https://www.guvi.in/code-kata/<slug>/`) and GUVI IDE (`https://www.guvi.in/ide/`) run on **Qwik + Tailwind CSS + Ace Editor + SlimSelect**.

| Feature | Primary Selector(s) | Fallback Selector(s) | Notes |
| :--- | :--- | :--- | :--- |
| **Problem Root** | `#code-kata-problem-meta-container` | `.code-kata-question-desc`, `.question-container` | Present across CodeKata problem pages. |
| **Problem Title** | `.question-container > div:first-child p.font-bold` | `.question-container p.font-bold`, URL slug | Extracts number and title (e.g. `1. Odd or Even Sum`). |
| **Problem Body** | `.questionsMarked` | `.codekataQuestion` | Extracts statement, input/output formats, constraints, and sample inputs/outputs. |
| **Language** | `#editorModeSelectDesktop`, `#editorModeSelectMobile`, `#ide-language-select` | `.ss-main .ss-single` | Supports `C`, `C++`, `Java`, `Python`, `JavaScript`. |
| **Code Editor** | `#editor.ace_editor`, `#ide-ace-editor.ace_editor` | `.ace_editor`, `.monaco-editor`, `.cm-editor`, `textarea` | Supports `MAIN` world Ace API + DOM fallbacks. |
| **Execution Output** | `#ide-output-section .ide-output-display` | `#code-kata-editor-console-container [class*="result"]`, `[class*="output"]`, `pre` | Reads visible compiler errors, runtime errors, and test pass/fail output. |

## 2. Practice vs. Restricted Assessment Safeguards (`src/adapters/guvi/guvi-workflow.ts`)

`detectGuviWorkflowSafety()` distinguishes open practice sessions from graded or restricted assessments:
- Flags URL patterns (`/assessment`, `/contest`, `/exam`, `/quiz`, `/test/`, `/hackathon`, `/proctor`), proctoring DOM containers, clipboard/paste restrictions (`onpaste="return false"`, `data-disable-paste`), and assessment banners.
- **No Anti-Cheat Bypass:** Respects `readOnly`, `disabled`, and `onpaste` restrictions strictly.
- **No Automatic Assessment Submission:** `validateActionPolicy()` and `executeDomAction()` block clicking final assessment submission controls (`Submit`, `Finish Test`, `Submit Assessment`) and require user approval (`requireApprovalForCodeInsertion`) before inserting generated code into practice editors.
