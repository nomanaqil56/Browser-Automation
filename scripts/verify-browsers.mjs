import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const CANDIDATES = [
  {
    name: 'Google Chrome',
    paths: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'),
    ],
  },
  {
    name: 'Microsoft Edge',
    paths: [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ],
  },
  {
    name: 'Brave Browser',
    paths: [
      path.join(os.homedir(), 'AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    ],
  },
];

async function verifyBrowser(name, executablePath, testUrl) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-compat-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath,
      headless: false,
      args: [
        `--disable-extensions-except=${DIST_DIR}`,
        `--load-extension=${DIST_DIR}`,
        '--headless=new',
      ],
    });

    let sw = context.serviceWorkers()[0];
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extId = new URL(sw.url()).host;

    const targetPage = await context.newPage();
    await targetPage.goto(testUrl, { waitUntil: 'load', timeout: 15000 });

    const pageErrors = [];
    const sidePanel = await context.newPage();
    sidePanel.on('pageerror', (err) => pageErrors.push(err.message));
    await sidePanel.goto(`chrome-extension://${extId}/sidepanel/index.html`, {
      waitUntil: 'load',
      timeout: 15000,
    });

    await sidePanel.getByRole('heading', { name: 'BROWSER-AUTOMATION' }).waitFor({
      state: 'visible',
      timeout: 10000,
    });
    await sidePanel.getByLabel('Autonomous task objective').waitFor({ state: 'visible', timeout: 10000 });

    if (pageErrors.length > 0) {
      throw new Error(`Uncaught Side Panel errors: ${pageErrors.join(' | ')}`);
    }

    console.log(`[PASS] ${name}: unpacked MV3 loaded, SW active (${extId}), Side Panel rendered cleanly (0 runtime errors).`);
    return { name, ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[FAIL] ${name}: ${message}`);
    return { name, ok: false, error: message };
  } finally {
    if (context) {
      await context.close().catch(() => undefined);
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function main() {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><head><title>Compat Target</title></head><body><h1>Ready</h1></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const testUrl = `http://127.0.0.1:${port}/`;

  try {
    const results = [];
    for (const candidate of CANDIDATES) {
      const exe = candidate.paths.find((p) => fs.existsSync(p));
      if (!exe) {
        console.log(`[SKIP] ${candidate.name}: executable not found on this host.`);
        results.push({ name: candidate.name, ok: true, skipped: true });
        continue;
      }
      results.push(await verifyBrowser(candidate.name, exe, testUrl));
    }
    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main();
