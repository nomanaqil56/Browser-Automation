import type {
  ProposedAction,
  ScreenCaptureResult,
  ViewportIndicatorPhase,
  VisualProposedAction,
} from '@/shared/types';

const SENSITIVE_ACTION_PATTERN =
  /\b(submit form|send email|send message|post comment|publish|delete|remove account|buy|purchase|checkout|pay|payment|transfer|confirm order|place order|save password|change password|sign out)\b/i;

export function isHighRiskVisualAction(vAction: VisualProposedAction): boolean {
  if (vAction.requiresApproval || vAction.isSensitive || vAction.riskLevel === 'high') {
    return true;
  }
  const combined = `${vAction.target} ${vAction.reason} ${vAction.expectedResult}`;
  if (/\bsearch\b/i.test(combined) && !/\b(pay|checkout|purchase|delete|password)\b/i.test(combined)) {
    return false;
  }
  return SENSITIVE_ACTION_PATTERN.test(combined);
}

export function maskVisualActionForDisplay(vAction: VisualProposedAction): VisualProposedAction {
  if (!vAction.isCredentialField && !/password|passcode|otp|pin/i.test(vAction.target)) {
    return vAction;
  }
  return {
    ...vAction,
    text: vAction.text ? '[MASKED]' : undefined,
  };
}

export function mapVisualToProposedAction(vAction: VisualProposedAction): ProposedAction {
  const safeAction = maskVisualActionForDisplay(vAction);
  const mappedType: ProposedAction['type'] =
    safeAction.action === 'open_tab'
      ? 'open_tab'
      : safeAction.action === 'navigate'
        ? 'navigate'
        : safeAction.action === 'double_click' ||
            safeAction.action === 'right_click' ||
            safeAction.action === 'move_mouse' ||
            safeAction.action === 'drag' ||
            safeAction.action === 'click'
          ? 'click'
          : safeAction.action === 'type'
            ? 'type'
            : safeAction.action === 'press_key' || safeAction.action === 'hotkey'
              ? 'press_key'
              : safeAction.action === 'scroll'
                ? 'scroll'
                : safeAction.action === 'replan'
                  ? 'replan'
                  : safeAction.action === 'complete'
                    ? 'complete_task'
                    : safeAction.action === 'ask_user' || safeAction.action === 'request_approval'
                      ? 'ask_user'
                      : safeAction.action === 'fail'
                        ? 'fail_task'
                        : 'wait_for_element';

  return {
    actionId: safeAction.actionId,
    taskId: safeAction.taskId,
    type: mappedType,
    url: safeAction.url,
    rationale: `${safeAction.observation} -> ${safeAction.reason}`.slice(0, 300),
    target: {
      accessibleName: safeAction.target,
      text: safeAction.location
        ? `${safeAction.target} (${Math.round(safeAction.location.x)}, ${Math.round(safeAction.location.y)})`
        : safeAction.target,
    },
    text: safeAction.text,
    key: safeAction.key,
    modifiers: safeAction.modifiers,
    scrollDirection: safeAction.scrollDirection === 'up' ? 'up' : 'down',
    expectedOutcome: safeAction.expectedResult,
    requiresApproval: safeAction.requiresApproval,
    riskLevel: safeAction.riskLevel,
  };
}

export function computeVisualActionFingerprint(
  vAction: VisualProposedAction,
  capture: ScreenCaptureResult
): string {
  const gx = vAction.location ? Math.round(vAction.location.x / 24) : -1;
  const gy = vAction.location ? Math.round(vAction.location.y / 24) : -1;
  const arg =
    vAction.isCredentialField
      ? '[MASKED]'
      : vAction.text?.slice(0, 32) ?? vAction.key ?? vAction.scrollDirection ?? '';
  return `${vAction.taskId}::${vAction.action}::${vAction.target.slice(0, 48)}::${gx},${gy}::${arg}::${capture.window?.title ?? ''}`;
}

export function mapVisualActionToViewportPhase(
  action: VisualProposedAction['action']
): ViewportIndicatorPhase {
  switch (action) {
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'move_mouse':
    case 'drag':
    case 'type':
    case 'press_key':
    case 'hotkey':
    case 'scroll':
      return 'interacting';
    case 'open_tab':
    case 'navigate':
      return 'navigating';
    case 'wait':
    case 'focus_window':
      return 'observing';
    case 'replan':
      return 'recovering';
    case 'ask_user':
    case 'request_approval':
      return 'waiting';
    case 'complete':
      return 'verifying';
    case 'fail':
      return 'failed';
    default:
      return 'analyzing';
  }
}
