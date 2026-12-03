import type {
  AgentTask,
  ExecutionPlan,
  ScreenCaptureResult,
} from '@/shared/types';

function sanitizeUrlForContext(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return trimmed.split('?')[0]?.split('#')[0] ?? trimmed;
  }
}

export interface VisualStepPromptInput {
  objective: string;
  instructionsSummary: string;
  plan: ExecutionPlan;
  currentTask: AgentTask;
  capture: ScreenCaptureResult;
  activeTabUrl?: string;
  activeTabTitle?: string;
  recentSteps: string[];
  recoveryNotes: string[];
  allowSensitiveAutoPrompt?: boolean;
}

export function buildVisualStepPromptText(input: VisualStepPromptInput): string {
  const safeUrl = sanitizeUrlForContext(input.activeTabUrl ?? '');
  const taskChecklist = input.plan.tasks
    .map(
      (task) =>
        `- [${task.status}] ${task.id}: ${task.description} (criteria: ${task.completionCriteria})`
    )
    .join('\n');

  return [
    'You are the Vision Computer-Use reasoning engine for Browser-Automation.',
    'Observe the attached browser screenshot visually and decide the single safest next OS mouse/keyboard action or control decision.',
    'NEVER pretend hidden DOM state exists if you cannot see it on screen. NEVER invent credentials or bypass CAPTCHA/2FA/proctored exams.',
    '',
    'RETURN STRICT JSON ONLY (no markdown outside JSON):',
    '{',
    '  "observation": "Concise visual description of what is currently on screen",',
    '  "target": "Visual element label or screen region",',
    '  "action": "open_tab | navigate | click | double_click | right_click | move_mouse | drag | type | press_key | hotkey | scroll | wait | focus_window | replan | ask_user | request_approval | complete | fail",',
    '  "url": "https://... (only for open_tab or navigate)",',
    '  "location": { "x": number, "y": number },',
    '  "endLocation": { "x": number, "y": number },',
    '  "coordinateSpace": "image",',
    '  "text": "text to type (null unless action=type)",',
    '  "key": "Enter | Tab | Escape | Backspace | ArrowDown | ...",',
    '  "modifiers": ["ctrl", "alt", "shift", "meta"],',
    '  "scrollDirection": "down | up",',
    '  "scrollDelta": 480,',
    '  "waitMs": 800,',
    '  "isCredentialField": false,',
    '  "credentialPromptLabel": null,',
    '  "isSensitive": false,',
    '  "reason": "Why this step advances the objective",',
    '  "expectedResult": "What visible UI change proves this action worked",',
    '  "riskLevel": "low | medium | high",',
    '  "requiresApproval": false',
    '}',
    '',
    'COORDINATE & WINDOW RULES:',
    `- Use pixel coordinates directly inside the attached image dimensions: width=${input.capture.imageWidth}, height=${input.capture.imageHeight} (top-left is x=0, y=0).`,
    ...(typeof input.capture.sidePanelWidthPx === 'number' && input.capture.sidePanelWidthPx > 0
      ? [
          `- IMPORTANT: The rightmost ${Math.round(
            (input.capture.sidePanelWidthPx / Math.max(1, input.capture.screenWidth)) *
              input.capture.imageWidth
          )}px of the window is the docked Agent Side Panel. NEVER click inside the right Side Panel — target only the browser webpage area on the left!`,
        ]
      : []),
    '- Click the visible center of buttons, links, search bars, or video cards.',
    '- For opening a new tab or going to a site cleanly beside the Agent Panel, prefer action="open_tab" or action="navigate" with "url".',
    '- For typing into a search box or field: if the field is not clearly focused with a blinking cursor, CLICK the field first; on the next turn type text, then press_key Enter or click Search.',
    '- If asked to play a video, NEVER return action="complete" until the video watch page is open AND playback is actively playing (Pause control visible or timestamp advancing).',
    '',
    'SAFETY & CREDENTIAL RULES:',
    '- If the screen shows a password / OTP / MFA / login / payment / CAPTCHA barrier, set action="ask_user". For a password/credential box where the user should enter a secret safely, ALSO set isCredentialField=true, location={x,y} of the field center, and credentialPromptLabel="Password (masked)".',
    '- If the next action submits an external form, sends an email/post, buys/pays, deletes data, or changes account settings, set isSensitive=true, requiresApproval=true, riskLevel="high".',
    '- Only set action="complete" when ALL completion criteria for the current task are VISUALLY VERIFIED in the current screenshot.',
    '',
    `OBJECTIVE: ${input.objective}`,
    `ACTIVE TAB: ${input.activeTabTitle || 'Browser'} (${safeUrl || 'unknown url'})`,
    `CURRENT TASK (${input.currentTask.id}): ${input.currentTask.description}`,
    `TASK CRITERIA: ${input.currentTask.completionCriteria}`,
    '',
    'POLICY SUMMARY:',
    input.instructionsSummary,
    '',
    'PLAN PROGRESS:',
    taskChecklist,
    '',
    'RECENT STEPS:',
    input.recentSteps.length > 0 ? input.recentSteps.slice(-6).join('\n') : '(none yet)',
    '',
    'RECOVERY NOTES / AVOID REPEATING:',
    input.recoveryNotes.length > 0 ? input.recoveryNotes.slice(-4).join('\n') : '(none)',
  ].join('\n');
}

export function buildVisualVerificationPromptText(input: {
  objective: string;
  plan: ExecutionPlan;
  capture: ScreenCaptureResult;
  activeTabUrl?: string;
  activeTabTitle?: string;
  evidenceLog: string[];
}): string {
  const safeUrl = sanitizeUrlForContext(input.activeTabUrl ?? '');
  return [
    'Verify from the attached browser screenshot whether the objective and ALL completion conditions are genuinely complete on screen.',
    'If the user requested video playback, check the player controls and progress indicator on screen: if paused or not yet on a watch page, set objectiveCompleted=false with remainingGaps explaining why.',
    'Write "summary" as a natural, tailored user-facing response matching what happened (including video title or findings if visible). NEVER use generic templates like "Task completed successfully" or "Actions performed". Simple tasks deserve one crisp sentence; research tasks deserve specific findings.',
    '',
    'RETURN STRICT JSON ONLY:',
    '{',
    '  "objectiveCompleted": boolean,',
    '  "summary": "Natural task-specific response tailored to user objective and observed outcome",',
    '  "expectedResults": ["expected outcome 1"],',
    '  "actualResults": ["observed visual evidence 1"],',
    '  "evidence": ["visible proof from screenshot"],',
    '  "remainingGaps": ["list empty only if objectiveCompleted=true"]',
    '}',
    '',
    `OBJECTIVE: ${input.objective}`,
    `ACTIVE TAB: ${input.activeTabTitle || 'Browser'} (${safeUrl || 'unknown'})`,
    `IMAGE SIZE: ${input.capture.imageWidth}x${input.capture.imageHeight}`,
    `COMPLETION CONDITIONS:\n${input.plan.completionConditions.map((c) => `- ${c}`).join('\n') || '- Match user objective'}`,
    `EXECUTED EVIDENCE:\n${input.evidenceLog.slice(-10).join('\n') || '(none)'}`,
  ].join('\n');
}
