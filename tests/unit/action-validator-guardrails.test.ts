import { describe, expect, it } from 'vitest';
import { matchesOriginPattern, validateActionPolicy } from '@/agent/action-validator';
import { DEFAULT_AGENT_MD, parseAgentMarkdown } from '@/agent/agent-md-parser';
import { buildRecoveryPlan } from '@/agent/recovery-engine';
import { checkExecutionLimits, computeActionFingerprint, detectActionLoop } from '@/agent/safety-guardrails';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type { AutonomousSessionState, PageObservation } from '@/shared/types';

const sampleObservation: PageObservation = {
  tabId: 10,
  url: 'https://www.guvi.in/code-kata/odd-or-even-sum/',
  title: 'GUVI CodeKata',
  origin: 'https://www.guvi.in',
  timestamp: Date.now(),
  visibleTextSummary: 'Sample problem text',
  headings: ['Odd or Even Sum'],
  interactiveElements: [],
  alertsOrErrors: [],
  platform: 'guvi',
  isAssessmentRestricted: false,
  assessmentIndicators: [],
  domSignature: 'abc123',
};

describe('Action Validator, Safety Guardrails & Error Recovery', () => {
  it('blocks navigation to restricted/blocked origins and rejects arbitrary unknown actions', () => {
    const instructions = parseAgentMarkdown(DEFAULT_AGENT_MD);

    expect(() =>
      validateActionPolicy({
        rawAction: {
          taskId: 't1',
          type: 'execute_js',
          rationale: 'unsafe',
          expectedOutcome: 'none',
        },
        fallbackTaskId: 't1',
        currentObservation: sampleObservation,
        instructions,
        settings: DEFAULT_SETTINGS,
      })
    ).toThrow(/unsupported or unsafe/i);

    expect(() =>
      validateActionPolicy({
        rawAction: {
          taskId: 't1',
          type: 'navigate',
          url: 'https://accounts.google.com/ServiceLogin',
          rationale: 'blocked',
          expectedOutcome: 'none',
        },
        fallbackTaskId: 't1',
        currentObservation: sampleObservation,
        instructions,
        settings: DEFAULT_SETTINGS,
      })
    ).toThrow(/blocked/i);
  });

  it('requires approval for insert_code and blocks auto-submit on GUVI / restricted assessments', () => {
    const instructions = parseAgentMarkdown(DEFAULT_AGENT_MD);

    const codeDecision = validateActionPolicy({
      rawAction: {
        taskId: 't1',
        type: 'insert_code',
        code: 'print(1)',
        language: 'Python',
        rationale: 'insert code',
        expectedOutcome: 'editor updated',
      },
      fallbackTaskId: 't1',
      currentObservation: sampleObservation,
      instructions,
      settings: DEFAULT_SETTINGS,
    });
    expect(codeDecision.requiresApproval).toBe(true);

    // Clicking GUVI final submit must be blocked
    expect(() =>
      validateActionPolicy({
        rawAction: {
          taskId: 't2',
          type: 'click',
          target: { text: 'Submit' },
          rationale: 'submit answer',
          expectedOutcome: 'submitted',
        },
        fallbackTaskId: 't2',
        currentObservation: sampleObservation,
        instructions,
        settings: DEFAULT_SETTINGS,
      })
    ).toThrow(/user-controlled|prohibited/i);

    // Restricted assessment blocks insert_code completely
    expect(() =>
      validateActionPolicy({
        rawAction: {
          taskId: 't3',
          type: 'insert_code',
          code: 'print(1)',
          language: 'Python',
          rationale: 'insert',
          expectedOutcome: 'none',
        },
        fallbackTaskId: 't3',
        currentObservation: { ...sampleObservation, isAssessmentRestricted: true },
        instructions,
        settings: DEFAULT_SETTINGS,
      })
    ).toThrow(/assessment/i);
  });

  it('detects repeated action loops and oscillation loops, and enforces limits', () => {
    const action = {
      actionId: 'a1',
      taskId: 't1',
      type: 'click' as const,
      target: { text: 'Run' },
      rationale: 'run code',
      expectedOutcome: 'output shown',
    };
    const fp = computeActionFingerprint(action, 'https://example.com');
    const repeated = [1, 2, 3].map((i) => ({
      taskId: 't1',
      actionType: 'click' as const,
      fingerprint: fp,
      url: 'https://example.com',
      ok: true,
      timestamp: i * 1000,
    }));
    expect(detectActionLoop(repeated, 8, 3).detected).toBe(true);

    const oscillating = [
      { taskId: 't1', actionType: 'click' as const, fingerprint: 'A', url: 'u', ok: true, timestamp: 1 },
      { taskId: 't1', actionType: 'scroll' as const, fingerprint: 'B', url: 'u', ok: true, timestamp: 2 },
      { taskId: 't1', actionType: 'click' as const, fingerprint: 'A', url: 'u', ok: true, timestamp: 3 },
      { taskId: 't1', actionType: 'scroll' as const, fingerprint: 'B', url: 'u', ok: true, timestamp: 4 },
      { taskId: 't1', actionType: 'click' as const, fingerprint: 'A', url: 'u', ok: true, timestamp: 5 },
      { taskId: 't1', actionType: 'scroll' as const, fingerprint: 'B', url: 'u', ok: true, timestamp: 6 },
    ];
    expect(detectActionLoop(oscillating, 8, 4).detected).toBe(true);

    const state = {
      totalActionsExecuted: 35,
      totalGeminiRequests: 5,
      startedAt: Date.now(),
    } as AutonomousSessionState;
    expect(checkExecutionLimits(state, DEFAULT_SETTINGS.agent).exceeded).toBe(true);
  });

  it('classifies errors and builds targeted recovery plans', () => {
    const instructions = parseAgentMarkdown(DEFAULT_AGENT_MD);

    const notFound = buildRecoveryPlan({
      err: new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Button missing'),
      attemptCount: 1,
      instructions,
    });
    expect(notFound.recoverable).toBe(true);
    expect(notFound.shouldEscalateToUser).toBe(false);
    expect(notFound.feedbackForReasoning).toContain('semantic locator');

    const exhausted = buildRecoveryPlan({
      err: new CodePilotError('BROWSER', 'ELEMENT_NOT_FOUND', 'Button missing'),
      attemptCount: 3,
      instructions,
    });
    expect(exhausted.recoverable).toBe(false);
    expect(exhausted.shouldEscalateToUser).toBe(true);

    const authErr = buildRecoveryPlan({
      err: new CodePilotError('GEMINI', 'GEMINI_AUTH_EXPIRED', 'Sign in expired'),
      attemptCount: 1,
      instructions,
    });
    expect(authErr.recoverable).toBe(false);
    expect(authErr.shouldEscalateToUser).toBe(true);
  });

  it('matches scheme wildcards, subdomain wildcards, and exact origin prefixes accurately', () => {
    expect(matchesOriginPattern('https://en.wikipedia.org/wiki/AI', 'https://*/*')).toBe(true);
    expect(matchesOriginPattern('http://localhost:3000/app', 'https://*/*')).toBe(false);
    expect(matchesOriginPattern('http://localhost:3000/app', 'http://*/*')).toBe(true);
    expect(matchesOriginPattern('https://docs.python.org/3/', 'https://*.python.org/*')).toBe(true);
    expect(matchesOriginPattern('https://evilpython.org/', 'https://*.python.org/*')).toBe(false);
  });
});
