import type { EditorDetectionResult, InsertCodeResult } from '@/shared/types';
import {
  checkElementRestrictions,
  isElementVisible,
  type PageEditorAdapter,
} from './editor-interface';

export class MonacoPageEditorAdapter implements PageEditorAdapter {
  public readonly kind = 'monaco' as const;

  private findContainer(doc: Document): HTMLElement | null {
    const candidates = [...doc.querySelectorAll('.monaco-editor')];
    for (const el of candidates) {
      if (el instanceof HTMLElement && isElementVisible(el)) {
        return el;
      }
    }
    return null;
  }

  detect(doc: Document): EditorDetectionResult | null {
    const container = this.findContainer(doc);
    if (!container) return null;

    const inputArea = container.querySelector('textarea.inputarea');
    const restriction = checkElementRestrictions(inputArea ?? container);
    const hasReadOnlyClass = container.classList.contains('monaco-editor-readonly') ||
      container.getAttribute('aria-readonly') === 'true';

    return {
      detected: true,
      kind: 'monaco',
      isReadOnly: restriction.readOnly || hasReadOnlyClass,
      supportsDirectInsertion: !restriction.restricted && !hasReadOnlyClass,
      reason: restriction.reason ?? (hasReadOnlyClass ? 'Monaco editor is read-only.' : undefined),
      selectorUsed: '.monaco-editor',
    };
  }

  getCode(doc: Document): string | null {
    const container = this.findContainer(doc);
    if (!container) return null;

    // Extract rendered view lines sorted by vertical offset (fallback when MAIN world API is not used)
    const viewLines = [...container.querySelectorAll('.view-lines .view-line')];
    if (viewLines.length === 0) return '';

    const ordered = viewLines
      .map((lineEl) => {
        const topStyle = lineEl instanceof HTMLElement ? lineEl.style.top : '0';
        const topPx = Number.parseFloat(topStyle) || 0;
        const text = (lineEl.textContent ?? '').replace(/\u00a0/g, ' ');
        return { topPx, text };
      })
      .sort((a, b) => a.topPx - b.topPx)
      .map((item) => item.text);

    return ordered.join('\n');
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    const detection = this.detect(doc);
    if (!detection) {
      return {
        inserted: false,
        editorKind: 'monaco',
        message: 'Monaco editor was not found on the page.',
      };
    }
    if (!detection.supportsDirectInsertion) {
      return {
        inserted: false,
        editorKind: 'monaco',
        message: detection.reason || 'Direct insertion into this Monaco editor is not permitted.',
      };
    }

    const container = this.findContainer(doc);
    const inputArea = container?.querySelector('textarea.inputarea');
    if (!(inputArea instanceof HTMLTextAreaElement)) {
      return {
        inserted: false,
        editorKind: 'monaco',
        message: 'Monaco editor input textarea is unavailable.',
      };
    }

    // Standard user-authorized text input fallback in isolated world if MAIN-world API wasn't used
    inputArea.focus();
    const docSupportsExec = typeof doc.execCommand === 'function';
    if (docSupportsExec) {
      doc.execCommand('selectAll', false);
      const ok = doc.execCommand('insertText', false, code);
      if (ok) {
        return {
          inserted: true,
          editorKind: 'monaco',
          message: 'Code inserted into Monaco editor.',
        };
      }
    }

    return {
      inserted: false,
      editorKind: 'monaco',
      message: 'Monaco editor requires page-context model update or manual paste.',
    };
  }
}
