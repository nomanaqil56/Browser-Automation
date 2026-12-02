import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const SRC_DIR = path.resolve(ROOT_DIR, 'src');

const isWatch = process.argv.includes('--watch');

function copyStaticAssets() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const manifestSrc = path.join(PUBLIC_DIR, 'manifest.json');
  const manifestDst = path.join(DIST_DIR, 'manifest.json');
  fs.copyFileSync(manifestSrc, manifestDst);

  const iconsSrc = path.join(PUBLIC_DIR, 'icons');
  const iconsDst = path.join(DIST_DIR, 'icons');
  fs.mkdirSync(iconsDst, { recursive: true });
  if (fs.existsSync(iconsSrc)) {
    for (const file of fs.readdirSync(iconsSrc)) {
      fs.copyFileSync(path.join(iconsSrc, file), path.join(iconsDst, file));
    }
  }
}

async function buildWorkers() {
  const workersOut = path.join(DIST_DIR, 'assets', 'workers');
  fs.mkdirSync(workersOut, { recursive: true });

  const workers = [
    {
      name: 'MonacoEditorWorker',
      entry: path.resolve(ROOT_DIR, 'node_modules/monaco-editor/esm/vs/editor/editor.worker.js'),
      outFile: 'editor.worker.js',
    },
    {
      name: 'MonacoTsWorker',
      entry: path.resolve(ROOT_DIR, 'node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js'),
      outFile: 'ts.worker.js',
    },
  ];

  for (const w of workers) {
    await build({
      configFile: false,
      logLevel: 'warn',
      build: {
        outDir: workersOut,
        emptyOutDir: false,
        sourcemap: false,
        minify: true,
        lib: {
          entry: w.entry,
          name: w.name,
          formats: ['iife'],
          fileName: () => w.outFile,
        },
        rollupOptions: {
          output: {
            codeSplitting: false,
          },
        },
      },
    });
  }
}

async function buildSidePanel(watchMode) {
  return build({
    configFile: false,
    root: SRC_DIR,
    base: '/',
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': SRC_DIR,
      },
    },
    build: {
      outDir: DIST_DIR,
      emptyOutDir: false,
      sourcemap: false,
      watch: watchMode ? {} : null,
      rollupOptions: {
        input: {
          sidepanel: path.resolve(SRC_DIR, 'sidepanel/index.html'),
        },
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });
}

async function buildBackground(watchMode) {
  return build({
    configFile: false,
    resolve: {
      alias: {
        '@': SRC_DIR,
      },
    },
    build: {
      outDir: path.join(DIST_DIR, 'background'),
      emptyOutDir: false,
      sourcemap: false,
      watch: watchMode ? {} : null,
      lib: {
        entry: path.resolve(SRC_DIR, 'background/service-worker.ts'),
        formats: ['es'],
        fileName: () => 'service-worker.js',
      },
      rollupOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  });
}

async function buildContentScript(watchMode) {
  return build({
    configFile: false,
    resolve: {
      alias: {
        '@': SRC_DIR,
      },
    },
    build: {
      outDir: path.join(DIST_DIR, 'content'),
      emptyOutDir: false,
      sourcemap: false,
      watch: watchMode ? {} : null,
      lib: {
        entry: path.resolve(SRC_DIR, 'content/content-script.ts'),
        name: 'CodePilotContentScript',
        formats: ['iife'],
        fileName: () => 'content-script.js',
      },
      rollupOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  });
}

async function main() {
  if (!isWatch && fs.existsSync(DIST_DIR)) {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
  }

  copyStaticAssets();
  await buildWorkers();

  if (isWatch) {
    console.log('[CodePilot AI] Starting watch builds for sidepanel, background, and content...');
    await Promise.all([
      buildSidePanel(true),
      buildBackground(true),
      buildContentScript(true),
    ]);
  } else {
    console.log('[CodePilot AI] Building extension...');
    await buildSidePanel(false);
    await buildBackground(false);
    await buildContentScript(false);
    copyStaticAssets();
    console.log('[CodePilot AI] Extension build completed -> dist/');
  }
}

main().catch((err) => {
  console.error('[CodePilot AI] Build failed:', err);
  process.exit(1);
});
