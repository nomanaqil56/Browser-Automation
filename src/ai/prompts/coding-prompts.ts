import type { ChatCompletionMessage } from '@/ai/provider-interface';
import { getLanguageConfig } from '@/coding/language-config';
import type { ExtractedProblem, SupportedLanguage } from '@/shared/types';

function formatProblemBlock(problem: ExtractedProblem): string {
  const parts: string[] = [];
  parts.push(`Platform: ${problem.platform}`);
  parts.push(`Title: ${problem.title}`);
  if (problem.difficulty) parts.push(`Difficulty: ${problem.difficulty}`);
  parts.push(`Problem Statement:\n${problem.statement}`);
  if (problem.inputFormat) parts.push(`Input Format:\n${problem.inputFormat}`);
  if (problem.outputFormat) parts.push(`Output Format:\n${problem.outputFormat}`);
  if (problem.constraints.length > 0) {
    parts.push(`Constraints:\n${problem.constraints.map((c) => `- ${c}`).join('\n')}`);
  }
  if (problem.examples.length > 0) {
    const examplesStr = problem.examples
      .map(
        (ex, i) =>
          `Example ${i + 1}:\nInput:\n${ex.input}\nOutput:\n${ex.output}${
            ex.explanation ? `\nExplanation: ${ex.explanation}` : ''
          }`
      )
      .join('\n\n');
    parts.push(examplesStr);
  }
  if (problem.sampleTestCases.length > 0) {
    const tcStr = problem.sampleTestCases
      .map((tc, i) => `Sample Test Case ${i + 1}:\nInput:\n${tc.input}\nExpected Output:\n${tc.output}`)
      .join('\n\n');
    parts.push(tcStr);
  }
  return parts.join('\n\n');
}

export function buildSolutionMessages(
  problem: ExtractedProblem,
  language: SupportedLanguage,
  extraInstructions?: string
): ChatCompletionMessage[] {
  const langConfig = getLanguageConfig(language);

  const systemPrompt = [
    'You are CodePilot AI, an expert algorithms and competitive programming engineer.',
    `Generate a clean, complete, compilable solution in ${language}.`,
    `Language runtime notes: ${langConfig.ioGuidance}`,
    'Rules:',
    '1. Carefully respect the exact input/output format described in the problem. Do NOT assume standard input if the problem specifies a function signature or starter scaffold.',
    '2. Choose an optimal algorithm and data structure for the constraints.',
    '3. Handle edge cases (empty/minimum inputs, negative numbers, duplicates, overflow, whitespace).',
    '4. Avoid unnecessary third-party libraries; use only standard library features.',
    '5. Keep code clean without verbose commentary inside the source code.',
    '6. Respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    `  "language": "${language}",`,
    '  "approach": "Concise explanation of the algorithm and why it satisfies the constraints",',
    '  "code": "Complete runnable source code as a single JSON string",',
    '  "timeComplexity": "Big-O time complexity (e.g., O(n))",',
    '  "spaceComplexity": "Big-O space complexity (e.g., O(1))",',
    '  "edgeCases": ["edge case 1", "edge case 2"],',
    '  "notes": ["important implementation or I/O note"]',
    '}',
  ].join('\n');

  const userLines = [
    formatProblemBlock(problem),
    `\nTarget Language: ${language}`,
    extraInstructions ? `\nAdditional User Notes:\n${extraInstructions}` : '',
    '\nReturn strictly the JSON object.',
  ].filter(Boolean);

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userLines.join('\n') },
  ];
}

