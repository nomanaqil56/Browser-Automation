import { GUVI_HOST_PATTERNS } from '@/shared/constants';
import type {
  EditorDetectionResult,
  ExecutionOutputResult,
  ExecutionStatusKind,
  ExtractedProblem,
  InsertCodeResult,
  SupportedLanguage,
} from '@/shared/types';
import type { WebsiteAdapter } from '../adapter-interface';
import { GuviEditorIntegration } from './editor-adapter';
import { parseGuviProblemFromDocument } from './problem-parser';

function parseExecutionText(rawText: string): ExecutionOutputResult {
  const cleaned = rawText.trim();
  const lower = cleaned.toLowerCase();

  let status: ExecutionStatusKind = 'unknown';
  let compilerOutput = '';
  let runtimeOutput = '';

  if (!cleaned || /^testing\s*0%?$/i.test(cleaned)) {
    return {
      status: 'idle',
      compilerOutput: '',
      runtimeOutput: '',
      rawText: cleaned,
      detectedAt: Date.now(),
    };
  }

  if (
    /compilation\s*error|compile\s*error|syntaxerror|error:\s+expected|undeclared|cannot find symbol/i.test(
      cleaned
    )
  ) {
    status = 'compile_error';
    compilerOutput = cleaned;
  } else if (
    /runtime\s*error|traceback|exception|segmentation\s*fault|time\s*limit\s*exceeded|nzrc/i.test(
      cleaned
    )
  ) {
    status = 'runtime_error';
    runtimeOutput = cleaned;
  } else if (/failed|wrong\s*answer|not\s*passed/i.test(lower)) {
    status = 'test_failure';
    runtimeOutput = cleaned;
  } else if (/all\s+test\s+cases?\s+passed|accepted|100%\s*passed/i.test(lower)) {
    status = 'test_success';
    runtimeOutput = cleaned;
  } else if (/output|execution\s*time/i.test(lower)) {
    status = 'compile_success';
    runtimeOutput = cleaned;
  }

  const expectedMatch = cleaned.match(/expected\s*(?:output)?\s*[:-]\s*([^\n]+)/i);
  const actualMatch = cleaned.match(/(?:actual|your)\s*(?:output)?\s*[:-]\s*([^\n]+)/i);
  const countMatch = cleaned.match(/(\d+)\s*\/\s*(\d+)\s*(?:test\s*cases?)?\s*passed/i);

  return {
    status,
    compilerOutput,
    runtimeOutput,
    expectedOutput: expectedMatch?.[1]?.trim(),
    actualOutput: actualMatch?.[1]?.trim(),
    passedCount: countMatch ? Number.parseInt(countMatch[1] ?? '0', 10) : undefined,
    totalCount: countMatch ? Number.parseInt(countMatch[2] ?? '0', 10) : undefined,
    rawText: cleaned,
    detectedAt: Date.now(),
  };
}

export class GuviCodeKataAdapter implements WebsiteAdapter {
  public readonly id = 'guvi' as const;
  public readonly name = 'GUVI CodeKata';
  private readonly editorIntegration = new GuviEditorIntegration();

  matchesUrl(url: string): boolean {
    try {
      const parsed = new URL(url);
      return GUVI_HOST_PATTERNS.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
    } catch {
      return false;
    }
  }

  isProblemPage(doc: Document, url: string): boolean {
    if (!this.matchesUrl(url)) return false;
    return Boolean(
      doc.querySelector('#code-kata-problem-meta-container .questionsMarked') ||
        doc.querySelector('.question-container .questionsMarked') ||
        doc.querySelector('.code-kata-question-desc')
    );
  }

  extractProblem(doc: Document, url: string): ExtractedProblem | null {
    const lang = this.detectLanguage(doc);
    return parseGuviProblemFromDocument(doc, url, lang);
  }

  detectLanguage(doc: Document): SupportedLanguage | null {
    return this.editorIntegration.detectLanguage(doc);
  }

  detectEditor(doc: Document): EditorDetectionResult | null {
    return this.editorIntegration.detectEditor(doc);
  }

  getEditorCode(doc: Document): string | null {
    return this.editorIntegration.getCode(doc);
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    return this.editorIntegration.insertCode(doc, code);
  }

  getExecutionOutput(doc: Document): ExecutionOutputResult | null {
    const selectors = [
      '#ide-output-section .ide-output-display',
      '#code-kata-editor-console-container [class*="result"]',
      '#code-kata-editor-console-container [class*="output"]',
      '#code-kata-editor-console-container pre',
    ];

    const parts: string[] = [];
    for (const sel of selectors) {
      for (const el of doc.querySelectorAll(sel)) {
        const text = (el.textContent ?? '').trim();
        if (text && !parts.includes(text)) {
          parts.push(text);
        }
      }
    }

    if (parts.length === 0) return null;
    return parseExecutionText(parts.join('\n'));
  }

  getObservationTargets(doc: Document): Element[] {
    const targets: Element[] = [];
    const candidateSelectors = [
      '#code-kata-problem-meta-container',
      '#code-kata-editor-console-container',
      '#ide-output-section',
      'main',
    ];
    for (const sel of candidateSelectors) {
      const el = doc.querySelector(sel);
      if (el) targets.push(el);
    }
    return targets.length > 0 ? targets : [doc.body];
  }
}
