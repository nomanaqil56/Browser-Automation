import { describe, expect, it } from 'vitest';
import {
  extractJsonFromText,
  parseDebugResponse,
  parseExplanationResponse,
  parseSolutionResponse,
  stripReasoningTags,
} from '@/ai/response-parser';

describe('AI Response Parser & Recovery', () => {
  it('strips <think> reasoning tags before parsing JSON', () => {
    const raw = `<think>Let me analyze the time complexity carefully...</think>
    {
      "language": "Python",
      "approach": "Use modulo operator on sum.",
      "code": "n, m = map(int, input().split())\\nprint('odd' if (n + m) % 2 else 'even')",
      "timeComplexity": "O(1)",
      "spaceComplexity": "O(1)",
      "edgeCases": ["Negative integers", "Zero sum"],
      "notes": ["Reads space-separated stdin"]
    }`;

    expect(stripReasoningTags(raw)).not.toContain('<think>');
    const parsed = parseSolutionResponse(raw, 'Python');
    expect(parsed.language).toBe('Python');
    expect(parsed.timeComplexity).toBe('O(1)');
    expect(parsed.edgeCases).toHaveLength(2);
    expect(parsed.recoveredFromPartial).toBeUndefined();
  });

  it('extracts JSON wrapped in markdown fences and surrounding prose', () => {
    const raw = `Here is your solution:\n\`\`\`json\n{"language":"C++","approach":"Hash map","code":"#include <iostream>\\nint main(){return 0;}","timeComplexity":"O(n)","spaceComplexity":"O(n)","edgeCases":[],"notes":[]}\n\`\`\`\nHope this helps!`;
    const json = extractJsonFromText(raw) as Record<string, unknown>;
    expect(json.language).toBe('C++');
    const solution = parseSolutionResponse(raw, 'C++');
    expect(solution.code).toContain('#include <iostream>');
  });

  it('recovers code blocks in controlled fallback when model ignores JSON schema', () => {
    const raw = `Approach: Iterate over characters from both ends.\nTime Complexity: O(n)\nSpace Complexity: O(1)\n\`\`\`python\ns = input().strip()\nprint("yes" if s == s[::-1] else "no")\n\`\`\``;
    const solution = parseSolutionResponse(raw, 'Python');
    expect(solution.recoveredFromPartial).toBe(true);
    expect(solution.code).toContain('s == s[::-1]');
    expect(solution.timeComplexity).toBe('O(n)');
    expect(solution.spaceComplexity).toBe('O(1)');
  });

  it('throws INVALID_AI_RESPONSE when neither JSON nor code block is present', () => {
    expect(() => parseSolutionResponse('Sorry, I cannot help with that.', 'Java')).toThrow(
      /Could not parse structured solution JSON/
    );
  });

  it('parses structured explanation and debug responses cleanly', () => {
    const expRaw = JSON.stringify({
      summary: 'Checks if sum of two integers is odd or even.',
      algorithmWalkthrough: ['Read N and M', 'Compute (N + M) % 2'],
      importantVariables: [{ name: 'n', purpose: 'First integer' }],
      functions: [],
      timeComplexity: 'O(1)',
      spaceComplexity: 'O(1)',
    });
    const exp = parseExplanationResponse(expRaw);
    expect(exp.algorithmWalkthrough).toHaveLength(2);

    const dbgRaw = JSON.stringify({
      errorType: 'input_handling',
      errorExplanation: 'Input read as single string instead of two integers.',
      rootCause: 'Missing split() call.',
      correctedCode: 'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
      changesExplanation: ['Split stdin line before converting to int.'],
    });
    const dbg = parseDebugResponse(dbgRaw);
    expect(dbg.errorType).toBe('input_handling');
    expect(dbg.correctedCode).toContain('input().split()');
  });
});
