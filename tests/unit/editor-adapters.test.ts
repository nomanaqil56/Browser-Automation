import { describe, expect, it, vi } from 'vitest';
import { AcePageEditorAdapter } from '@/editor/ace-adapter';
import { CodeMirrorPageEditorAdapter } from '@/editor/codemirror-adapter';
import { MonacoPageEditorAdapter } from '@/editor/monaco-adapter';
import { TextareaPageEditorAdapter } from '@/editor/textarea-adapter';
import { validateInsertCodePayload } from '@/shared/validators';

function makeVisible(el: Element) {
  vi.spyOn(el as HTMLElement, 'getBoundingClientRect').mockReturnValue({
    width: 500,
    height: 300,
    top: 0,
    left: 0,
    right: 500,
    bottom: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe('Page Editor Adapters & Safety Restrictions', () => {
  it('detects, reads, and safely inserts into standard textarea editors', () => {
    const doc = new DOMParser().parseFromString(
      '<textarea id="code-editor">initial</textarea>',
      'text/html'
    );
    const ta = doc.querySelector('#code-editor') as HTMLTextAreaElement;
    makeVisible(ta);

    const adapter = new TextareaPageEditorAdapter();
    const detected = adapter.detect(doc);
    expect(detected?.detected).toBe(true);
    expect(detected?.kind).toBe('textarea');
    expect(detected?.supportsDirectInsertion).toBe(true);
    expect(adapter.getCode(doc)).toBe('initial');

    let inputFired = false;
    ta.addEventListener('input', () => {
      inputFired = true;
    });

    const result = adapter.insertCode(doc, 'print(42)');
    expect(result.inserted).toBe(true);
    expect(ta.value).toBe('print(42)');
    expect(inputFired).toBe(true);
  });

  it('respects readOnly and onpaste restrictions without bypassing protections', () => {
    const doc = new DOMParser().parseFromString(
      '<textarea id="locked" onpaste="return false">locked</textarea>',
      'text/html'
    );
    const ta = doc.querySelector('#locked') as HTMLTextAreaElement;
    makeVisible(ta);

    const adapter = new TextareaPageEditorAdapter();
    const detected = adapter.detect(doc);
    expect(detected?.supportsDirectInsertion).toBe(false);
    expect(detected?.reason).toMatch(/restricts paste/i);

    const res = adapter.insertCode(doc, 'hacked');
    expect(res.inserted).toBe(false);
    expect(ta.value).toBe('locked');
  });

  it('detects and reads Ace, Monaco, and CodeMirror 5/6 DOM editors', () => {
    const aceDoc = new DOMParser().parseFromString(
      `<div id="editor" class="ace_editor"><textarea class="ace_text-input"></textarea><div class="ace_text-layer"><div class="ace_line">line1</div><div class="ace_line">line2</div></div></div>`,
      'text/html'
    );
    makeVisible(aceDoc.querySelector('#editor')!);
    const ace = new AcePageEditorAdapter();
    expect(ace.detect(aceDoc)?.kind).toBe('ace');
    expect(ace.getCode(aceDoc)).toBe('line1\nline2');

    const monacoDoc = new DOMParser().parseFromString(
      `<div class="monaco-editor"><textarea class="inputarea"></textarea><div class="view-lines"><div class="view-line" style="top: 20px">b</div><div class="view-line" style="top: 0px">a</div></div></div>`,
      'text/html'
    );
    makeVisible(monacoDoc.querySelector('.monaco-editor')!);
    const monaco = new MonacoPageEditorAdapter();
    expect(monaco.detect(monacoDoc)?.kind).toBe('monaco');
    expect(monaco.getCode(monacoDoc)).toBe('a\nb');

    const cm6Doc = new DOMParser().parseFromString(
      `<div class="cm-editor"><div class="cm-content" contenteditable="true"><div class="cm-line">x = 1</div><div class="cm-line">print(x)</div></div></div>`,
      'text/html'
    );
    makeVisible(cm6Doc.querySelector('.cm-editor')!);
    const cm = new CodeMirrorPageEditorAdapter();
    expect(cm.detect(cm6Doc)?.kind).toBe('codemirror6');
    expect(cm.getCode(cm6Doc)).toBe('x = 1\nprint(x)');
  });

  it('requires explicit user confirmation before code insertion', () => {
    expect(() =>
      validateInsertCodePayload({ code: 'print(1)', language: 'Python', userConfirmed: false })
    ).toThrow(/confirmation is required/i);
  });
});
