import crypto from 'node:crypto';
import { isSupportedWebUrl } from '../browser/browser-context.schema.js';

function normalizeTabUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch {
    return String(rawUrl || '').trim();
  }
}

export function createWorkflowTabTracker({
  maxTabs = 5,
  userOwnedTabIds = [],
  originalActiveTab = null,
} = {}) {
  const createdTabs = new Map();
  const userTabSet = new Set(userOwnedTabIds.map((id) => String(id)));
  if (originalActiveTab?.tabId) {
    userTabSet.add(String(originalActiveTab.tabId));
  }

  return {
    maxTabs,
    originalActiveTabId: originalActiveTab?.tabId ? String(originalActiveTab.tabId) : null,

    findReusableWorkflowTab(url) {
      const norm = normalizeTabUrl(url);
      for (const tab of createdTabs.values()) {
        if (tab.status !== 'closed' && normalizeTabUrl(tab.url) === norm) {
          return tab;
        }
      }
      return null;
    },

    registerOpenedTab({ url, finalUrl = null, title = null, sourceId = null, status = 'loaded', error = null, tabId = null }) {
      if (!isSupportedWebUrl(url)) {
        const err = new Error(`Refused to open unsupported URL "${url}".`);
        err.code = 'UNSUPPORTED_URL';
        throw err;
      }

      const existing = this.findReusableWorkflowTab(url);
      if (existing) {
        return { ...existing, reused: true };
      }

      const openCount = Array.from(createdTabs.values()).filter((t) => t.status !== 'closed').length;
      if (openCount >= maxTabs) {
        const err = new Error(`Maximum workflow tab limit (${maxTabs}) reached.`);
        err.code = 'TAB_LIMIT_EXCEEDED';
        throw err;
      }

      const resolvedTabId = tabId ? String(tabId) : `WF-TAB-${crypto.randomUUID().slice(0, 8)}`;
      const record = {
        tabId: resolvedTabId,
        url,
        finalUrl: finalUrl || url,
        title: title || new URL(url).hostname,
        sourceId: sourceId || `SRC-${createdTabs.size + 1}`,
        status,
        error: error || null,
        createdByWorkflow: true,
        openedAt: new Date().toISOString(),
        closedAt: null,
      };
      createdTabs.set(resolvedTabId, record);
      return { ...record, reused: false };
    },

    closeWorkflowTab(tabId) {
      const id = String(tabId || '');
      if (userTabSet.has(id)) {
        const err = new Error(`Refused to close user-owned tab "${id}".`);
        err.code = 'USER_TAB_PROTECTION_VIOLATION';
        throw err;
      }

      const record = createdTabs.get(id);
      if (!record) {
        const err = new Error(`Tab "${id}" is not owned by the current workflow and cannot be closed.`);
        err.code = 'USER_TAB_PROTECTION_VIOLATION';
        throw err;
      }

      record.status = 'closed';
      record.closedAt = new Date().toISOString();
      return { ...record };
    },

    closeAllWorkflowTabs() {
      const closed = [];
      for (const tab of createdTabs.values()) {
        if (tab.status !== 'closed') {
          tab.status = 'closed';
          tab.closedAt = new Date().toISOString();
          closed.push({ ...tab });
        }
      }
      return closed;
    },

    getTabsSnapshot() {
      return Array.from(createdTabs.values()).map((t) => ({ ...t }));
    },
  };
}
