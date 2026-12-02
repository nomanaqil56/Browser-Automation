import type { ExtractedProblem, SupportedLanguage } from '@/shared/types';

export interface StaticComplexityEstimate {
  estimatedTime: string;
  estimatedSpace: string;
  confidence: 'low' | 'medium';
  observations: string[];
}

export function estimateStaticComplexity(
  code: string,
  language: SupportedLanguage
): StaticComplexityEstimate {
  const lines = code.split(/\r?\n/);
  const observations: string[] = [];

  let maxLoopDepth = 0;
  let currentDepth = 0;
  const braceBased = language !== 'Python';

  if (braceBased) {
    const loopStack: number[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//')) continue;
      if (/\b(for|while)\s*\(/.test(line)) {
        currentDepth++;
        maxLoopDepth = Math.max(maxLoopDepth, currentDepth);
        loopStack.push(1);
      } else if (line.includes('{') && loopStack.length > 0 && !/\b(for|while)\s*\(/.test(line)) {
        loopStack.push(0);
      }
      const closeCount = (line.match(/\}/g) || []).length;
      for (let i = 0; i < closeCount; i++) {
        const popped = loopStack.pop();
        if (popped === 1) currentDepth = Math.max(0, currentDepth - 1);
      }
    }
  } else {
    const indentStack: Array<{ indent: number; isLoop: boolean }> = [];
    for (const rawLine of lines) {
      if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
      const indent = rawLine.search(/\S/);
      while (indentStack.length > 0 && (indentStack[indentStack.length - 1]?.indent ?? 0) >= indent) {
        const popped = indentStack.pop();
        if (popped?.isLoop) currentDepth = Math.max(0, currentDepth - 1);
      }
      const isLoop = /^\s*(for|while)\b/.test(rawLine);
      if (isLoop) {
        currentDepth++;
        maxLoopDepth = Math.max(maxLoopDepth, currentDepth);
      }
      indentStack.push({ indent, isLoop });
    }
  }

  const hasSort = /\b(sort|sorted|Arrays\.sort|std::sort|qsort)\b/.test(code);
  const allocatesCollection = /\b(new\s+\w+\[|vector<|ArrayList|HashMap|dict\(|set\(|new\s+Map|new\s+Set|\[\s*\]|\{\s*\})\b/.test(
    code
  );

  let estimatedTime = 'O(1)';
  if (maxLoopDepth >= 3) {
    estimatedTime = `O(n^${maxLoopDepth})`;
    observations.push(`Detected ${maxLoopDepth} nested loop levels.`);
  } else if (maxLoopDepth === 2) {
    estimatedTime = 'O(n^2)';
    observations.push('Detected 2 nested loop levels.');
  } else if (hasSort) {
    estimatedTime = 'O(n log n)';
    observations.push('Detected sorting call combined with linear pass.');
  } else if (maxLoopDepth === 1) {
    estimatedTime = 'O(n)';
    observations.push('Detected single-level iteration.');
  } else {
    observations.push('No iterative loops detected.');
  }

  const estimatedSpace = allocatesCollection ? 'O(n)' : 'O(1)';
  if (allocatesCollection) {
    observations.push('Detected dynamic collection or array allocation.');
  }

  return {
    estimatedTime,
    estimatedSpace,
    confidence: 'low',
    observations,
  };
}

export function checkConstraintCompatibility(
  problem: ExtractedProblem | null | undefined,
  estimatedTime: string
): string | null {
  if (!problem || problem.constraints.length === 0) return null;
  const joined = problem.constraints.join(' ');
  const largeN = /\b10\^([5-9])|100000|1000000\b/.test(joined);
  if (largeN && /n\^2|n\^3/.test(estimatedTime)) {
    return `Warning: Constraints mention large inputs (${joined.slice(0, 80)}), where ${estimatedTime} may time out.`;
  }
  return null;
}
