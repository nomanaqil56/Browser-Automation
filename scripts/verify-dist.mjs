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

  const minChrome = Number.parseInt(manifest.minimum_chrome_version ?? '0', 10);
  if (!Number.isFinite(minChrome) || minChrome < 120) {
    throw new Error(`Expected minimum_chrome_version >= 120, got "${manifest.minimum_chrome_version}"`);
  }

  if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('nativeMessaging')) {
    throw new Error('Expected manifest.permissions to include "nativeMessaging".');
  }

  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (!csp.includes("script-src 'self'") || /unsafe-eval|https?:/i.test(csp)) {
    throw new Error(`Unsafe MV3 extension_pages CSP: "${csp}"`);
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

  let totalBytes = 0;
  const walkDist = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDist(full);
      } else {
        if (/\.(map|test\.ts|test\.tsx|spec\.ts)$/i.test(entry.name) || entry.name.startsWith('.env')) {
          throw new Error(`Disallowed dev/secret artifact found in dist/: ${full}`);
        }
        totalBytes += fs.statSync(full).size;
      }
    }
  };
  walkDist(DIST_DIR);

  const mb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(`[Browser-Automation] dist/ manifest and all referenced files verified successfully (${mb} MB).`);
}

main();
