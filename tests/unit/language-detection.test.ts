import { describe, expect, it } from 'vitest';
import { GuviCodeKataAdapter } from '@/adapters/guvi/guvi-adapter';
import { normalizeLanguage } from '@/shared/validators';

describe('Language Detection & Normalization', () => {
  it('normalizes all five supported languages and GUVI select variants', () => {
    expect(normalizeLanguage('C')).toBe('C');
    expect(normalizeLanguage('CLANG C')).toBe('C');
    expect(normalizeLanguage('C++')).toBe('C++');
    expect(normalizeLanguage('g++')).toBe('C++');
    expect(normalizeLanguage('JAVA 8')).toBe('Java');
    expect(normalizeLanguage('JAVA')).toBe('Java');
    expect(normalizeLanguage('PYTHON 3')).toBe('Python');
    expect(normalizeLanguage('python3')).toBe('Python');
    expect(normalizeLanguage('JAVASCRIPT')).toBe('JavaScript');
    expect(normalizeLanguage('Node.js')).toBe('JavaScript');
    expect(normalizeLanguage('RUST')).toBeNull();
  });

  it('detects selected language from GUVI #editorModeSelectDesktop and SlimSelect fallback', () => {
    const adapter = new GuviCodeKataAdapter();

    const docWithSelect = new DOMParser().parseFromString(
      `<select id="editorModeSelectDesktop">
        <option value="PYTHON 3">PYTHON 3</option>
        <option value="JAVA 8" selected>JAVA 8</option>
      </select>`,
      'text/html'
    );
    expect(adapter.detectLanguage(docWithSelect)).toBe('Java');

    const docWithSlimSelect = new DOMParser().parseFromString(
      `<div id="code-kata-meta-container">
        <div class="ss-main"><div class="ss-single">C++</div></div>
      </div>`,
      'text/html'
    );
    expect(adapter.detectLanguage(docWithSlimSelect)).toBe('C++');
  });

  it('detects language on GUVI standalone IDE #ide-language-select', () => {
    const adapter = new GuviCodeKataAdapter();
    const doc = new DOMParser().parseFromString(
      `<select id="ide-language-select">
        <option value="JAVASCRIPT" selected>JAVASCRIPT</option>
      </select>`,
      'text/html'
    );
    expect(adapter.detectLanguage(doc)).toBe('JavaScript');
  });
});
