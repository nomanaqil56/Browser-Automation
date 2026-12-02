import type {
  ActionHistoryRecord,
  AgentExecutionSettings,
  AutonomousSessionState,
  ProposedAction,
} from '@/shared/types';

export function computeActionFingerprint(action: ProposedAction, url: string): string {
  const targetParts = action.target
    ? [
        action.target.accessibleName ?? '',
        action.target.label ?? '',
        action.target.role ?? '',
        action.target.text ?? '',
        action.target.placeholder ?? '',
        action.target.testId ?? '',
        action.target.selector ?? '',
      ].join('|')
    : '';
  const argPart =
    action.url ?? action.optionValue ?? action.text?.slice(0, 40) ?? action.scrollDirection ?? '';
  return `${action.taskId}::${action.type}::${targetParts}::${argPart}::${url}`;
}

export function detectActionLoop(
  history: ActionHistoryRecord[],
  windowSize: number,
  threshold: number
): { detected: boolean; reason?: string } {
  if (history.length < threshold) return { detected: false };

  const recent = history.slice(-windowSize);
  const counts = new Map<string, number>();

  for (const item of recent) {
    // Allow read-only observation retries up to threshold + 1 before flagging
    counts.set(item.fingerprint, (counts.get(item.fingerprint) ?? 0) + 1);
  }

  for (const [fp, count] of counts.entries()) {
    if (count >= threshold) {
      const actionType = fp.split('::')[1] ?? 'action';
      return {
        detected: true,
        reason: `Detected repeated ${actionType} loop (${count} identical attempts within the last ${recent.length} steps).`,
      };
    }
  }

  // Detect alternating A -> B -> A -> B oscillation over the last 6 steps
  if (recent.length >= 6) {
    const tail = recent.slice(-6);
    const a = tail[0]!.fingerprint;
    const b = tail[1]!.fingerprint;
    if (
      a !== b &&
      tail[2]!.fingerprint === a &&
      tail[3]!.fingerprint === b &&
      tail[4]!.fingerprint === a &&
      tail[5]!.fingerprint === b
    ) {
      return {
        detected: true,
        reason: 'Detected alternating 2-step action oscillation loop (A -> B -> A -> B).',
      };
    }
  }

  return { detected: false };
}

export function checkExecutionLimits(
  state: AutonomousSessionState,
  limits: AgentExecutionSettings
): { exceeded: boolean; reason?: string } {
  if (state.totalActionsExecuted >= limits.maxTotalActions) {
    return {
      exceeded: true,
      reason: `Reached maximum execution limit of ${limits.maxTotalActions} browser actions.`,
    };
  }

  if (state.totalGeminiRequests >= limits.maxGeminiRequests) {
    return {
      exceeded: true,
      reason: `Reached maximum reasoning request limit of ${limits.maxGeminiRequests} calls.`,
    };
  }

  if (state.startedAt && Date.now() - state.startedAt >= limits.maxTaskDurationMs) {
    const mins = Math.round(limits.maxTaskDurationMs / 60000);
    return {
      exceeded: true,
      reason: `Reached maximum task duration limit (${mins} minutes).`,
    };
  }

  return { exceeded: false };
}
