import { isRestrictedBrowserUrl } from '@/background/permissions';
import { isGeminiUrl } from '@/gemini/gemini-bridge';
import { CodePilotError } from '@/shared/errors';
import type {
  ActionExecutionResult,
  BrowserTabInfo,
  ExtensionMessage,
  InsertCodeResult,
  MessageResponse,
  PageObservation,
  ProposedAction,
  SupportedLanguage,
  ViewportActivityIndicatorPayload,
} from '@/shared/types';

export class BrowserTabController {
  public async listTabs(): Promise<BrowserTabInfo[]> {
    const tabs = await chrome.tabs.query({});
    return tabs
      .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
      .filter((t) => Boolean(t.url && !isRestrictedBrowserUrl(t.url)))
      .map((t) => ({
        id: t.id,
        url: t.url ?? '',
        title: t.title ?? t.url ?? `Tab ${t.id}`,
        active: Boolean(t.active),
        windowId: t.windowId,
        isGemini: isGeminiUrl(t.url),
      }));
  }

  public async resolveTargetTab(explicitTabId?: number | null): Promise<chrome.tabs.Tab> {
    if (typeof explicitTabId === 'number') {
      try {
        const tab = await chrome.tabs.get(explicitTabId);
        if (tab && typeof tab.id === 'number') {
          return tab;
        }
      } catch (err) {
        throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'Target tab was closed or is unavailable.', {
          cause: err,
        });
      }
    }

    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const primary = activeTabs[0];
    if (
      primary &&
      typeof primary.id === 'number' &&
      primary.url &&
      !isRestrictedBrowserUrl(primary.url) &&
      !isGeminiUrl(primary.url)
    ) {
      return primary;
    }

    const allTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const nonGeminiWebTab =
      allTabs.find(
        (t) => typeof t.id === 'number' && t.url && /^https?:\/\//i.test(t.url) && !isGeminiUrl(t.url)
      ) ??
      (await chrome.tabs.query({})).find(
        (t) => typeof t.id === 'number' && t.url && /^https?:\/\//i.test(t.url) && !isGeminiUrl(t.url)
      );

    if (nonGeminiWebTab && typeof nonGeminiWebTab.id === 'number') {
      return nonGeminiWebTab;
    }

    throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'No controllable browser tab found.');
  }

  public async activateBrowserWindowForExecution(
    tabId?: number | null
  ): Promise<{ windowId?: number; tabId?: number }> {
    let targetTab: chrome.tabs.Tab | null = null;
    if (typeof tabId === 'number' && tabId > 0) {
      targetTab = await chrome.tabs.get(tabId).catch(() => null);
    }
    if (!targetTab) {
      targetTab = await this.resolveTargetTab(null).catch(() => null);
    }
    const windowId = targetTab?.windowId;

    if (typeof targetTab?.id === 'number' && !targetTab.active) {
      await chrome.tabs.update(targetTab.id, { active: true }).catch(() => undefined);
    }
    if (typeof windowId === 'number') {
      if (chrome.windows?.update) {
        await chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
      }
      if (typeof chrome.sidePanel?.open === 'function') {
        await chrome.sidePanel.open({ windowId }).catch(() => undefined);
      }
    }

    return {
      windowId,
      tabId: targetTab?.id,
    };
  }

  public async measureSidePanelInsetPx(tabId?: number | null): Promise<number> {
    if (typeof tabId !== 'number' || tabId <= 0 || typeof chrome.scripting?.executeScript !== 'function') {
      return 0;
    }
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const gapCss = Math.max(0, window.outerWidth - window.innerWidth);
          const dpr = window.devicePixelRatio || 1;
          return {
            insetPx: Math.round(gapCss * dpr),
            outerPx: Math.round(window.outerWidth * dpr),
          };
        },
      });
      const metrics = results?.[0]?.result as { insetPx?: number; outerPx?: number } | undefined;
      if (!metrics || !metrics.insetPx || !metrics.outerPx) return 0;
      if (metrics.insetPx >= 240 && metrics.insetPx <= metrics.outerPx * 0.48) {
        return metrics.insetPx;
      }
      return 0;
    } catch {
      return 0;
    }
  }

  public async ensureContentScript(tabId: number): Promise<void> {
    try {
      const ping = (await chrome.tabs.sendMessage(tabId, { type: 'PING' })) as
        | MessageResponse
        | undefined;
      if (ping?.ok) return;
    } catch {
      // Inject content script dynamically if tab origin is permitted
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/content-script.js'],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cannot access|permission|missing host/i.test(msg)) {
        throw new CodePilotError(
          'BROWSER',
          'PERMISSION_DENIED',
          'Site permission is required to inspect or control this domain. Grant site access in Settings or Dashboard.',
          { details: msg, cause: err }
        );
      }
      throw new CodePilotError(
        'BROWSER',
        'CONTENT_SCRIPT_UNAVAILABLE',
        'Could not attach content script to the target tab. Reload the tab and try again.',
        { details: msg, cause: err }
      );
    }
  }

  public async sendToTab<T>(tab: chrome.tabs.Tab, message: ExtensionMessage): Promise<T> {
    if (typeof tab.id !== 'number') {
      throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'Target tab has no valid ID.');
    }
    if (isRestrictedBrowserUrl(tab.url)) {
      throw new CodePilotError(
        'BROWSER',
        'UNSUPPORTED_WEBSITE',
        'Browser internal pages (chrome://, extensions, Web Store) cannot be automated.'
      );
    }

    await this.ensureContentScript(tab.id);
    const response = (await chrome.tabs.sendMessage(tab.id, message)) as
      | MessageResponse<T>
      | undefined;
    if (!response) {
      throw new CodePilotError('BROWSER', 'CONTENT_SCRIPT_UNAVAILABLE', 'No response from target tab.');
    }
    if (!response.ok) {
      const err = response.error;
      throw new CodePilotError(
        err?.category ?? 'BROWSER',
        err?.code ?? 'CONTENT_ERROR',
        err?.message ?? 'Browser tab operation failed.',
        { details: err?.details, recoverable: err?.recoverable ?? true }
      );
    }
    return response.data as T;
  }

  public async setViewportActivity(
    tabId: number | null | undefined,
    indicator: ViewportActivityIndicatorPayload
  ): Promise<void> {
    if (typeof tabId !== 'number' || tabId <= 0) return;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab || typeof tab.id !== 'number' || isRestrictedBrowserUrl(tab.url) || isGeminiUrl(tab.url)) {
        return;
      }
      if (indicator.status !== 'idle') {
        await this.ensureContentScript(tab.id);
      }
      await chrome.tabs.sendMessage(tab.id, {
        type: 'BROWSER_ACTIVITY_INDICATOR',
        tabId: tab.id,
        payload: indicator,
      });
    } catch {
      // Non-fatal: indicator never interrupts execution if tab closes, navigates, or lacks permission
    }
  }

  public async observePage(tabId: number, maxSummaryChars = 2500): Promise<PageObservation> {
    const tab = await this.resolveTargetTab(tabId);
    return this.sendToTab<PageObservation>(tab, {
      type: 'BROWSER_OBSERVE_PAGE',
      tabId: tab.id,
      payload: { tabId: tab.id, maxSummaryChars },
    });
  }

  public async waitForNavigation(tabId: number, timeoutMs = 15000): Promise<chrome.tabs.Tab> {
    const initial = await chrome.tabs.get(tabId);
    if (initial.status === 'complete') {
      return initial;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const onUpdated = (updatedId: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
        if (updatedId !== tabId) return;
        if (info.status === 'complete' && !settled) {
          settled = true;
          chrome.tabs.onUpdated.removeListener(onUpdated);
          if (timer) clearTimeout(timer);
          resolve(tab);
        }
      };

      chrome.tabs.onUpdated.addListener(onUpdated);
      timer = setTimeout(async () => {
        if (settled) return;
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        try {
          const current = await chrome.tabs.get(tabId);
          resolve(current);
        } catch (err) {
          reject(
            new CodePilotError('BROWSER', 'NAVIGATION_TIMEOUT', 'Timed out waiting for navigation.', {
              cause: err,
            })
          );
        }
      }, timeoutMs);
    });
  }

  public async navigateTab(tabId: number, url: string, timeoutMs = 15000): Promise<ActionExecutionResult> {
    const tab = await this.resolveTargetTab(tabId);
    const beforeUrl = tab.url ?? '';

    const waitPromise = new Promise<chrome.tabs.Tab>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const onUpdated = (updatedId: number, info: chrome.tabs.OnUpdatedInfo, updatedTab: chrome.tabs.Tab) => {
        if (updatedId !== tab.id) return;
        if (info.status === 'complete' && !settled) {
          settled = true;
          chrome.tabs.onUpdated.removeListener(onUpdated);
          if (timer) clearTimeout(timer);
          resolve(updatedTab);
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
      timer = setTimeout(async () => {
        if (settled) return;
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        const latest = await chrome.tabs.get(tab.id!).catch(() => tab);
        resolve(latest);
      }, timeoutMs);
    });

    await chrome.tabs.update(tab.id!, { url });
    const updatedTab = await waitPromise;
    const afterUrl = updatedTab.url ?? url;
    const redirectedBlocked = isRestrictedBrowserUrl(afterUrl);

    return {
      ok: !redirectedBlocked,
      actionType: 'navigate',
      summary: redirectedBlocked
        ? `Navigation landed on restricted page (${afterUrl}); automation paused for safety.`
        : `Navigated tab ${tab.id} to ${afterUrl}`,
      verifiedOutcome: !redirectedBlocked && afterUrl.startsWith(new URL(url).origin),
      stateChanged: afterUrl !== beforeUrl,
      evidence: [
        `Before URL: ${beforeUrl || 'about:blank'}`,
        `After URL: ${afterUrl}`,
        `Title: ${updatedTab.title ?? 'Loaded page'}`,
      ],
      beforeUrl,
      afterUrl,
      timestamp: Date.now(),
    };
  }

  public async captureScreenshot(tabId: number): Promise<string | undefined> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (typeof tab.windowId !== 'number') return undefined;
      if (!tab.active) {
        await chrome.tabs.update(tabId, { active: true });
      }
      return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    } catch {
      return undefined;
    }
  }

  public async executeAction(params: {
    tabId: number;
    action: ProposedAction;
    insertCodeViaMainWorld?: (tabId: number, code: string) => Promise<InsertCodeResult | null>;
    enableScreenshots?: boolean;
  }): Promise<ActionExecutionResult> {
    const { tabId, action } = params;

    if (action.type === 'open_tab') {
      if (!action.url) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'open_tab action requires url.');
      }
      let targetWindowId: number | undefined;
      if (tabId > 0) {
        const refTab = await chrome.tabs.get(tabId).catch(() => null);
        targetWindowId = refTab?.windowId;
      }
      if (typeof targetWindowId !== 'number') {
        const currentWin = await chrome.windows?.getLastFocused?.().catch(() => null);
        targetWindowId = currentWin?.id;
      }
      const created = await chrome.tabs.create({
        url: action.url,
        active: true,
        ...(typeof targetWindowId === 'number' ? { windowId: targetWindowId } : {}),
      });
      const newTabId = created.id!;
      if (typeof created.windowId === 'number' && chrome.windows?.update) {
        await chrome.windows.update(created.windowId, { focused: true }).catch(() => undefined);
      }
      const settledTab = await this.waitForNavigation(newTabId, action.timeoutMs ?? 15000).catch(
        () => created
      );
      const afterUrl = settledTab.url ?? created.url ?? action.url;
      return {
        ok: true,
        actionType: 'open_tab',
        summary: `Opened new tab #${newTabId} at ${afterUrl}`,
        verifiedOutcome: Boolean(newTabId),
        stateChanged: true,
        data: { newTargetTabId: newTabId, windowId: created.windowId, title: settledTab.title ?? '' },
        beforeUrl: '',
        afterUrl,
        timestamp: Date.now(),
      };
    }

    if (action.type === 'switch_tab') {
      const allTabs = await this.listTabs();
      let candidate =
        typeof action.tabId === 'number'
          ? allTabs.find((t) => t.id === action.tabId)
          : undefined;
      if (!candidate && action.url) {
        const needle = action.url.toLowerCase();
        candidate = allTabs.find((t) => !t.isGemini && t.url.toLowerCase().includes(needle));
      }
      if (!candidate && action.tabTitle) {
        const needle = action.tabTitle.toLowerCase();
        candidate = allTabs.find((t) => !t.isGemini && t.title.toLowerCase().includes(needle));
      }
      if (!candidate) {
        throw new CodePilotError(
          'BROWSER',
          'TAB_UNAVAILABLE',
          `Could not find matching target tab to switch to (${action.tabId ?? action.tabTitle ?? action.url}).`
        );
      }
      await chrome.tabs.update(candidate.id, { active: true });
      if (typeof candidate.windowId === 'number' && chrome.windows?.update) {
        await chrome.windows.update(candidate.windowId, { focused: true }).catch(() => undefined);
      }
      return {
        ok: true,
        actionType: 'switch_tab',
        summary: `Switched target tab to #${candidate.id} (${candidate.title || candidate.url})`,
        verifiedOutcome: true,
        stateChanged: candidate.id !== tabId,
        data: { newTargetTabId: candidate.id, url: candidate.url, title: candidate.title },
        beforeUrl: '',
        afterUrl: candidate.url,
        timestamp: Date.now(),
      };
    }

    const tab = await this.resolveTargetTab(tabId > 0 ? tabId : null);
    const beforeUrl = tab.url ?? '';

    if (action.type === 'navigate') {
      if (!action.url) {
        throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'Navigate action requires url.');
      }
      return this.navigateTab(tab.id!, action.url, action.timeoutMs ?? 15000);
    }

    if (action.type === 'close_tab') {
      const targetCloseId = typeof action.tabId === 'number' ? action.tabId : tab.id!;
      await chrome.tabs.remove(targetCloseId);
      const remaining = (await this.listTabs()).filter((t) => !t.isGemini && t.id !== targetCloseId);
      const fallbackTab = remaining.find((t) => t.active) ?? remaining[0] ?? null;
      return {
        ok: true,
        actionType: 'close_tab',
        summary: `Closed tab #${targetCloseId}${fallbackTab ? `; switched active target to #${fallbackTab.id}` : ''}.`,
        verifiedOutcome: true,
        stateChanged: true,
        data: { closedTabId: targetCloseId, newTargetTabId: fallbackTab?.id ?? null },
        beforeUrl,
        afterUrl: fallbackTab?.url ?? '',
        timestamp: Date.now(),
      };
    }

    if (action.type === 'wait_for_navigation') {
      const updated = await this.waitForNavigation(tab.id!, action.timeoutMs ?? 12000);
      const afterUrl = updated.url ?? beforeUrl;
      return {
        ok: true,
        actionType: 'wait_for_navigation',
        summary: `Navigation settled at ${afterUrl}`,
        verifiedOutcome: updated.status === 'complete',
        stateChanged: afterUrl !== beforeUrl,
        beforeUrl,
        afterUrl,
        timestamp: Date.now(),
      };
    }

    if (action.type === 'capture_screenshot') {
      if (!params.enableScreenshots) {
        return {
          ok: false,
          actionType: 'capture_screenshot',
          summary: 'Screenshot capture is disabled in privacy settings.',
          verifiedOutcome: false,
          stateChanged: false,
          beforeUrl,
          afterUrl: beforeUrl,
          timestamp: Date.now(),
        };
      }
      const dataUrl = await this.captureScreenshot(tab.id!);
      return {
        ok: Boolean(dataUrl),
        actionType: 'capture_screenshot',
        summary: dataUrl ? 'Captured permitted screenshot of active tab.' : 'Could not capture screenshot.',
        verifiedOutcome: Boolean(dataUrl),
        stateChanged: false,
        screenshotDataUrl: dataUrl,
        beforeUrl,
        afterUrl: beforeUrl,
        timestamp: Date.now(),
      };
    }

    if (action.type === 'insert_code') {
      const code = action.code ?? '';
      const language: SupportedLanguage = action.language ?? 'Python';
      if (params.insertCodeViaMainWorld) {
        const mainRes = await params.insertCodeViaMainWorld(tab.id!, code);
        if (mainRes?.inserted) {
          return {
            ok: true,
            actionType: 'insert_code',
            summary: mainRes.message,
            verifiedOutcome: true,
            stateChanged: true,
            data: mainRes,
            beforeUrl,
            afterUrl: beforeUrl,
            timestamp: Date.now(),
          };
        }
      }

      const domRes = await this.sendToTab<InsertCodeResult>(tab, {
        type: 'INSERT_CODE',
        payload: { code, language, userConfirmed: true },
      });
      return {
        ok: domRes.inserted,
        actionType: 'insert_code',
        summary: domRes.message,
        verifiedOutcome: domRes.inserted,
        stateChanged: domRes.inserted,
        data: domRes,
        beforeUrl,
        afterUrl: beforeUrl,
        timestamp: Date.now(),
      };
    }

    return this.sendToTab<ActionExecutionResult>(tab, {
      type: 'BROWSER_EXECUTE_ACTION',
      tabId: tab.id,
      payload: { tabId: tab.id, action },
    });
  }
}
