import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GuviCodeKataAdapter } from '@/adapters/guvi/guvi-adapter';
import { GenericCodingAdapter } from '@/adapters/generic/generic-adapter';
import { AdapterRegistry } from '@/adapters/adapter-registry';
import { validateExtractedProblem } from '@/shared/validators';

const fixtureHtml = fs.readFileSync(
  path.resolve(__dirname, '../fixtures/guvi-problem.html'),
  'utf-8'
);

function createDocFromHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('GUVI & Generic Problem Parsing', () => {
  it('parses GUVI CodeKata problem title, difficulty, statement, I/O, constraints, and sample test cases', () => {
    const doc = createDocFromHtml(fixtureHtml);
    const adapter = new GuviCodeKataAdapter();
    const url = 'https://www.guvi.in/code-kata/odd-or-even-sum/';

    expect(adapter.matchesUrl(url)).toBe(true);
    expect(adapter.isProblemPage(doc, url)).toBe(true);

    const problem = adapter.extractProblem(doc, url);
    expect(problem).not.toBeNull();
    expect(problem?.platform).toBe('GUVI CodeKata');
    expect(problem?.title).toBe('1. Odd or Even Sum');
    expect(problem?.difficulty).toBe('Easy');
    expect(problem?.statement).toContain('Given 2 numbers N and M');
    expect(problem?.inputFormat).toContain('two integers, N and M');
    expect(problem?.outputFormat).toContain("output is 'odd'");
    expect(problem?.constraints).toEqual(['1 <= N, M <= 100000']);
    expect(problem?.examples).toEqual([{ input: '9 2', output: 'odd', explanation: undefined }]);
    expect(problem?.detectedLanguage).toBe('Python');
    expect(problem?.extractionWarnings).toEqual([]);
  });

  it('adds helpful extraction warnings when constraints or examples are absent', () => {
    const minimalHtml = `
      <div id="code-kata-problem-meta-container">
        <div class="question-container">
          <p class="font-bold">5. Palindrome Check</p>
          <div class="questionsMarked">
            <p><strong>Problem Statement:</strong><br/>Given a string S, print yes if palindrome else no.</p>
          </div>
        </div>
      </div>`;
    const doc = createDocFromHtml(minimalHtml);
    const adapter = new GuviCodeKataAdapter();
    const problem = adapter.extractProblem(doc, 'https://www.guvi.in/code-kata/palindrome-check/');

    expect(problem).not.toBeNull();
    expect(problem?.title).toBe('5. Palindrome Check');
    expect(problem?.extractionWarnings.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts execution errors from GUVI console output area', () => {
    const doc = createDocFromHtml(fixtureHtml);
    const adapter = new GuviCodeKataAdapter();
    const exec = adapter.getExecutionOutput(doc);
    expect(exec).not.toBeNull();
    expect(exec?.status).toBe('compile_error');
    expect(exec?.compilerOutput).toContain('SyntaxError');
  });

  it('resolves GUVI adapter before Generic adapter and respects enabled flags', () => {
    const registry = new AdapterRegistry();
    const guviUrl = 'https://www.guvi.in/code-kata/odd-or-even-sum/';
    expect(registry.resolveAdapter(guviUrl)?.id).toBe('guvi');
    expect(registry.resolveAdapter(guviUrl, { guvi: false, generic: true })?.id).toBe('generic');
    expect(registry.resolveAdapter(guviUrl, { guvi: false, generic: false })).toBeNull();
  });

  it('extracts problem via GenericCodingAdapter on non-GUVI pages', () => {
    const html = `
      <main>
        <h1>Two Sum</h1>
        <div class="problem-statement">
          Given an array of integers nums and an integer target, return indices of the two numbers.
          Constraints:
          2 <= nums.length <= 10^4
        </div>
      </main>`;
    const doc = createDocFromHtml(html);
    const generic = new GenericCodingAdapter();
    const problem = generic.extractProblem(doc, 'https://example.com/problems/two-sum');
    expect(problem?.title).toBe('Two Sum');
    expect(problem?.constraints).toContain('2 <= nums.length <= 10^4');
  });

  it('validates extracted problems and rejects incomplete statements', () => {
    expect(() =>
      validateExtractedProblem({ title: 'Short', statement: 'Too short' })
    ).toThrow(/incomplete/i);
  });
});
