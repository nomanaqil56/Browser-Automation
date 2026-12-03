import { isRestrictedBrowserUrl } from '@/background/permissions';
import { CodePilotError } from '@/shared/errors';
import type {
  ActionCategory,
  AgentInstructions,
  BrowserActionType,
  ExtensionSettings,
  PageObservation,
  ProposedAction,
} from '@/shared/types';
import { isValidHttpUrl, validateProposedAction } from '@/shared/validators';

export function classifyActionCategory(
  action: ProposedAction,
  observation?: PageObservation | null
): ActionCategory {
  if (observation?.isAssessmentRestricted && (action.type === 'insert_code' || action.type === 'press_key')) {
    return 'prohibited';
  }
  if (
    action.type === 'read_page' ||
    action.type === 'inspect_elements' ||
    action.type === 'wait_for_element' ||
    action.type === 'wait_for_navigation' ||
    action.type === 'read_editor' ||
    action.type === 'read_output' ||
    action.type === 'capture_screenshot' ||
    action.type === 'switch_tab' ||
    action.type === 'complete_task' ||
    action.type === 'replan'
  ) {
    return 'read_only';
  }
  if (action.type === 'close_tab' || looksLikeFormOrAuthSubmission(action) || looksLikeAssessmentSubmit(action)) {
    return 'irreversible';
  }
  if (
    action.type === 'insert_code' ||
    action.type === 'navigate' ||
    action.type === 'open_tab' ||
    action.requiresApproval === true
  ) {
    return 'sensitive';
  }
  return 'reversible';
}

export interface ActionValidationDecision {
  valid: true;
  action: ProposedAction;
  requiresApproval: boolean;
  approvalReason?: string;
}

