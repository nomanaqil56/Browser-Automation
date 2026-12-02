import type { EditorDetectionResult, InsertCodeResult } from '@/shared/types';
import {
  checkElementRestrictions,
  isElementVisible,
  type PageEditorAdapter,
} from './editor-interface';

function isInternalEditorTextarea(el: HTMLTextAreaElement): boolean {
  if (el.classList.contains('inputarea') && el.closest('.monaco-editor')) return true;
  if (el.closest('.CodeMirror')) return true;
  if (el.closest('.ace_editor')) return true;
  return false;
}

export class TextareaPageEditorAdapter implements PageEditorAdapter {
  public readonly kind = 'textarea' as const;

  private findTargetTextarea(doc: Document): HTMLTextAreaElement | null {
    const all = [...doc.querySelectorAll('textarea')].filter(
      (ta): ta is HTMLTextAreaElement =>
        ta instanceof HTMLTextAreaElement && !isInternalEditorTextarea(ta) && isElementVisible(ta)
    );
    if (all.length === 0) return null;

    // Prefer coding/editor-named textareas first, then largest visible textarea
    const prioritized = all.sort((a, b) => {
      const aHint = /code|editor|solution|source|program/i.test(`${a.id} ${a.name} ${a.className}`) ? 1 : 0;
      const bHint = /code|editor|solution|source|program/i.test(`${b.id} ${b.name} ${b.className}`) ? 1 : 0;
      if (aHint !== bHint) return bHint - aHint;
      const aArea = a.getBoundingClientRect().width * a.getBoundingClientRect().height;
      const bArea = b.getBoundingClientRect().width * b.getBoundingClientRect().height;
      return bArea - aArea;
    });

    return prioritized[0] ?? null;
  }

  detect(doc: Document): EditorDetectionResult | null {
    const textarea = this.findTargetTextarea(doc);
    if (!textarea) return null;

    const restriction = checkElementRestrictions(textarea);
    const selectorUsed = textarea.id ? `#${textarea.id}` : 'textarea';

    return {
      detected: true,
      kind: 'textarea',
      isReadOnly: restriction.readOnly,
      supportsDirectInsertion: !restriction.restricted,
      reason: restriction.reason,
      selectorUsed,
    };
  }

  getCode(doc: Document): string | null {
    const textarea = this.findTargetTextarea(doc);
    return textarea ? textarea.value : null;
  }

  insertCode(doc: Document, code: string): InsertCodeResult {
    const textarea = this.findTargetTextarea(doc);
    if (!textarea) {
      return {
        inserted: false,
        editorKind: 'textarea',
        message: 'No visible code textarea was found on the page.',
      };
    }

    const restriction = checkElementRestrictions(textarea);
    if (restriction.restricted) {
      return {
        inserted: false,
        editorKind: 'textarea',
        message: restriction.reason || 'Textarea insertion is restricted.',
      };
    }

    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(textarea, code);
    } else {
      textarea.value = code;
    }

    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));

    return {
      inserted: true,
      editorKind: 'textarea',
      message: 'Code inserted into page textarea editor.',
    };
  }
}
