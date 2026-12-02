# Browser-Automation — Release Engineering & Chrome Web Store Readiness

## 1. Chrome Web Store Single Purpose & Permissions

- **Single Purpose Description:** Transforms natural-language instructions into dependency-aware, safety-guarded multi-step browser automation and coding companion workflows inside Chromium browsers.

| Declared Permission / Scope | Technical Justification |
| :--- | :--- |
| `storage` | Store settings, `agent.md`, workspace sessions, task plans, checkpoints, and logs locally. |
| `sidePanel` | Render the persistent Browser-Automation control panel UI alongside browser tabs. |
| `activeTab` | Inspect and interact with the user-selected tab cleanly when automation or coding tools run. |
| `scripting` | Inject `content/content-script.js` / `content/gemini-content.js` and bridge MAIN-world Ace/Monaco/CodeMirror APIs without `eval`. |
| `tabs` | Locate `https://gemini.google.com/*` tabs, switch/open/close agent tabs during multi-tab tasks, and await navigation readiness. |
| `alarms` | Periodic >= 30s (`0.5` min, Chrome 120+) reconciliation check during active workflows. |
| `host_permissions` | Scoped strictly to `gemini.google.com`, `guvi.in`, `127.0.0.1`, and `localhost`. |
| `optional_host_permissions` | On-demand user-granted domain access for general websites outside default hosts. |

## 2. Reproducible Release Build & Quality Gates

Every release candidate on `main` must pass all automated gates with zero errors:

```bash
npm ci
npm run ci               # typecheck + lint + full Vitest unit/integration suite + build + verify:dist
npm run verify:security  # security & guardrail test focus
npm run test:e2e         # Playwright Chromium unpacked MV3 E2E suite
npm run verify:browsers  # Optional host browser compatibility check (Edge / Brave)
```

Verify bundle integrity in `dist/`:
- `manifest.json` (`manifest_version: 3`, `minimum_chrome_version: "120"`, strict `script-src 'self'` CSP).
- Zero source maps (`*.map`), zero test files, zero `.env*` files.

## 3. Versioning, Tagging & Rollback

1. Update version in [package.json](../package.json), [public/manifest.json](../public/manifest.json), and [src/shared/constants.ts](../src/shared/constants.ts).
2. Run all verification commands and update [docs/CHANGELOG.md](CHANGELOG.md).
3. Commit directly on `main`, tag the verified commit (e.g., `git tag -a v2.0.0 -m "Release v2.0.0"`), and push commit + tag to `origin`.
4. **Rollback Procedure:** Revert offending commits cleanly with `git revert <sha>` on `main` (never rewrite history / never force-push), rebuild `dist/`, and re-verify gates before publishing a patch version (`2.0.1`).

## 4. Remaining Manual CWS, Workflow Scope & Live-Account Gates (User Action Required)
- Perform manual interactive acceptance run inside Google Chrome with your live signed-in `https://gemini.google.com` Google account following [MANUAL_TESTING_GUIDE.md](MANUAL_TESTING_GUIDE.md).
- To activate GitHub Actions CI automatically on push, push `.github/workflows/ci.yml` using a git credential/PAT with the GitHub `workflow` OAuth scope (or paste [ci.workflow.yml](ci.workflow.yml) into `.github/workflows/ci.yml` via the GitHub web UI).
- Register/sign into the Google Chrome Web Store Developer Dashboard (with 2-Step Verification enabled), upload the zipped `dist/` package, attach icons/screenshots, and link [PRIVACY_POLICY.md](PRIVACY_POLICY.md).
