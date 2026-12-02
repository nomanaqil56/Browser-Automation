import { useEffect, useRef, useState } from 'react';
import { getLanguageConfig } from '@/coding/language-config';
import type { SupportedLanguage } from '@/shared/types';

interface MonacoCodeEditorProps {
  value: string;
  language: SupportedLanguage;
  theme: 'dark' | 'light';
  onChange: (value: string) => void;
  onMountActions?: (actions: { format: () => void }) => void;
}

declare global {
  interface Window {
    MonacoEnvironment?: {
      getWorker: (workerId: string, label: string) => Worker;
    };
  }
}

function ensureMonacoEnvironment(): void {
  if (typeof window === 'undefined' || window.MonacoEnvironment) return;
  window.MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      const workerRel =
        label === 'typescript' || label === 'javascript'
          ? 'assets/workers/ts.worker.js'
          : 'assets/workers/editor.worker.js';
      const workerUrl =
        typeof chrome !== 'undefined' && chrome.runtime?.getURL
          ? chrome.runtime.getURL(workerRel)
          : `/${workerRel}`;
      return new Worker(workerUrl);
    },
  };
}

export function MonacoCodeEditor({
  value,
  language,
  theme,
  onChange,
  onMountActions,
}: MonacoCodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<import('monaco-editor').editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof import('monaco-editor') | null>(null);
  const onChangeRef = useRef(onChange);
  const [fallbackMode, setFallbackMode] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let disposed = false;

    async function initMonaco() {
      const container = containerRef.current;
      if (!container) return;

      // jsdom does not implement canvas/Worker layout needed by Monaco; use controlled fallback in unit tests
      if (typeof Worker === 'undefined' || navigator.userAgent.includes('jsdom')) {
        setFallbackMode(true);
        return;
      }

      try {
        ensureMonacoEnvironment();
        const monaco = await import('monaco-editor');
        if (disposed || !containerRef.current) return;
        monacoRef.current = monaco;

        const langId = getLanguageConfig(language).monacoId;
        const editor = monaco.editor.create(containerRef.current, {
          value,
          language: langId,
          theme: theme === 'dark' ? 'vs-dark' : 'vs',
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize: 12,
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          tabSize: 2,
          padding: { top: 8, bottom: 8 },
          fontFamily: '"JetBrains Mono", "Fira Code", Consolas, monospace',
        });

        editorRef.current = editor;
        editor.onDidChangeModelContent(() => {
          onChangeRef.current(editor.getValue());
        });

        onMountActions?.({
          format: () => {
            void editor.getAction('editor.action.formatDocument')?.run();
          },
        });
      } catch {
        if (!disposed) {
          setFallbackMode(true);
        }
      }
    }

    void initMonaco();

    return () => {
      disposed = true;
      editorRef.current?.dispose();
      editorRef.current = null;
    };
    // Create Monaco instance once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (editor.getValue() !== value) {
      editor.setValue(value);
    }
  }, [value]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (model) {
      monaco.editor.setModelLanguage(model, getLanguageConfig(language).monacoId);
    }
  }, [language]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs');
  }, [theme]);

  if (fallbackMode) {
    return (
      <textarea
        aria-label="Code Workspace Editor"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        className={`h-full w-full resize-none rounded-md border p-3 font-mono text-xs outline-none ${
          theme === 'dark'
            ? 'border-slate-800 bg-slate-950 text-slate-100'
            : 'border-slate-300 bg-white text-slate-900'
        }`}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="monaco-editor-container"
      className={`h-full w-full overflow-hidden rounded-md border ${
        theme === 'dark' ? 'border-slate-800' : 'border-slate-300'
      }`}
    />
  );
}
