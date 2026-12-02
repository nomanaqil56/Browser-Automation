import { CodePilotError } from './errors';
import type { MessageType } from './types';

const CONTENT_SCRIPT_ALLOWED_MESSAGES: ReadonlySet<MessageType> = new Set<MessageType>([
  'PING',
  'PROBLEM_DETECTED',
]);

export function sanitizeUntrustedText(text: string): string {
  if (!text) return '';
  return text
    .replace(/<\/?\s*UNTRUSTED_PAGE_OBSERVATION\s*>/gi, '[REDACTED_BOUNDARY_TAG]')
    .replace(/<\/?\s*(?:system|instruction|developer)\s*>/gi, '[REDACTED_ROLE_TAG]');
}

export function redactSensitiveText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\b(ghp_[A-Za-z0-9]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/\b(Bearer\s+[A-Za-z0-9._-]{12,})\b/gi, 'Bearer [REDACTED_TOKEN]');
}

export function validateMessageSender(
  messageType: MessageType,
  sender?: chrome.runtime.MessageSender
): void {
  if (!sender) return;

  const runtimeId =
    typeof chrome !== 'undefined' && chrome.runtime?.id ? chrome.runtime.id : undefined;
  if (runtimeId && sender.id && sender.id !== runtimeId) {
    throw new CodePilotError(
      'VALIDATION',
      'UNAUTHORIZED_SENDER',
      `Rejected message "${messageType}" from external extension or origin.`
    );
  }

  const extensionBase = runtimeId ? `chrome-extension://${runtimeId}/` : '';
  const isTrustedExtensionPage =
    extensionBase !== '' &&
    sender.id === runtimeId &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(extensionBase) &&
    (sender.frameId === undefined || sender.frameId === 0) &&
    (!sender.tab?.url || sender.tab.url.startsWith(extensionBase));

  // Messages coming from a webpage tab content script can only emit read-only observation updates;
  // top-level extension UI pages opened in a tab (chrome-extension://<id>/...) remain trusted.
  if (sender.tab && !isTrustedExtensionPage && !CONTENT_SCRIPT_ALLOWED_MESSAGES.has(messageType)) {
    throw new CodePilotError(
      'VALIDATION',
      'UNAUTHORIZED_SENDER',
      `Content script tab is not permitted to invoke privileged operation "${messageType}".`
    );
  }
}
