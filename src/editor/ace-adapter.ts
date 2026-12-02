import type { EditorDetectionResult, InsertCodeResult } from '@/shared/types';
import {
  checkElementRestrictions,
  isElementVisible,
  type PageEditorAdapter,
} from './editor-interface';

export class AcePageEditorAdapter implements PageEditorAdapter {
  public readonly kind = 'ace' as const;

  private findContainer(doc: Document): HTMLElement | null {
    const preferred = doc.querySelector('#editor.ace_editor, #ide-ace-editor.ace_editor');
    if (preferred instanceof HTMLElement && isElementVisible(preferred)) {
      return preferred;
    }
    for (const el of doc.querySelectorAll('.ace_editor')) {
      if (el instanceof HTMLElement && isElementVisible(el)) {
        return el;
      }
    }
    return null;
  }

  detect(doc: Document): EditorDetectionResult | null {
    const container = this.findContainer(doc);
    if (!container) return null;

    const inputArea = container.querySelector('textarea.ace_text-input');
    const restriction = checkElementRestrictions(inputArea ?? container);
    const isReadOnly =
      restriction.readOnly ||
      container.classList.contains('ace_readOnly') ||
      container.getAttribute('aria-readonly') === 'true';

    return {
      detected: true,
      kind: 'ace',
      isReadOnly,
      supportsDirectInsertion: !restriction.restricted && !isReadOnly,
      reason:
        restriction.reason ??
        (isReadOnly ? 'Ace editor is marked read-only.' : 'Ace editor detected (supports documented Ace API insertion).'),
      selectorUsed: container.id ? `#${container.id}.ace_editor` : '.ace_editor',
    };
  }

  getCode(doc: Document): string | null {
    const container = this.findContainer(doc);
    if (!container) return null;

    const lines = [...container.querySelectorAll('.ace_text-layer .ace_line')];
    if (lines.length === 0) return '';
    return lines.map((line) => (line.textContent ?? '').replace(/\u00a0/g, ' ')).join('\n');
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    const detection = this.detect(doc);
    if (!detection) {
      return {
        inserted: false,
        editorKind: 'ace',
        message: 'Ace editor was not found on the page.',
      };
    }
    if (!detection.supportsDirectInsertion) {
      return {
        inserted: false,
        editorKind: 'ace',
        message: detection.reason || 'Direct insertion into this Ace editor is not permitted.',
      };
    }

    const container = this.findContainer(doc);
    const inputArea = container?.querySelector('textarea.ace_text-input');
    if (inputArea instanceof HTMLTextAreaElement && typeof doc.execCommand === 'function') {
      inputArea.focus();
      doc.execCommand('selectAll', false);
      const ok = doc.execCommand('insertText', false, code);
      if (ok) {
        return {
          inserted: true,
          editorKind: 'ace',
          message: 'Code inserted into Ace editor.',
        };
      }
    }

    return {
      inserted: false,
      editorKind: 'ace',
      message: 'Ace editor requires page-context Ace API update or manual paste.',
    };
  }
}
