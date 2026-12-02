import type { EditorDetectionResult, EditorKind, InsertCodeResult } from '@/shared/types';

export interface PageEditorAdapter {
  readonly kind: EditorKind;
  detect(doc: Document): EditorDetectionResult | null;
  getCode(doc: Document): string | null;
  insertCode(doc: Document, code: string): InsertCodeResult;
}

export function isElementVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return true;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function checkElementRestrictions(el: Element | null): {
  restricted: boolean;
  readOnly: boolean;
  reason?: string;
} {
  if (!el) {
    return { restricted: true, readOnly: true, reason: 'Editor input element not found.' };
  }

  if (
    (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) &&
    (el.readOnly || el.disabled)
  ) {
    return {
      restricted: true,
      readOnly: true,
      reason: 'The editor is marked read-only or disabled on this page.',
    };
  }

  if (el.getAttribute('aria-readonly') === 'true' || el.getAttribute('aria-disabled') === 'true') {
    return {
      restricted: true,
      readOnly: true,
      reason: 'The editor is marked read-only or disabled.',
    };
  }

  // Respect explicit platform clipboard / paste restrictions without attempting to defeat them
  const onPasteAttr = el.getAttribute('onpaste') ?? '';
  const bodyOnPaste = el.ownerDocument?.body?.getAttribute('onpaste') ?? '';
  if (
    /return\s+false|preventDefault/i.test(onPasteAttr) ||
    /return\s+false|preventDefault/i.test(bodyOnPaste) ||
    el.hasAttribute('data-disable-paste') ||
    el.hasAttribute('data-no-paste')
  ) {
    return {
      restricted: true,
      readOnly: false,
      reason: 'This page restricts paste or programmatic insertion into the editor.',
    };
  }

  return { restricted: false, readOnly: false };
}
