import { removePageContext } from '@/storage/session-manager';
import { BackgroundMessageRouter } from './message-router';

const router = new BackgroundMessageRouter();

async function configureSidePanelBehavior(): Promise<void> {
  try {
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch {
    // Fallback handled by action.onClicked listener below
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanelBehavior();
  void router.reconcileOnStartup();
});

chrome.runtime.onStartup.addListener(() => {
  void configureSidePanelBehavior();
  void router.reconcileOnStartup();
});

void configureSidePanelBehavior();
void router.reconcileOnStartup();

if (chrome.action?.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    if (typeof tab.windowId === 'number' && chrome.sidePanel?.open) {
      void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
    }
  });
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'browser-automation-keepalive') {
      void router.reconcileOnStartup();
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void router.handleMessage(message, sender).then(sendResponse);
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  router.handlePort(port);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void removePageContext(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    void removePageContext(tabId);
  }
  if (changeInfo.url || changeInfo.status === 'complete') {
    const url = tab.url ?? '';
    const isGeminiOrAuth =
      /^https:\/\/(?:gemini|accounts)\.google\.com/i.test(url);
    void chrome.runtime.sendMessage({
      type: 'PROBLEM_DETECTED',
      tabId,
      payload: { tabUpdated: true, url, isGeminiOrAuth },
    }).catch(() => undefined);
  }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void chrome.tabs
    .get(activeInfo.tabId)
    .then((tab) => {
      const url = tab?.url ?? '';
      const isGeminiOrAuth =
        /^https:\/\/(?:gemini|accounts)\.google\.com/i.test(url);
      return chrome.runtime.sendMessage({
        type: 'PROBLEM_DETECTED',
        tabId: activeInfo.tabId,
        payload: { tabActivated: true, tabId: activeInfo.tabId, url, isGeminiOrAuth },
      });
    })
    .catch(() =>
      chrome.runtime
        .sendMessage({
          type: 'PROBLEM_DETECTED',
          tabId: activeInfo.tabId,
          payload: { tabActivated: true, tabId: activeInfo.tabId },
        })
        .catch(() => undefined)
    );
});
