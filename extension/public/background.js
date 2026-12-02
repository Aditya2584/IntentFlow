/**
 * IntentFlow MV3 Background Service Worker
 *
 * Responsibilities (minimal scope):
 * 1. Open the Side Panel when the user clicks the extension toolbar icon.
 * 2. Notify an open Side Panel when the active tab switches, navigates, or finishes loading
 *    so stale page context is never kept for a different page.
 * 3. Respond to active-tab queries from the Side Panel using the focused normal browser window.
 *
 * Strictly does NOT inspect background/unrelated tabs or collect browsing history.
 */

const TAB_CHANGED_EVENT = 'INTENTFLOW_ACTIVE_TAB_CHANGED';
const GET_ACTIVE_TAB_MSG = 'INTENTFLOW_GET_ACTIVE_TAB';

if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => {
      console.error('Failed to configure side panel behavior:', error);
    });
}

function notifyActiveTabChanged(reason, tab = null) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return;
  }

  chrome.runtime
    .sendMessage({
      type: TAB_CHANGED_EVENT,
      reason,
      tabId: tab?.id ?? null,
      windowId: tab?.windowId ?? null,
      tabStatus: tab?.status ?? null,
      timestamp: new Date().toISOString(),
    })
    .catch(() => {
      // Side panel may not be open; ignore expected "Receiving end does not exist" errors.
    });
}

export async function queryFocusedActiveTab(chromeApi = typeof chrome !== 'undefined' ? chrome : null) {
  if (!chromeApi?.tabs?.query) {
    return null;
  }

  let tabs = await chromeApi.tabs.query({
    active: true,
    lastFocusedWindow: true,
    windowType: 'normal',
  });

  if (!tabs || tabs.length === 0) {
    tabs = await chromeApi.tabs.query({ active: true, currentWindow: true });
  }

  if (!tabs || tabs.length === 0) {
    tabs = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
  }

  let tab = Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null;
  if (tab?.id && !tab.url && !tab.pendingUrl && chromeApi.tabs.get) {
    try {
      const fullTab = await chromeApi.tabs.get(tab.id);
      if (fullTab) tab = fullTab;
    } catch {
      // Keep original tab object if tabs.get fails
    }
  }

  return tab;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== GET_ACTIVE_TAB_MSG) {
      return false;
    }

    (async () => {
      try {
        const tab = await queryFocusedActiveTab(chrome);
        const hasTabsPermission = chrome.permissions?.contains
          ? await chrome.permissions.contains({ permissions: ['tabs'] })
          : null;
        sendResponse({ ok: true, tab, hasTabsPermission });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || 'Failed to query active tab.' });
      }
    })();

    return true;
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs) {
  chrome.tabs.onActivated.addListener((activeInfo) => {
    notifyActiveTabChanged('tab_activated', {
      id: activeInfo.tabId,
      windowId: activeInfo.windowId,
    });
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!tab?.active) return;
    if (changeInfo.url || changeInfo.status || changeInfo.title) {
      notifyActiveTabChanged('tab_updated', tab);
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.windows?.onFocusChanged) {
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return;
    notifyActiveTabChanged('window_focus_changed', { windowId });
  });
}
