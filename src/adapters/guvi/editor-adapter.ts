import { AcePageEditorAdapter } from '@/editor/ace-adapter';
import { CodeMirrorPageEditorAdapter } from '@/editor/codemirror-adapter';
import type { PageEditorAdapter } from '@/editor/editor-interface';
import { MonacoPageEditorAdapter } from '@/editor/monaco-adapter';
import { TextareaPageEditorAdapter } from '@/editor/textarea-adapter';
import type { EditorDetectionResult, InsertCodeResult, SupportedLanguage } from '@/shared/types';
import { normalizeLanguage } from '@/shared/validators';

export class GuviEditorIntegration {
  private readonly adapters: PageEditorAdapter[] = [
    new MonacoPageEditorAdapter(),
    new CodeMirrorPageEditorAdapter(),
    new AcePageEditorAdapter(),
    new TextareaPageEditorAdapter(),
  ];

  public detectLanguage(doc: Document): SupportedLanguage | null {
    const selectSelectors = [
      '#editorModeSelectDesktop',
      '#editorModeSelectMobile',
      '#ide-language-select',
      'select[id*="language"]',
      'select[id*="mode"]',
    ];

    for (const sel of selectSelectors) {
      const el = doc.querySelector(sel);
      if (el instanceof HTMLSelectElement) {
        const selectedOption = el.options[el.selectedIndex];
        const raw = el.value || selectedOption?.textContent || '';
        const normalized = normalizeLanguage(raw);
        if (normalized) return normalized;
      }
    }

    // Fallback: SlimSelect visual label rendered next to the hidden <select>
    const slimSingle = doc.querySelector('#code-kata-meta-container .ss-single, .ss-main .ss-single');
    if (slimSingle?.textContent) {
      const normalized = normalizeLanguage(slimSingle.textContent);
      if (normalized) return normalized;
    }

    return null;
  }

  public detectEditor(doc: Document): EditorDetectionResult | null {
    for (const adapter of this.adapters) {
      const result = adapter.detect(doc);
      if (result) return result;
    }
    return null;
  }

  public getCode(doc: Document): string | null {
    for (const adapter of this.adapters) {
      if (adapter.detect(doc)) {
        return adapter.getCode(doc);
      }
    }
    return null;
  }

  public insertCode(doc: Document, code: string): InsertCodeResult {
    for (const adapter of this.adapters) {
      if (adapter.detect(doc)) {
        return adapter.insertCode(doc, code);
      }
    }
    return {
      inserted: false,
      editorKind: 'unknown',
      message: 'No supported code editor was detected on this GUVI page.',
    };
  }
}
