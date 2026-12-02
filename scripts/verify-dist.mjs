import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

function assertFile(relPath) {
  const fullPath = path.join(DIST_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing built artifact: ${relPath} (${fullPath})`);
  }
  const stat = fs.statSync(fullPath);
  if (stat.size === 0) {
    throw new Error(`Built artifact is empty: ${relPath}`);
  }
  return fullPath;
}

function main() {
  const manifestPath = assertFile('manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
  }

  if (manifest.icons) {
    for (const iconPath of Object.values(manifest.icons)) {
      assertFile(iconPath);
    }
  }

  if (manifest.action?.default_icon) {
    for (const iconPath of Object.values(manifest.action.default_icon)) {
      assertFile(iconPath);
    }
  }

  if (manifest.side_panel?.default_path) {
    const htmlPath = assertFile(manifest.side_panel.default_path);
    const html = fs.readFileSync(htmlPath, 'utf-8');
    const assetMatches = [...html.matchAll(/(?:src|href)="\/?([^"]+)"/g)];
    for (const match of assetMatches) {
      assertFile(match[1]);
    }
  }

  if (manifest.background?.service_worker) {
    assertFile(manifest.background.service_worker);
  }

  if (Array.isArray(manifest.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (Array.isArray(cs.js)) {
        for (const jsPath of cs.js) {
          assertFile(jsPath);
        }
      }
      if (Array.isArray(cs.css)) {
        for (const cssPath of cs.css) {
          assertFile(cssPath);
        }
      }
    }
  }

  assertFile('agent.md');
  assertFile('content/gemini-content.js');
  assertFile('assets/workers/editor.worker.js');
  assertFile('assets/workers/ts.worker.js');

  console.log('[Browser-Automation] dist/ manifest and all referenced files verified successfully.');
}

main();