export function buildExplanationMessages(params: {
  code: string;
  language: SupportedLanguage;
  problem?: ExtractedProblem | null;
  includeEdgeCases?: boolean;
}): ChatCompletionMessage[] {
  const systemPrompt = [
    'You are CodePilot AI, a patient computer science mentor.',
    'Explain the provided code clearly for a developer/student.',
    'Respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    '  "summary": "Beginner-friendly high-level overview of what the code does",',
    '  "algorithmWalkthrough": ["Step 1...", "Step 2..."],',
    '  "importantVariables": [{"name": "varName", "purpose": "what it tracks"}],',
    '  "functions": [{"name": "funcName", "purpose": "what it does"}],',
    '  "timeComplexity": "O(...)",',
    '  "spaceComplexity": "O(...)"',
    '}',
  ].join('\n');

  const userParts: string[] = [];
  if (params.problem) {
    userParts.push(`Problem Context:\n${formatProblemBlock(params.problem)}`);
  }
  userParts.push(`Language: ${params.language}`);
  userParts.push(`Code:\n\`\`\`${getLanguageConfig(params.language).monacoId}\n${params.code}\n\`\`\``);
  if (params.includeEdgeCases) {
    userParts.push('Include relevant boundary behavior in the walkthrough.');
  }
  userParts.push('Return strictly the JSON object.');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userParts.join('\n\n') },
  ];
}

export function buildDebugMessages(params: {
  code: string;
  language: SupportedLanguage;
  problem?: ExtractedProblem | null;
  compilerOutput?: string;
  runtimeErrors?: string;
  expectedOutput?: string;
  actualOutput?: string;
}): ChatCompletionMessage[] {
  const systemPrompt = [
    'You are CodePilot AI, a senior debugging engineer.',
    'Analyze the code, error messages, and expected vs actual behavior to identify the root cause.',
    'Check for syntax errors, type errors, logical errors, input/output parsing issues, boundary conditions, and performance bottlenecks.',
    'Respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    '  "errorType": "syntax | type | logic | input_handling | boundary | performance | unknown",',
    '  "errorExplanation": "Clear explanation of what went wrong",',
    '  "rootCause": "Exact root cause in the code",',
    '  "correctedCode": "Full corrected source code",',
    '  "changesExplanation": ["Change 1...", "Change 2..."]',
    '}',
  ].join('\n');

  const userParts: string[] = [];
  if (params.problem) {
    userParts.push(`Problem Context:\n${formatProblemBlock(params.problem)}`);
  }
  userParts.push(`Language: ${params.language}`);
  userParts.push(`Current Code:\n\`\`\`${getLanguageConfig(params.language).monacoId}\n${params.code}\n\`\`\``);
  if (params.compilerOutput?.trim()) {
    userParts.push(`Compiler Output:\n${params.compilerOutput.trim()}`);
  }
  if (params.runtimeErrors?.trim()) {
    userParts.push(`Runtime Errors:\n${params.runtimeErrors.trim()}`);
  }
  if (params.expectedOutput?.trim()) {
    userParts.push(`Expected Output:\n${params.expectedOutput.trim()}`);
  }
  if (params.actualOutput?.trim()) {
    userParts.push(`Actual Output:\n${params.actualOutput.trim()}`);
  }
  userParts.push('Return strictly the JSON object.');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userParts.join('\n\n') },
  ];
}

export function buildChatMessages(params: {
  userPrompt: string;
  language: SupportedLanguage;
  problem?: ExtractedProblem | null;
  workspaceCode?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): ChatCompletionMessage[] {
  const systemParts = [
    'You are CodePilot AI, an intelligent coding companion inside the user browser side panel.',
    'Be concise, accurate, and helpful. Never fabricate test execution outcomes.',
    `Active programming language: ${params.language}.`,
  ];

  if (params.problem) {
    systemParts.push(`Active Problem Context:\n${formatProblemBlock(params.problem)}`);
  }
  if (params.workspaceCode?.trim()) {
    systemParts.push(
      `Current Workspace Code (${params.language}):\n\`\`\`${getLanguageConfig(params.language).monacoId}\n${params.workspaceCode.trim()}\n\`\`\``
    );
  }

  const messages: ChatCompletionMessage[] = [{ role: 'system', content: systemParts.join('\n\n') }];
  if (params.history && params.history.length > 0) {
    for (const msg of params.history.slice(-12)) {
      messages.push({ role: msg.role, content: msg.content });
    }
  }
  messages.push({ role: 'user', content: params.userPrompt });
  return messages;
}
