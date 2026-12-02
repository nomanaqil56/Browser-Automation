import type { EditorDetectionResult, InsertCodeResult } from '@/shared/types';
import {
  checkElementRestrictions,
  isElementVisible,
  type PageEditorAdapter,
} from './editor-interface';

export class CodeMirrorPageEditorAdapter implements PageEditorAdapter {
  public readonly kind = 'codemirror6' as const;

  private findCM6(doc: Document): HTMLElement | null {
    for (const el of doc.querySelectorAll('.cm-editor')) {
      if (el instanceof HTMLElement && isElementVisible(el)) return el;
    }
    return null;
  }

  private findCM5(doc: Document): HTMLElement | null {
    for (const el of doc.querySelectorAll('.CodeMirror')) {
      if (el instanceof HTMLElement && isElementVisible(el)) return el;
    }
    return null;
  }

  detect(doc: Document): EditorDetectionResult | null {
    const cm6 = this.findCM6(doc);
    if (cm6) {
      const content = cm6.querySelector('.cm-content');
      const restriction = checkElementRestrictions(content ?? cm6);
      const isEditable = content?.getAttribute('contenteditable') !== 'false';
      return {
        detected: true,
        kind: 'codemirror6',
        isReadOnly: restriction.readOnly || !isEditable,
        supportsDirectInsertion: !restriction.restricted && isEditable,
        reason: restriction.reason ?? (!isEditable ? 'CodeMirror 6 editor is read-only.' : undefined),
        selectorUsed: '.cm-editor',
      };
    }

    const cm5 = this.findCM5(doc);
    if (cm5) {
      const textarea = cm5.querySelector('textarea');
      const isReadOnlyClass = cm5.classList.contains('CodeMirror-readonly');
      const restriction = checkElementRestrictions(textarea ?? cm5);
      return {
        detected: true,
        kind: 'codemirror5',
        isReadOnly: restriction.readOnly || isReadOnlyClass,
        supportsDirectInsertion: !restriction.restricted && !isReadOnlyClass,
        reason: restriction.reason ?? (isReadOnlyClass ? 'CodeMirror 5 editor is read-only.' : undefined),
        selectorUsed: '.CodeMirror',
      };
    }

    return null;
  }

  getCode(doc: Document): string | null {
    const cm6 = this.findCM6(doc);
    if (cm6) {
      const lines = [...cm6.querySelectorAll('.cm-content .cm-line')];
      if (lines.length > 0) {
        return lines.map((l) => (l.textContent ?? '').replace(/\u00a0/g, ' ')).join('\n');
      }
      return (cm6.querySelector('.cm-content')?.textContent ?? '').replace(/\u00a0/g, ' ');
    }

    const cm5 = this.findCM5(doc);
    if (cm5) {
      const lines = [...cm5.querySelectorAll('.CodeMirror-code .CodeMirror-line')];
      if (lines.length > 0) {
        return lines.map((l) => (l.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ')).join('\n');
      }
    }

    return null;
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    const detection = this.detect(doc);
    if (!detection) {
      return {
        inserted: false,
        editorKind: 'codemirror6',
        message: 'CodeMirror editor was not found on the page.',
      };
    }
    if (!detection.supportsDirectInsertion) {
      return {
        inserted: false,
        editorKind: detection.kind,
        message: detection.reason || 'Direct insertion is restricted on this CodeMirror editor.',
      };
    }

    if (detection.kind === 'codemirror6') {
      const cm6 = this.findCM6(doc);
      const content = cm6?.querySelector('.cm-content');
      if (content instanceof HTMLElement && typeof doc.execCommand === 'function') {
        content.focus();
        const selection = doc.getSelection();
        if (selection) {
          const range = doc.createRange();
          range.selectNodeContents(content);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        const ok = doc.execCommand('insertText', false, code);
        if (ok) {
          return {
            inserted: true,
            editorKind: 'codemirror6',
            message: 'Code inserted into CodeMirror 6 editor.',
          };
        }
      }
    }

    return {
      inserted: false,
      editorKind: detection.kind,
      message: 'CodeMirror instance requires page-context editor API or manual paste.',
    };
  }
}
