import { describe, expect, it } from 'vitest';
import { checkConstraintCompatibility, estimateStaticComplexity } from '@/coding/complexity-analyzer';
import { CodePilotError, formatUserFriendlyError, serializeError } from '@/shared/errors';
import { isValidExtensionMessage } from '@/shared/validators';

describe('Complexity Analyzer, Error Handling, and Message Validation', () => {
  it('estimates loop nesting complexity and detects constraint risks', () => {
    const nestedPython = `
for i in range(n):
    for j in range(n):
        total += i + j
`;
    const est = estimateStaticComplexity(nestedPython, 'Python');
    expect(est.estimatedTime).toBe('O(n^2)');

    const warning = checkConstraintCompatibility(
      {
        id: '1',
        sourceUrl: '',
        platform: 'GUVI',
        title: 'Test',
        statement: 'Large N',
        inputFormat: '',
        outputFormat: '',
        constraints: ['1 <= N <= 100000'],
        examples: [],
        sampleTestCases: [],
        detectedLanguage: 'Python',
        extractedAt: 0,
        extractionWarnings: [],
      },
      est.estimatedTime
    );
    expect(warning).toMatch(/may time out/i);
  });

  it('serializes and formats user-friendly errors cleanly', () => {
    const err = new CodePilotError('AI', 'LOCAL_SERVER_UNAVAILABLE', 'Connection refused');
    const serialized = serializeError(err);
    expect(serialized.category).toBe('AI');
    expect(formatUserFriendlyError(serialized)).toContain('LM Studio');
  });

  it('validates typed extension messages', () => {
    expect(isValidExtensionMessage({ type: 'READ_PROBLEM' })).toBe(true);
    expect(isValidExtensionMessage({ type: 'UNKNOWN_EVENT' })).toBe(false);
    expect(isValidExtensionMessage(null)).toBe(false);
  });
});
