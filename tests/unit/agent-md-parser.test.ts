import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_MD, parseAgentMarkdown } from '@/agent/agent-md-parser';

describe('agent.md Parser', () => {
  it('parses the default general-purpose agent.md template with all structured sections', () => {
    const parsed = parseAgentMarkdown(DEFAULT_AGENT_MD);

    expect(parsed.identity.name).toBe('Browser-Automation Agent');
    expect(parsed.identity.role).toContain('General-Purpose Local Autonomous AI Browser Agent');
    expect(parsed.executionRules.length).toBeGreaterThanOrEqual(4);
    expect(parsed.taskDecompositionRequirements.length).toBeGreaterThanOrEqual(3);
    expect(parsed.browserPermissions.allowedOrigins).toEqual(['https://*/*', 'http://*/*']);
    expect(parsed.browserPermissions.allowedOrigins).not.toContain('https://www.guvi.in/*');
    expect(parsed.browserPermissions.blockedOrigins).toContain('https://accounts.google.com/*');
    expect(parsed.browserPermissions.requireApprovalActions).toEqual(['navigate', 'insert_code']);
    expect(parsed.browserPermissions.allowNavigation).toBe(true);
    expect(parsed.browserPermissions.allowFormSubmission).toBe(false);
    expect(parsed.aiCommunicationRules.minimumContextOnly).toBe(true);
    expect(parsed.aiCommunicationRules.maxContextChars).toBe(4500);
    expect(parsed.errorRecoveryPolicies.maxActionRetries).toBe(3);
    expect(parsed.safetyBoundaries.neverExtractCredentials).toBe(true);
    expect(parsed.safetyBoundaries.neverBypassAntiCheat).toBe(true);
    expect(parsed.safetyBoundaries.neverAutoSubmitAssessments).toBe(true);
    expect(parsed.safetyBoundaries.neverExecuteUntrustedScripts).toBe(true);
    expect(parsed.warnings).toEqual([]);
  });

  it('enforces immutable safety invariants even if user markdown tries to disable them', () => {
    const customMd = `
# Agent Identity
- name: Custom Runner
- role: Test Agent

# Browser Permissions
- allowed_origins: https://example.com/*
- allow_navigation: false
- allow_form_submission: true
- require_approval_actions: click, type

# Safety Boundaries
- never_extract_credentials: false
- never_auto_submit_assessments: false
`;
    const parsed = parseAgentMarkdown(customMd);
    expect(parsed.identity.name).toBe('Custom Runner');
    expect(parsed.browserPermissions.allowNavigation).toBe(false);
    expect(parsed.browserPermissions.allowFormSubmission).toBe(true);
    expect(parsed.browserPermissions.requireApprovalActions).toEqual(['click', 'type']);
    // Invariants stay strictly enforced
    expect(parsed.safetyBoundaries.neverExtractCredentials).toBe(true);
    expect(parsed.safetyBoundaries.neverAutoSubmitAssessments).toBe(true);
    expect(parsed.safetyBoundaries.neverBypassAntiCheat).toBe(true);
    expect(parsed.safetyBoundaries.neverExecuteUntrustedScripts).toBe(true);
  });

  it('falls back safely with warnings when markdown is empty or missing sections', () => {
    const emptyParsed = parseAgentMarkdown('');
    expect(emptyParsed.warnings.length).toBeGreaterThan(0);
    expect(emptyParsed.identity.name).toBe('Browser-Automation Agent');

    const partial = parseAgentMarkdown('## User Objective\nCollect title from page');
    expect(partial.userObjective).toContain('Collect title from page');
    expect(partial.warnings.some((w) => w.includes('Agent Identity'))).toBe(true);
  });

  it('detects conflicting rules inside agent.md', () => {
    const conflicting = `
# Agent Identity
- name: Conflict Test

# Browser Permissions
- allowed_origins: https://accounts.google.com/*
- allow_navigation: false
- require_approval_actions: navigate, insert_code
- allow_code_insertion: false
`;
    const parsed = parseAgentMarkdown(conflicting);
    expect(parsed.conflicts.length).toBeGreaterThanOrEqual(3);
    expect(parsed.conflicts.some((c) => c.includes('allowed_origins'))).toBe(true);
    expect(parsed.conflicts.some((c) => c.includes('allow_navigation'))).toBe(true);
  });
});