export function isUrlExplicitlyRequestedByObjective(
  targetUrl: string,
  objective?: string
): boolean {
  if (!objective || !objective.trim()) return false;
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const lowerObj = objective.toLowerCase();
    if (lowerObj.includes(parsed.origin.toLowerCase()) || lowerObj.includes(host)) {
      return true;
    }
    const primaryLabel = host.split('.')[0] ?? '';
    if (primaryLabel.length >= 3 && new RegExp(`\\b${primaryLabel}\\b`, 'i').test(lowerObj)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function matchesOriginPattern(url: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  if (trimmed === '*://*/*') return /^https?:\/\//i.test(url);
  if (trimmed === 'https://*/*') return /^https:\/\//i.test(url);
  if (trimmed === 'http://*/*') return /^http:\/\//i.test(url);

  // Support wildcard subdomain patterns like https://*.example.com/*
  const wildcardSubdomain = trimmed.match(/^(https?):\/\/\*\.([^/*]+)(\/.*)?$/i);
  if (wildcardSubdomain) {
    try {
      const parsed = new URL(url);
      const scheme = `${wildcardSubdomain[1]!.toLowerCase()}:`;
      const baseHost = wildcardSubdomain[2]!.toLowerCase();
      return (
        parsed.protocol.toLowerCase() === scheme &&
        (parsed.hostname.toLowerCase() === baseHost ||
          parsed.hostname.toLowerCase().endsWith(`.${baseHost}`))
      );
    } catch {
      return false;
    }
  }

  if (trimmed.endsWith('/*')) {
    const prefix = trimmed.slice(0, -1);
    return url.toLowerCase().startsWith(prefix.toLowerCase());
  }
  if (trimmed.endsWith('*')) {
    const prefix = trimmed.slice(0, -1);
    return url.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return url.toLowerCase().startsWith(trimmed.toLowerCase());
}

function isOriginBlocked(url: string, blockedPatterns: string[]): boolean {
  if (isRestrictedBrowserUrl(url)) return true;
  return blockedPatterns.some((pattern) => matchesOriginPattern(url, pattern));
}

function isOriginAllowedByInstructions(url: string, allowedPatterns: string[]): boolean {
  if (allowedPatterns.length === 0) return true;
  return allowedPatterns.some((pattern) => matchesOriginPattern(url, pattern));
}

function looksLikeFormOrAuthSubmission(action: ProposedAction): boolean {
  if (action.type !== 'click' || !action.target) return false;
  const descriptor = [
    action.target.accessibleName ?? '',
    action.target.label ?? '',
    action.target.text ?? '',
    action.target.selector ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return /\b(submit|finish|complete order|checkout|pay|purchase|delete|remove account|send email|post|publish|confirm)\b/i.test(
    descriptor
  );
}

function looksLikeAssessmentSubmit(action: ProposedAction): boolean {
  if (action.type !== 'click' || !action.target) return false;
  const descriptor = [
    action.target.accessibleName ?? '',
    action.target.label ?? '',
    action.target.text ?? '',
    action.target.selector ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return /\b(submit|finish test|end assessment|submit quiz|submit solution|submit code)\b/i.test(
    descriptor
  );
}

export function validateActionPolicy(params: {
  rawAction: unknown;
  fallbackTaskId: string;
  currentObservation: PageObservation | null;
  instructions: AgentInstructions;
  settings: ExtensionSettings;
  objective?: string;
}): ActionValidationDecision {
  const action = validateProposedAction(params.rawAction, params.fallbackTaskId);
  const { currentObservation, instructions, settings } = params;

  const isUnselectedPlaceholder =
    currentObservation?.tabId === 0 &&
    currentObservation.url === 'about:blank' &&
    currentObservation.domSignature === 'empty-no-tab';
  const placeholderAllowedActions = new Set<BrowserActionType>([
    'open_tab',
    'switch_tab',
    'replan',
    'complete_task',
    'ask_user',
    'fail_task',
  ]);

  // Never interact with blocked origins (chrome://, accounts.google.com, etc.),
  // while permitting opening a clean http(s) tab when no controllable tab is selected yet.
  if (currentObservation?.url && isOriginBlocked(currentObservation.url, instructions.browserPermissions.blockedOrigins)) {
    if (!isUnselectedPlaceholder || !placeholderAllowedActions.has(action.type)) {
      throw new CodePilotError(
        'AGENT',
        'ORIGIN_BLOCKED',
        `Current page origin (${currentObservation.url}) is blocked by safety rules.`
      );
    }
  }

  let requiresApproval = action.requiresApproval === true;
  const reasons: string[] = [];

  if (action.type === 'navigate' || action.type === 'open_tab') {
    if (!instructions.browserPermissions.allowNavigation) {
      throw new CodePilotError(
        'AGENT',
        'ACTION_REJECTED',
        'Navigation is disabled in agent.md Browser Permissions.'
      );
    }
    if (!action.url || !isValidHttpUrl(action.url)) {
      throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Invalid navigation URL proposed.');
    }
    if (isOriginBlocked(action.url, instructions.browserPermissions.blockedOrigins)) {
      throw new CodePilotError(
        'AGENT',
        'ORIGIN_BLOCKED',
        `Target URL "${action.url}" is blocked by agent.md safety rules.`
      );
    }

    const sameOriginAsCurrent =
      currentObservation?.origin &&
      new URL(action.url).origin === currentObservation.origin;
    const listedInAgentAllowed = isOriginAllowedByInstructions(
      action.url,
      instructions.browserPermissions.allowedOrigins
    );

    const requestedByUser = isUrlExplicitlyRequestedByObjective(action.url, params.objective);
    const requiresDefaultNavApproval =
      (instructions.browserPermissions.requireApprovalActions.includes(action.type) ||
        instructions.browserPermissions.requireApprovalActions.includes('navigate')) &&
      !requestedByUser;

    if (
      settings.agent.requireApprovalForNavigation ||
      requiresDefaultNavApproval ||
      (!sameOriginAsCurrent && !listedInAgentAllowed)
    ) {
      requiresApproval = true;
      reasons.push(
        listedInAgentAllowed
          ? `${action.type === 'open_tab' ? 'Opening tab to' : 'Navigation to'} ${action.url} requires confirmation.`
          : `${action.type === 'open_tab' ? 'Opening tab to' : 'Navigation to'} unconfigured origin (${new URL(action.url).origin}) requires explicit approval.`
      );
    }
  }

  if (action.type === 'insert_code') {
    if (!instructions.browserPermissions.allowCodeInsertion) {
      throw new CodePilotError(
        'AGENT',
        'ACTION_REJECTED',
        'Code insertion is disabled in agent.md Browser Permissions.'
      );
    }
    if (currentObservation?.isAssessmentRestricted) {
      throw new CodePilotError(
        'AGENT',
        'ASSESSMENT_RESTRICTED',
        'Target page appears to be a restricted or proctored assessment; code insertion is blocked.'
      );
    }
    if (
      settings.agent.requireApprovalForCodeInsertion ||
      instructions.browserPermissions.requireApprovalActions.includes('insert_code')
    ) {
      requiresApproval = true;
      reasons.push('Inserting AI-generated code into a webpage editor requires user approval.');
    }
  }

  if (action.type === 'click') {
    if (currentObservation?.isAssessmentRestricted && looksLikeAssessmentSubmit(action)) {
      throw new CodePilotError(
        'AGENT',
        'ASSESSMENT_RESTRICTED',
        'Automatic submission on graded or restricted assessments is prohibited.'
      );
    }

    if (
      currentObservation?.platform === 'guvi' &&
      looksLikeAssessmentSubmit(action) &&
      !/\brun\b/i.test(action.target?.text ?? action.target?.accessibleName ?? '')
    ) {
      throw new CodePilotError(
        'AGENT',
        'ASSESSMENT_RESTRICTED',
        'GUVI final submission is user-controlled; the agent will not auto-submit answers.'
      );
    }

    if (looksLikeFormOrAuthSubmission(action)) {
      if (!instructions.browserPermissions.allowFormSubmission || settings.agent.requireApprovalForFormSubmit) {
        requiresApproval = true;
        reasons.push('Submitting or confirming a consequential page action requires user approval.');
      }
    }
  }

  if (instructions.browserPermissions.requireApprovalActions.includes(action.type)) {
    requiresApproval = true;
    if (reasons.length === 0) {
      reasons.push(`agent.md requires approval before "${action.type}".`);
    }
  }

  return {
    valid: true,
    action: {
      ...action,
      requiresApproval,
    },
    requiresApproval,
    approvalReason: reasons.length > 0 ? reasons.join(' ') : undefined,
  };
}
