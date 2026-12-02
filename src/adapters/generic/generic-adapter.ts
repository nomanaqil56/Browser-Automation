import { AcePageEditorAdapter } from '@/editor/ace-adapter';
import { CodeMirrorPageEditorAdapter } from '@/editor/codemirror-adapter';
import type { PageEditorAdapter } from '@/editor/editor-interface';
import { MonacoPageEditorAdapter } from '@/editor/monaco-adapter';
import { TextareaPageEditorAdapter } from '@/editor/textarea-adapter';
import type {
  EditorDetectionResult,
  ExecutionOutputResult,
  ExtractedProblem,
  InsertCodeResult,
  SupportedLanguage,
} from '@/shared/types';
import { normalizeLanguage } from '@/shared/validators';
import type { WebsiteAdapter } from '../adapter-interface';

export class GenericCodingAdapter implements WebsiteAdapter {
  public readonly id = 'generic' as const;
  public readonly name = 'Generic Coding Page';

  private readonly editorAdapters: PageEditorAdapter[] = [
    new MonacoPageEditorAdapter(),
    new CodeMirrorPageEditorAdapter(),
    new AcePageEditorAdapter(),
    new TextareaPageEditorAdapter(),
  ];

  matchesUrl(url: string): boolean {
    return /^https?:\/\//i.test(url);
  }

  isProblemPage(doc: Document, url: string): boolean {
    if (!this.matchesUrl(url)) return false;
    const hasHeading = Boolean(doc.querySelector('h1, h2, [class*="title"]'));
    const hasEditor = Boolean(this.detectEditor(doc));
    const hasProblemText = Boolean(
      doc.querySelector(
        '[class*="problem"], [class*="question"], [class*="description"], [id*="problem"], article, main'
      )
    );
    return hasHeading && (hasEditor || hasProblemText);
  }

  extractProblem(doc: Document, url: string): ExtractedProblem | null {
    const titleEl = doc.querySelector(
      'h1, [data-cy="question-title"], [class*="problem-title"], [class*="question-title"], h2'
    );
    const title = (titleEl?.textContent ?? doc.title ?? '').trim();

    const container =
      doc.querySelector(
        '[class*="problem-statement"], [class*="question-content"], [class*="description"], [id*="problem"], article, main'
      ) ?? doc.body;

    const rawText = (container?.textContent ?? '').replace(/\s+\n/g, '\n').trim();
    if (!rawText || rawText.length < 20) {
      return null;
    }

    const hostname = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return 'webpage';
      }
    })();

    const constraints: string[] = [];
    const constraintMatch = rawText.match(/constraints?\s*[:\n]+([\s\S]{1,500}?)(?:\n\s*\n|example|sample|$)/i);
    if (constraintMatch?.[1]) {
      for (const line of constraintMatch[1].split('\n')) {
        const trimmed = line.trim();
        if (trimmed) constraints.push(trimmed);
      }
    }

    return {
      id: `generic-${hostname}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
      sourceUrl: url,
      platform: hostname,
      title: title || 'Detected Page Problem',
      statement: rawText.slice(0, 5000),
      inputFormat: '',
      outputFormat: '',
      constraints,
      examples: [],
      sampleTestCases: [],
      detectedLanguage: this.detectLanguage(doc),
      extractedAt: Date.now(),
      extractionWarnings: [
        'Extracted using Generic Page Adapter. Please review and refine sections before generating a solution.',
      ],
    };
  }

  detectLanguage(doc: Document): SupportedLanguage | null {
    const selects = [...doc.querySelectorAll('select')];
    for (const s of selects) {
      const idHint = `${s.id} ${s.name} ${s.className}`.toLowerCase();
      if (/lang|mode|compiler|syntax/.test(idHint)) {
        const normalized = normalizeLanguage(s.value || s.options[s.selectedIndex]?.textContent);
        if (normalized) return normalized;
      }
    }

    const langBtns = doc.querySelectorAll(
      '[data-cy*="lang"], [class*="lang-select"], [aria-label*="language" i], button[class*="language"]'
    );
    for (const btn of langBtns) {
      const normalized = normalizeLanguage(btn.textContent);
      if (normalized) return normalized;
    }
    return null;
  }

  detectEditor(doc: Document): EditorDetectionResult | null {
    for (const adapter of this.editorAdapters) {
      const detected = adapter.detect(doc);
      if (detected) return detected;
    }
    return null;
  }

  getEditorCode(doc: Document): string | null {
    for (const adapter of this.editorAdapters) {
      if (adapter.detect(doc)) {
        return adapter.getCode(doc);
      }
    }
    return null;
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    for (const adapter of this.editorAdapters) {
      if (adapter.detect(doc)) {
        return adapter.insertCode(doc, code);
      }
    }
    return {
      inserted: false,
      editorKind: 'unknown',
      message: 'No supported code editor detected on this page.',
    };
  }

  getExecutionOutput(doc: Document): ExecutionOutputResult | null {
    const outEl = doc.querySelector(
      '[class*="output"], [class*="console"], [id*="output"], [data-e2e-locator*="result"]'
    );
    const text = (outEl?.textContent ?? '').trim();
    if (!text) return null;
    return {
      status: /error|exception|failed/i.test(text) ? 'runtime_error' : 'unknown',
      compilerOutput: /compile|syntax/i.test(text) ? text : '',
      runtimeOutput: text,
      rawText: text,
      detectedAt: Date.now(),
    };
  }

  getObservationTargets(doc: Document): Element[] {
    const main = doc.querySelector('main, article, #root, #app');
    return main ? [main] : [doc.body];
  }
}
