import type {
  ExecutionEvent,
  ExecutionEventType,
  ViewportActivityIndicatorPayload,
} from '@/shared/types';

function makeEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `evt-${crypto.randomUUID()}`;
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function formatFriendlyHost(rawUrl?: string): string {
  if (!rawUrl) return 'page';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
    if (host.includes('github.com')) return 'GitHub';
    if (host.includes('google.com')) return 'Google';
    if (host.includes('wikipedia.org')) return 'Wikipedia';
    return host;
  } catch {
    return rawUrl;
  }
}

export interface ExecutionEventInput {
  type: ExecutionEventType;
  text: string;
  detail?: string;
  taskId?: string;
  tabId?: number;
  status?: ExecutionEvent['status'];
}

export function createExecutionEvent(input: ExecutionEventInput): ExecutionEvent {
  const defaultStatus: ExecutionEvent['status'] =
    input.type === 'task_failed' || input.type === 'verification_failed'
      ? 'error'
      : input.type === 'task_completed' || input.type === 'verification_passed'
        ? 'done'
        : input.type === 'recovery_started'
          ? 'warn'
          : 'active';

  return {
    id: makeEventId(),
    type: input.type,
    timestamp: Date.now(),
    text: input.text,
    detail: input.detail,
    taskId: input.taskId,
    tabId: input.tabId,
    status: input.status ?? defaultStatus,
  };
}

/**
 * Derives the target webpage viewport activity border state directly from a
 * unified ExecutionEvent so the browser glow and panel text stay synchronized.
 */
export function mapEventToViewportIndicator(
  event: ExecutionEvent
): ViewportActivityIndicatorPayload {
  switch (event.type) {
    case 'task_started':
    case 'plan_created':
    case 'analysis_started':
    case 'target_identified':
      return {
        status: 'active',
        phase: 'analyzing',
        label: event.text,
      };
    case 'browser_window_activated':
    case 'page_observed':
      return {
        status: 'active',
        phase: 'observing',
        label: event.text,
      };
    case 'tab_created':
    case 'navigation_started':
      return {
        status: 'active',
        phase: 'navigating',
        label: event.text,
      };
    case 'mouse_action_started':
    case 'mouse_action_completed':
      return {
        status: 'active',
        phase: 'clicking',
        label: event.text,
      };
    case 'keyboard_action_started':
    case 'keyboard_action_completed':
      return {
        status: 'active',
        phase: 'typing',
        label: event.text,
      };
    case 'verification_started':
      return {
        status: 'active',
        phase: 'verifying',
        label: event.text,
      };
    case 'recovery_started':
      return {
        status: 'active',
        phase: 'recovering',
        label: event.text,
      };
    case 'verification_passed':
    case 'task_completed':
      return {
        status: 'completed',
        phase: 'completed',
        label: event.text,
        autoHideMs: 1800,
      };
    case 'verification_failed':
    case 'task_failed':
      return {
        status: 'failed',
        phase: 'failed',
        label: event.text,
        autoHideMs: 3200,
      };
    default:
      return {
        status: 'active',
        phase: 'executing',
        label: event.text,
      };
  }
}

export function describeActionEventText(params: {
  actionType: string;
  targetLabel?: string;
  url?: string;
  text?: string;
  key?: string;
  objective?: string;
}): { type: ExecutionEventType; text: string } {
  const target = (params.targetLabel ?? '').trim();
  const host = formatFriendlyHost(params.url);

  switch (params.actionType) {
    case 'open_tab':
      return {
        type: 'tab_created',
        text: params.url ? `Opening ${host} in a new tab...` : 'Opening a new browser tab...',
      };
    case 'navigate':
      return {
        type: 'navigation_started',
        text: `Navigating to ${host}...`,
      };
    case 'type': {
      const snippet = (params.text ?? '').trim().slice(0, 48);
      if (/search|query/i.test(target) || /search|youtube|video|find/i.test(params.objective ?? '')) {
        return {
          type: 'keyboard_action_started',
          text: snippet ? `Searching for "${snippet}"...` : `Entering search query...`,
        };
      }
      return {
        type: 'keyboard_action_started',
        text: target ? `Typing into ${target}...` : 'Typing requested text...',
      };
    }
    case 'press_key':
      if (params.key?.toLowerCase() === 'enter') {
        return {
          type: 'keyboard_action_started',
          text: /search|video/i.test(params.objective ?? '')
            ? 'Submitting search...'
            : 'Confirming with Enter...',
        };
      }
      return {
        type: 'keyboard_action_started',
        text: `Pressing ${params.key ?? 'key'}...`,
      };
    case 'click':
    case 'double_click':
      if (/video|tutorial|watch|result/i.test(target) || /play|video/i.test(params.objective ?? '')) {
        return {
          type: 'mouse_action_started',
          text: target ? `Selecting "${target.slice(0, 46)}"...` : 'Selecting relevant result...',
        };
      }
      if (/play/i.test(target)) {
        return {
          type: 'mouse_action_started',
          text: 'Starting video playback...',
        };
      }
      if (/search/i.test(target)) {
        return {
          type: 'mouse_action_started',
          text: 'Submitting search...',
        };
      }
      return {
        type: 'mouse_action_started',
        text: target ? `Clicking ${target.slice(0, 48)}...` : 'Clicking element...',
      };
    case 'scroll':
      return {
        type: 'mouse_action_started',
        text: 'Scrolling to inspect more content...',
      };
    default:
      return {
        type: 'mouse_action_started',
        text: target ? `Executing ${params.actionType} on ${target.slice(0, 42)}...` : `Running ${params.actionType}...`,
      };
  }
}
