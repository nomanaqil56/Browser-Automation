import { GEMINI_APP_URL } from '@/shared/constants';
import { CodePilotError, serializeError } from '@/shared/errors';
import type {
  BrowserTabInfo,
  ExtensionMessage,
  GeminiTabStatus,
  MessageResponse,
} from '@/shared/types';
import type { GeminiPromptCompletion } from '@/content/gemini-content';

export function isGeminiUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'gemini.google.com';
  } catch {
    return false;
  }
}

export class GeminiWebBridge {
  private activeTabId: number | null = null;

  public async listGeminiTabs(): Promise<BrowserTabInfo[]> {
    const tabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });
    return tabs
      .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number' && isGeminiUrl(t.url))
      .map((t) => ({
        id: t.id,
        url: t.url ?? GEMINI_APP_URL,
        title: t.title ?? 'Google Gemini',
        active: Boolean(t.active),
        windowId: t.windowId,
        isGemini: true,
      }));
  }

  public async findGeminiTab(preferredTabId?: number | null): Promise<chrome.tabs.Tab | null> {
    if (typeof preferredTabId === 'number') {
      try {
        const tab = await chrome.tabs.get(preferredTabId);
        if (tab && typeof tab.id === 'number' && isGeminiUrl(tab.url)) {
          return tab;
        }
      } catch {
        // Preferred tab no longer exists; fall through to search
      }
    }

    const rawTabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });
    const tabs = rawTabs.filter((t) => isGeminiUrl(t.url));
    if (tabs.length === 0) return null;

    // Prefer non-Sign-In Gemini tabs (and active tab within that group) when multiple Gemini tabs exist
    const nonSignInTabs = tabs.filter((t) => !/accounts\.google\.com/i.test(t.url ?? ''));
    const pool = nonSignInTabs.length > 0 ? nonSignInTabs : tabs;
    return pool.find((t) => t.active) ?? pool.find((t) => (t.url ?? '').includes('/app')) ?? pool[0] ?? null;
  }

  public async openOrFocusGeminiTab(preferredTabId?: number | null): Promise<chrome.tabs.Tab> {
    const existing = await this.findGeminiTab(preferredTabId);
    if (existing && typeof existing.id === 'number') {
      await chrome.tabs.update(existing.id, { active: true }).catch(() => undefined);
      if (typeof existing.windowId === 'number' && chrome.windows?.update) {
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => undefined);
      }
      return existing;
    }

    const created = await chrome.tabs.create({ url: GEMINI_APP_URL, active: true });
    return created;
  }

  private async ensureGeminiContentScript(tabId: number): Promise<void> {
    try {
      const ping = (await chrome.tabs.sendMessage(tabId, { type: 'PING' })) as
        | MessageResponse
        | undefined;
      if (ping?.ok) return;
    } catch {
      // Not injected yet
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/gemini-content.js'],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new CodePilotError(
        'GEMINI',
        'CONTENT_SCRIPT_UNAVAILABLE',
        'Could not attach Gemini bridge to the Gemini tab. Reload the Gemini tab and try again.',
        { details: msg, cause: err }
      );
    }
  }

  private async sendToGeminiTab<T>(tabId: number, message: ExtensionMessage): Promise<T> {
    await this.ensureGeminiContentScript(tabId);
    const response = (await chrome.tabs.sendMessage(tabId, message)) as
      | MessageResponse<T>
      | undefined;
    if (!response) {
      throw new CodePilotError(
        'GEMINI',
        'CONTENT_SCRIPT_UNAVAILABLE',
        'No response received from Gemini browser tab.'
      );
    }
    if (!response.ok) {
      const err = response.error;
      throw new CodePilotError(
        err?.category ?? 'GEMINI',
        err?.code ?? 'GEMINI_ERROR',
        err?.message ?? 'Gemini tab operation failed.',
        { details: err?.details, recoverable: err?.recoverable ?? true }
      );
    }
    return response.data as T;
  }

  public async checkStatus(preferredTabId?: number | null): Promise<GeminiTabStatus> {
    const tab = await this.findGeminiTab(preferredTabId);
    if (!tab || typeof tab.id !== 'number') {
      return {
        state: 'tab_not_found',
        tabId: null,
        url: '',
        title: '',
        authenticated: false,
        interfaceReady: false,
        isGenerating: false,
        messageCount: 0,
        lastCheckedAt: Date.now(),
        errorCode: 'GEMINI_TAB_NOT_FOUND',
        errorMessage:
          'No open Gemini tab (https://gemini.google.com) was found. Open Gemini and sign in to your Google account.',
      };
    }

    const inspectSingleTab = async (candidate: chrome.tabs.Tab): Promise<GeminiTabStatus> => {
      if (candidate.url && /^https:\/\/accounts\.google\.com/i.test(candidate.url)) {
        return {
          state: 'unauthenticated',
          tabId: candidate.id ?? null,
          url: candidate.url,
          title: candidate.title ?? 'Google Sign-In',
          authenticated: false,
          interfaceReady: false,
          isGenerating: false,
          messageCount: 0,
          lastCheckedAt: Date.now(),
          errorCode: 'GEMINI_AUTH_REQUIRED',
          errorMessage: 'Gemini redirected to Google Sign-In. Please sign in to continue.',
        };
      }

      try {
        const status = await this.sendToGeminiTab<GeminiTabStatus>(candidate.id!, {
          type: 'GEMINI_CHECK_STATUS',
        });
        return {
          ...status,
          tabId: candidate.id!,
          url: candidate.url ?? status.url,
          title: candidate.title ?? status.title,
        };
      } catch (err) {
        const serialized = serializeError(err, 'GEMINI');
        return {
          state: 'error',
          tabId: candidate.id ?? null,
          url: candidate.url ?? '',
          title: candidate.title ?? 'Google Gemini',
          authenticated: false,
          interfaceReady: false,
          isGenerating: false,
          messageCount: 0,
          lastCheckedAt: Date.now(),
          errorCode: serialized.code,
          errorMessage: serialized.message,
        };
      }
    };

    const primaryStatus = await inspectSingleTab(tab);
    if (primaryStatus.authenticated && primaryStatus.interfaceReady) {
      this.activeTabId = tab.id;
      return primaryStatus;
    }

    // If no specific tab was pinned and multiple Gemini tabs exist, scan others for an authenticated session
    if (typeof preferredTabId !== 'number') {
      const allTabs = await this.listGeminiTabs();
      for (const candidateInfo of allTabs) {
        if (candidateInfo.id === tab.id) continue;
        const rawCandidate = await chrome.tabs.get(candidateInfo.id).catch(() => null);
        if (!rawCandidate || typeof rawCandidate.id !== 'number') continue;
        const candidateStatus = await inspectSingleTab(rawCandidate);
        if (candidateStatus.authenticated && candidateStatus.interfaceReady) {
          this.activeTabId = candidateStatus.tabId;
          return candidateStatus;
        }
      }
    }

    this.activeTabId = primaryStatus.tabId;
    return primaryStatus;
  }

  public async sendPrompt(params: {
    prompt: string;
    imageDataUrl?: string;
    preferredTabId?: number | null;
    startNewChat?: boolean;
    timeoutMs?: number;
  }): Promise<GeminiPromptCompletion & { tabId: number }> {
    const status = await this.checkStatus(params.preferredTabId);
    if (status.tabId === null || status.state === 'tab_not_found') {
      throw new CodePilotError(
        'GEMINI',
        'GEMINI_TAB_NOT_FOUND',
        status.errorMessage ?? 'No Gemini tab found.'
      );
    }
    if (!status.authenticated) {
      throw new CodePilotError(
        'GEMINI',
        status.errorCode ?? 'GEMINI_AUTH_REQUIRED',
        status.errorMessage ?? 'Gemini is not signed in.'
      );
    }
    if (!status.interfaceReady) {
      throw new CodePilotError(
        'GEMINI',
        status.errorCode ?? 'GEMINI_UI_CHANGED',
        status.errorMessage ?? 'Gemini web interface is not ready.'
      );
    }

    this.activeTabId = status.tabId;
    const completion = await this.sendToGeminiTab<GeminiPromptCompletion>(status.tabId, {
      type: 'GEMINI_SEND_PROMPT',
      payload: {
        prompt: params.prompt,
        imageDataUrl: params.imageDataUrl,
        startNewChat: params.startNewChat,
        timeoutMs: params.timeoutMs,
      },
    });

    return {
      ...completion,
      tabId: status.tabId,
    };
  }

  public async cancelPrompt(preferredTabId?: number | null): Promise<boolean> {
    const tab = await this.findGeminiTab(preferredTabId ?? this.activeTabId);
    if (!tab || typeof tab.id !== 'number') return false;
    try {
      const res = await this.sendToGeminiTab<{ cancelled: boolean }>(tab.id, {
        type: 'GEMINI_CANCEL_PROMPT',
      });
      return res.cancelled;
    } catch {
      return false;
    }
  }

  public async startNewChat(preferredTabId?: number | null): Promise<boolean> {
    const tab = await this.findGeminiTab(preferredTabId ?? this.activeTabId);
    if (!tab || typeof tab.id !== 'number') return false;
    const res = await this.sendToGeminiTab<{ started: boolean }>(tab.id, {
      type: 'GEMINI_NEW_CHAT',
    });
    return res.started;
  }
}
