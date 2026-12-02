import type { ExtractedProblem, ProblemExample, SupportedLanguage } from '@/shared/types';

/**
 * Observed selectors on live GUVI CodeKata pages (inspected 2026-12-01):
 * - Problem container: #code-kata-problem-meta-container, .code-kata-question-desc, .question-container
 * - Title: .question-container p.font-bold, .question-container h1/h2
 * - Difficulty badge: .question-status span.easy | span.medium | span.hard | span.rounded-48
 * - Problem Markdown HTML: .questionsMarked (inside .codekataQuestion)
 *   Sections inside .questionsMarked use <strong>Problem Statement:</strong>,
 *   <strong>Input Description:</strong>, <strong>Output Description:</strong>,
 *   <strong>Constraints:</strong>, <strong>Sample Input:</strong>, <strong>Sample Output:</strong>
 */
const SECTION_HEADERS = [
  'problem statement',
  'problem description',
  'description',
  'input description',
  'input format',
  'input',
  'output description',
  'output format',
  'output',
  'constraints',
  'constraint',
  'sample input',
  'sample output',
  'example',
  'examples',
  'explanation',
] as const;

function cleanText(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractSlugFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last && last !== 'code-kata' && last !== 'code-kata-main') {
      return last;
    }
  } catch {
    // Fallback
  }
  return 'guvi-problem';
}

interface ParsedSections {
  statement: string[];
  inputFormat: string[];
  outputFormat: string[];
  constraints: string[];
  sampleInputs: string[];
  sampleOutputs: string[];
  explanations: string[];
}

function splitMarkedSections(rawText: string): ParsedSections {
  const sections: ParsedSections = {
    statement: [],
    inputFormat: [],
    outputFormat: [],
    constraints: [],
    sampleInputs: [],
    sampleOutputs: [],
    explanations: [],
  };

  let currentKey: keyof ParsedSections = 'statement';
  const lines = rawText.split('\n');

  const headerRegex = new RegExp(
    `^\\s*(?:\\*\\*)?(${SECTION_HEADERS.join('|')})(?:\\s*\\d*)?(?:\\*\\*)?\\s*:?\\s*(.*)$`,
    'i'
  );

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (sections[currentKey].length > 0) {
        sections[currentKey].push('');
      }
      continue;
    }

    const match = line.match(headerRegex);
    if (match) {
      const label = (match[1] ?? '').toLowerCase();
      const rest = (match[2] ?? '').trim();

      if (label.includes('problem') || label === 'description') currentKey = 'statement';
      else if (label.includes('input') && !label.includes('sample')) currentKey = 'inputFormat';
      else if (label.includes('output') && !label.includes('sample')) currentKey = 'outputFormat';
      else if (label.includes('constraint')) currentKey = 'constraints';
      else if (label.includes('sample input')) currentKey = 'sampleInputs';
      else if (label.includes('sample output')) currentKey = 'sampleOutputs';
      else if (label.includes('explanation')) currentKey = 'explanations';

      if (rest) {
        if (currentKey === 'sampleInputs' || currentKey === 'sampleOutputs') {
          sections[currentKey].push(rest);
        } else {
          sections[currentKey].push(rest);
        }
      }
      continue;
    }

    sections[currentKey].push(line);
  }

  return sections;
}

function buildExamples(sampleInputs: string[], sampleOutputs: string[], explanations: string[]): ProblemExample[] {
  const splitBlocks = (arr: string[]): string[] => {
    const joined = arr.join('\n').trim();
    if (!joined) return [];
    return joined
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
  };

  const inputs = splitBlocks(sampleInputs);
  const outputs = splitBlocks(sampleOutputs);
  const explanationText = explanations.join('\n').trim();

  const count = Math.max(inputs.length, outputs.length);
  const examples: ProblemExample[] = [];
  for (let i = 0; i < count; i++) {
    examples.push({
      input: inputs[i] ?? '',
      output: outputs[i] ?? '',
      explanation: i === 0 && explanationText ? explanationText : undefined,
    });
  }
  return examples;
}

function extractTitle(container: Element, url: string): string {
  const candidates = [
    '.question-container > div:first-child p.font-bold',
    '.question-container p.font-bold',
    '#code-kata-problem-meta-container h1',
    '#code-kata-problem-meta-container h2',
    '.question-container h1',
    '.question-container h2',
  ];

  for (const sel of candidates) {
    const el = container.querySelector(sel) ?? container.ownerDocument.querySelector(sel);
    const text = cleanText(el?.textContent ?? '');
    if (text && !/^(problem|hints|submissions|codekata)$/i.test(text)) {
      return text;
    }
  }

  const slug = extractSlugFromUrl(url);
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function parseGuviProblemFromDocument(
  doc: Document,
  url: string,
  detectedLanguage: SupportedLanguage | null
): ExtractedProblem | null {
  const root =
    doc.querySelector('#code-kata-problem-meta-container') ??
    doc.querySelector('.code-kata-question-desc') ??
    doc.querySelector('.question-container');

  if (!root) {
    return null;
  }

  const marked =
    root.querySelector('.questionsMarked') ??
    root.querySelector('.codekataQuestion') ??
    doc.querySelector('.questionsMarked');

  if (!marked) {
    return null;
  }

  // Clone and replace <br> with newlines to preserve exact line breaks in statements and sample inputs
  const clone = marked.cloneNode(true) as HTMLElement;
  for (const br of clone.querySelectorAll('br')) {
    br.replaceWith('\n');
  }
  for (const block of clone.querySelectorAll('p, li, div, pre')) {
    block.append('\n');
  }

  const rawBody = cleanText(clone.textContent ?? '');
  if (!rawBody) {
    return null;
  }

  const sections = splitMarkedSections(rawBody);
  const title = extractTitle(root, url);

  const difficultyEl = root.querySelector(
    '.question-status span.easy, .question-status span.medium, .question-status span.hard, .question-status span'
  );
  const difficulty = cleanText(difficultyEl?.textContent ?? '') || undefined;

  const statement = cleanText(sections.statement.join('\n')) || rawBody;
  const inputFormat = cleanText(sections.inputFormat.join('\n'));
  const outputFormat = cleanText(sections.outputFormat.join('\n'));
  const constraints = sections.constraints
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const examples = buildExamples(sections.sampleInputs, sections.sampleOutputs, sections.explanations);

  const warnings: string[] = [];
  if (constraints.length === 0) {
    warnings.push('No explicit Constraints section was found on this problem.');
  }
  if (examples.length === 0) {
    warnings.push('No Sample Input / Sample Output blocks were detected.');
  }

  const slug = extractSlugFromUrl(url);
  return {
    id: `guvi-${slug}`,
    sourceUrl: url,
    platform: 'GUVI CodeKata',
    title,
    statement,
    inputFormat,
    outputFormat,
    constraints,
    examples,
    sampleTestCases: examples,
    detectedLanguage,
    difficulty,
    extractedAt: Date.now(),
    extractionWarnings: warnings,
  };
}
