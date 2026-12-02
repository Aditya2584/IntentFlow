const ALLOWED_WEB_PROTOCOLS = new Set(['http:', 'https:']);
const RESTRICTED_HOSTNAMES = new Set([
  'chrome.google.com',
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com',
]);

const MAX_EXTRACTED_TEXT_CHARS = 12000;
const MAX_SELECTED_TEXT_CHARS = 4000;

const PAGE_REFERENCE_REGEX =
  /\b(this\s+(page|site|website|tab|article|doc|docs|documentation|product|link|url|webpage|post|listing|review|vendor)|current\s+(page|tab|site|website)|active\s+(tab|page)|selected\s+text|highlighted|summari[sz]e|extract|headings?|price\s+mentioned|claims|main\s+points|key\s+points|explain\s+this|compare|from\s+this\s+page|on\s+this\s+page|browser|http:\/\/|https:\/\/)\b/i;

const BACKEND_ENTITY_REGEX =
  /\b(payments?|orders?|customers?|transactions?|revenue|sales|failed\s+payments?|pending\s+orders?|purchase\s+value)\b/i;

export function isRestrictedBrowserUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      restricted: false,
      missingUrl: true,
      reason: 'Active tab URL was not exposed to the extension.',
    };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      restricted: true,
      missingUrl: false,
      reason: 'The active tab URL is malformed or inaccessible.',
    };
  }

  if (!ALLOWED_WEB_PROTOCOLS.has(parsed.protocol)) {
    return {
      restricted: true,
      missingUrl: false,
      reason: `Internal or non-web pages (${parsed.protocol}) cannot be inspected by extensions.`,
    };
  }

  if (
    RESTRICTED_HOSTNAMES.has(parsed.hostname.toLowerCase()) &&
    (parsed.pathname.startsWith('/webstore') || parsed.hostname === 'chromewebstore.google.com')
  ) {
    return {
      restricted: true,
      missingUrl: false,
      reason: 'Chrome Web Store pages are restricted by browser security policy.',
    };
  }

  return { restricted: false, missingUrl: false, reason: null, parsed };
}

/**
 * Pure, self-contained read-only DOM extraction function injected via chrome.scripting.executeScript.
 * Must NOT reference external imports/closures because Chrome serializes only the function body.
 * Deliberately skips passwords, payment fields, form inputs, scripts, styles, and nav clutter.
 */
export function extractActivePageSnapshot() {
  try {
    const MAX_TEXT = 12000;
    const MAX_SELECTION = 4000;
    const EXCLUDED_SELECTOR =
      'script, style, noscript, template, svg, canvas, iframe, input, textarea, select, option, [contenteditable="true"], [type="password"], [aria-hidden="true"], [hidden]';
    const BOILERPLATE_SELECTOR = 'nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"]';

    const cleanText = (str, maxLen = 1000) => {
      if (typeof str !== 'string') return '';
      return str.replace(/\s+/g, ' ').trim().slice(0, maxLen);
    };

    const pageUrl = window.location.href;
    const title = cleanText(document.title || '', 500);
    const selectedText = cleanText(window.getSelection?.()?.toString() || '', MAX_SELECTION) || null;

    const metaDescEl =
      document.querySelector('meta[name="description"]') ||
      document.querySelector('meta[property="og:description"]');
    const metaDescription = metaDescEl ? cleanText(metaDescEl.getAttribute('content') || '', 1000) || null : null;

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    let canonicalUrl = null;
    if (canonicalEl?.getAttribute('href')) {
      try {
        const u = new URL(canonicalEl.getAttribute('href'), pageUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          canonicalUrl = u.href;
        }
      } catch {
        canonicalUrl = null;
      }
    }

    const contentRoot =
      document.querySelector('main, article, [role="main"], #main-content, #main, .article-content, .documentation') ||
      document.body;

    const headings = [];
    if (contentRoot) {
      const headingNodes = contentRoot.querySelectorAll('h1, h2, h3');
      for (const h of headingNodes) {
        if (h.closest(EXCLUDED_SELECTOR)) continue;
        const text = cleanText(h.innerText || h.textContent || '', 200);
        if (text) {
          headings.push({ level: h.tagName.toLowerCase(), text });
        }
        if (headings.length >= 30) break;
      }
    }

    const links = [];
    const seenLinks = new Set();
    if (contentRoot) {
      const anchorNodes = contentRoot.querySelectorAll('a[href]');
      for (const a of anchorNodes) {
        if (a.closest(EXCLUDED_SELECTOR) || a.closest(BOILERPLATE_SELECTOR)) continue;
        const rawHref = a.getAttribute('href');
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
        try {
          const resolved = new URL(rawHref, pageUrl);
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
          if (seenLinks.has(resolved.href)) continue;
          const text = cleanText(a.innerText || a.textContent || '', 120);
          if (!text) continue;
          seenLinks.add(resolved.href);
          links.push({ text, url: resolved.href });
          if (links.length >= 20) break;
        } catch {
          // Ignore malformed hrefs
        }
      }
    }

    let mainText = '';
    if (contentRoot) {
      const clone = contentRoot.cloneNode(true);
      clone.querySelectorAll(EXCLUDED_SELECTOR).forEach((el) => el.remove());
      if (contentRoot === document.body) {
        clone.querySelectorAll(BOILERPLATE_SELECTOR).forEach((el) => el.remove());
      }
      mainText = cleanText(clone.innerText || clone.textContent || '', MAX_TEXT + 500);
    }

    const truncated = mainText.length > MAX_TEXT;
    const boundedText = mainText.slice(0, MAX_TEXT);

    const structuredData = {};
    const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
    const ogType = document.querySelector('meta[property="og:type"]')?.getAttribute('content');
    const priceAmt =
      document.querySelector('meta[property="product:price:amount"], meta[itemprop="price"]')?.getAttribute('content');
    const priceCurrency =
      document.querySelector('meta[property="product:price:currency"], meta[itemprop="priceCurrency"]')?.getAttribute('content');

    if (ogTitle) structuredData.ogTitle = cleanText(ogTitle, 200);
    if (ogType) structuredData.ogType = cleanText(ogType, 60);
    if (priceAmt) structuredData.price = cleanText(priceAmt, 40);
    if (priceCurrency) structuredData.currency = cleanText(priceCurrency, 12);

    const ldJsonEl = document.querySelector('script[type="application/ld+json"]');
    if (ldJsonEl?.textContent) {
      try {
        const parsedLd = JSON.parse(ldJsonEl.textContent.slice(0, 20000));
        const item = Array.isArray(parsedLd) ? parsedLd[0] : parsedLd;
        if (item && typeof item === 'object') {
          if (item['@type']) structuredData.schemaType = String(item['@type']).slice(0, 60);
          if (item.name && !structuredData.ogTitle) structuredData.name = cleanText(String(item.name), 200);
          const offer = Array.isArray(item.offers) ? item.offers[0] : item.offers;
          if (offer?.price && !structuredData.price) structuredData.price = cleanText(String(offer.price), 40);
          if (offer?.priceCurrency && !structuredData.currency) {
            structuredData.currency = cleanText(String(offer.priceCurrency), 12);
          }
        }
      } catch {
        // Ignore non-JSON LD blocks
      }
    }

    const parts = [];
    if (metaDescription) parts.push(`Description: ${metaDescription}`);
    if (headings.length > 0) {
      parts.push(`Headings: ${headings.slice(0, 12).map((h) => h.text).join(' | ')}`);
    }
    const selectedVariantEls = Array.from(
      document.querySelectorAll(
        '#variation_color_name .selection, [id^="variation_"] .selection, [aria-checked="true"], [aria-pressed="true"]'
      )
    );
    const selectedOptions = Array.from(
      new Set(
        selectedVariantEls
          .map((el) => cleanText(el.innerText || el.textContent || el.getAttribute('aria-label') || '', 80))
          .filter(Boolean)
      )
    ).slice(0, 8);
    if (selectedOptions.length > 0) {
      parts.push(`Selected Options: ${selectedOptions.join(', ')}`);
    }

    const swatchEls = Array.from(
      document.querySelectorAll(
        '#variation_color_name img[alt], [role="radiogroup"] img[alt], [data-csa-c-slot-id*="variation"] [alt], [id^="color_name_"] img[alt]'
      )
    );
    const availableOptions = Array.from(
      new Set(swatchEls.map((el) => cleanText(el.getAttribute('alt') || '', 80)).filter(Boolean))
    ).slice(0, 15);
    if (availableOptions.length > 0) {
      parts.push(`Available Variant Options: ${availableOptions.join(', ')}`);
    }

    if (selectedText) parts.push(`Selected Text: ${selectedText}`);
    if (boundedText) parts.push(`Content: ${boundedText}`);

    const combinedContent = parts.join('\n\n').slice(0, MAX_TEXT);

    return {
      ok: true,
      data: {
        url: pageUrl,
        title,
        metaDescription,
        canonicalUrl,
        selectedText,
        headings,
        links,
        structuredData: Object.keys(structuredData).length > 0 ? structuredData : undefined,
        extractedContent: combinedContent,
        contentSizeBytes: new TextEncoder().encode(combinedContent).length,
        truncated,
      },
    };
  } catch (error) {
    return {
      ok: false,
      errorCode: 'DOM_EXTRACTION_FAILED',
      errorMessage: error?.message || 'Could not extract content from the active webpage.',
    };
  }
}

export async function requestOriginPermission(
  origin,
  { chromeApi = typeof chrome !== 'undefined' ? chrome : null } = {}
) {
  if (!origin || !chromeApi?.permissions?.request) {
    return false;
  }
  try {
    return Boolean(
      await chromeApi.permissions.request({
        origins: [`${origin}/*`],
      })
    );
  } catch {
    return false;
  }
}

async function queryFocusedBrowserTab(chromeApi) {
  let tab = null;

  if (chromeApi?.tabs?.query) {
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
    tab = Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null;
  }

  if ((!tab || (!tab.url && !tab.pendingUrl)) && chromeApi?.runtime?.sendMessage) {
    try {
      const swRes = await chromeApi.runtime.sendMessage({ type: 'INTENTFLOW_GET_ACTIVE_TAB' });
      if (swRes?.ok && swRes.tab) {
        tab = swRes.tab;
      }
    } catch {
      // Service worker may not be active outside extension runtime
    }
  }

  if (tab?.id && !tab.url && !tab.pendingUrl && chromeApi?.tabs?.get) {
    try {
      const refreshed = await chromeApi.tabs.get(tab.id);
      if (refreshed) tab = refreshed;
    } catch {
      // Keep partial tab info
    }
  }

  return tab;
}

export async function detectActiveTabSnapshot({
  chromeApi = typeof chrome !== 'undefined' ? chrome : null,
} = {}) {
  const detectedAt = new Date().toISOString();

  if (!chromeApi?.tabs?.query && !chromeApi?.runtime?.sendMessage) {
    return {
      status: 'unavailable',
      reason: 'Chrome tab detection API is unavailable outside an unpacked Chrome extension.',
      tabId: null,
      numericTabId: null,
      windowId: null,
      url: null,
      domain: null,
      origin: null,
      title: null,
      tabStatus: null,
      favIconUrl: null,
      recoveredExtraction: null,
      detectedAt,
    };
  }

  try {
    const tab = await queryFocusedBrowserTab(chromeApi);
    if (!tab) {
      return {
        status: 'unavailable',
        reason: 'No active Chrome tab was found.',
        tabId: null,
        numericTabId: null,
        windowId: null,
        url: null,
        domain: null,
        origin: null,
        title: null,
        tabStatus: null,
        favIconUrl: null,
        recoveredExtraction: null,
        detectedAt,
      };
    }

    let rawUrl = tab.url || tab.pendingUrl || '';
    let resolvedTitle = tab.title ? String(tab.title).trim().slice(0, 500) : '';
    let recoveredExtraction = null;

    // If Chrome stripped tab.url (e.g., before tabs permission reload), try activeTab scripting on tab.id
    if (!rawUrl && typeof tab.id === 'number' && chromeApi?.scripting?.executeScript) {
      try {
        const scriptResults = await chromeApi.scripting.executeScript({
          target: { tabId: tab.id },
          func: extractActivePageSnapshot,
        });
        const first = Array.isArray(scriptResults) && scriptResults.length > 0 ? scriptResults[0]?.result : null;
        if (first?.ok && first.data?.url) {
          rawUrl = first.data.url;
          resolvedTitle = first.data.title || resolvedTitle;
          recoveredExtraction = {
            status: first.data.extractedContent || first.data.selectedText ? 'extracted' : 'metadata_only',
            errorMessage: null,
            data: first.data,
          };
        }
      } catch {
        // activeTab not granted or page is protected; fall through to permission check below
      }
    }

    const restrictionCheck = isRestrictedBrowserUrl(rawUrl);

    if (restrictionCheck.missingUrl) {
      let hasTabsPerm = true;
      if (chromeApi?.permissions?.contains) {
        try {
          hasTabsPerm = await chromeApi.permissions.contains({ permissions: ['tabs'] });
        } catch {
          hasTabsPerm = false;
        }
      }

      if (tab.status === 'loading' && hasTabsPerm) {
        return {
          status: 'unavailable',
          reason: 'Active tab is still loading. Click Refresh once navigation finishes.',
          tabId: tab.id !== undefined ? String(tab.id) : null,
          numericTabId: typeof tab.id === 'number' ? tab.id : null,
          windowId: typeof tab.windowId === 'number' ? tab.windowId : null,
          url: null,
          domain: null,
          origin: null,
          title: resolvedTitle || null,
          tabStatus: 'loading',
          favIconUrl: null,
          recoveredExtraction: null,
          detectedAt,
        };
      }

      return {
        status: 'permission_required',
        reason: hasTabsPerm
          ? 'Active tab URL was hidden by Chrome. Click the IntentFlow toolbar icon on this webpage tab or grant access.'
          : 'The "tabs" permission is not active yet. Reload IntentFlow in chrome://extensions or reopen via the toolbar icon on this tab.',
        tabId: tab.id !== undefined ? String(tab.id) : null,
        numericTabId: typeof tab.id === 'number' ? tab.id : null,
        windowId: typeof tab.windowId === 'number' ? tab.windowId : null,
        url: null,
        domain: null,
        origin: null,
        title: resolvedTitle || null,
        tabStatus: tab.status === 'loading' ? 'loading' : 'complete',
        favIconUrl: null,
        recoveredExtraction: null,
        detectedAt,
      };
    }

    if (restrictionCheck.restricted) {
      return {
        status: 'restricted',
        reason: restrictionCheck.reason,
        tabId: tab.id !== undefined ? String(tab.id) : null,
        numericTabId: typeof tab.id === 'number' ? tab.id : null,
        windowId: typeof tab.windowId === 'number' ? tab.windowId : null,
        url: null,
        domain: null,
        origin: null,
        title: resolvedTitle || 'Restricted Page',
        tabStatus: tab.status === 'loading' ? 'loading' : 'complete',
        favIconUrl: null,
        recoveredExtraction: null,
        detectedAt,
      };
    }

    const { parsed } = restrictionCheck;
    let safeFavicon = null;
    if (typeof tab.favIconUrl === 'string' && tab.favIconUrl.trim()) {
      try {
        const fav = new URL(tab.favIconUrl.trim());
        if (fav.protocol === 'http:' || fav.protocol === 'https:') {
          safeFavicon = fav.href;
        }
      } catch {
        safeFavicon = null;
      }
    }

    return {
      status: 'detected',
      reason: null,
      tabId: tab.id !== undefined ? String(tab.id) : null,
      numericTabId: typeof tab.id === 'number' ? tab.id : null,
      windowId: typeof tab.windowId === 'number' ? tab.windowId : null,
      url: parsed.href,
      domain: parsed.hostname,
      origin: parsed.origin,
      title: resolvedTitle || parsed.hostname,
      tabStatus: tab.status === 'loading' ? 'loading' : 'complete',
      favIconUrl: safeFavicon,
      recoveredExtraction,
      detectedAt,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      reason: error?.message || 'Unable to inspect active browser tab.',
      tabId: null,
      numericTabId: null,
      windowId: null,
      url: null,
      domain: null,
      origin: null,
      title: null,
      tabStatus: null,
      favIconUrl: null,
      recoveredExtraction: null,
      detectedAt,
    };
  }
}

function isMissingPermissionMessage(message = '') {
  const lower = message.toLowerCase();
  return (
    lower.includes('cannot access contents of') ||
    lower.includes('missing host permission') ||
    lower.includes('permission') ||
    lower.includes('extensionssettings')
  );
}

export async function extractActivePageContent(
  tabSnapshot,
  {
    chromeApi = typeof chrome !== 'undefined' ? chrome : null,
    requestPermissionIfNeeded = false,
  } = {}
) {
  if (!tabSnapshot || tabSnapshot.status !== 'detected' || tabSnapshot.numericTabId === null) {
    return {
      status: tabSnapshot?.status === 'restricted' ? 'restricted' : 'unavailable',
      errorMessage: tabSnapshot?.reason || 'No accessible webpage is open.',
      data: null,
    };
  }

  if (!chromeApi?.scripting?.executeScript) {
    return {
      status: 'metadata_only',
      errorMessage: 'Chrome scripting API is unavailable in this environment.',
      data: null,
    };
  }

  const runInjection = async () => {
    const results = await chromeApi.scripting.executeScript({
      target: { tabId: tabSnapshot.numericTabId },
      func: extractActivePageSnapshot,
    });
    const first = Array.isArray(results) && results.length > 0 ? results[0]?.result : null;
    return first;
  };

  try {
    const extracted = await runInjection();
    if (!extracted?.ok) {
      return {
        status: 'failed',
        errorMessage: extracted?.errorMessage || 'Page extraction returned no content.',
        data: null,
      };
    }

    // Verify extracted URL matches detected active tab URL to guard against mid-extraction navigation race
    if (extracted.data?.url && tabSnapshot.origin) {
      try {
        const extractedUrl = new URL(extracted.data.url);
        if (extractedUrl.origin !== tabSnapshot.origin) {
          return {
            status: 'failed',
            errorMessage: 'Active page navigated during extraction. Please retry.',
            data: null,
          };
        }
      } catch {
        return {
          status: 'failed',
          errorMessage: 'Invalid URL encountered during page extraction.',
          data: null,
        };
      }
    }

    const hasContent = Boolean(
      extracted.data?.extractedContent?.trim() ||
      extracted.data?.selectedText?.trim() ||
      extracted.data?.headings?.length > 0
    );

    return {
      status: hasContent ? 'extracted' : 'metadata_only',
      errorMessage: hasContent ? null : 'Webpage contained no extractable visible text.',
      data: extracted.data,
    };
  } catch (error) {
    const msg = error?.message || '';
    if (isMissingPermissionMessage(msg)) {
      if (requestPermissionIfNeeded && chromeApi.permissions?.request && tabSnapshot.origin) {
        try {
          const granted = await chromeApi.permissions.request({
            origins: [`${tabSnapshot.origin}/*`],
          });
          if (granted) {
            return extractActivePageContent(tabSnapshot, {
              chromeApi,
              requestPermissionIfNeeded: false,
            });
          }
        } catch {
          // User dismissed or browser rejected runtime host permission request
        }
      }

      return {
        status: 'permission_required',
        errorMessage:
          'Page content permission is needed for this site after switching tabs. Click "Grant Access" or paste the URL.',
        data: null,
      };
    }

    return {
      status: 'failed',
      errorMessage: msg || 'Failed to read active webpage content.',
      data: null,
    };
  }
}

export function shouldAttachBrowserContext(command, { shareMode = 'auto' } = {}) {
  if (shareMode === 'off') return false;
  if (shareMode === 'always') return true;

  const text = typeof command === 'string' ? command.trim() : '';
  if (!text) return false;

  if (PAGE_REFERENCE_REGEX.test(text)) {
    return true;
  }

  if (BACKEND_ENTITY_REGEX.test(text)) {
    return false;
  }

  // Ambiguous or general commands (e.g., "What does this say?") benefit from active page context if present.
  return true;
}

export function parseResearchUrls(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const matches = rawText.match(/https?:\/\/[^\s<>"')\],;]+/gi) || [];
  const seen = new Set();
  const valid = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '').trim();
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (isRestrictedBrowserUrl(parsed.href).restricted) continue;
      const norm = parsed.href;
      if (!seen.has(norm)) {
        seen.add(norm);
        valid.push(norm);
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return valid.slice(0, 20);
}

export async function listSelectableWindowTabs({
  chromeApi = typeof chrome !== 'undefined' ? chrome : null,
} = {}) {
  if (!chromeApi?.tabs?.query) return [];
  try {
    const tabs = await chromeApi.tabs.query({ currentWindow: true });
    return (tabs || [])
      .filter((t) => t?.url && !isRestrictedBrowserUrl(t.url).restricted)
      .map((t) => {
        const parsed = new URL(t.url);
        return {
          tabId: String(t.id),
          numericTabId: t.id,
          url: t.url,
          title: t.title || parsed.hostname,
          domain: parsed.hostname,
          origin: parsed.origin,
          isActive: Boolean(t.active),
        };
      });
  } catch {
    return [];
  }
}

export async function openAndExtractResearchTabs({
  urls = [],
  maxTabs = 4,
  timeoutMs = 10000,
  signal = null,
  chromeApi = typeof chrome !== 'undefined' ? chrome : null,
} = {}) {
  const validUrls = Array.from(
    new Set(urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u) && !isRestrictedBrowserUrl(u).restricted))
  ).slice(0, maxTabs);

  if (!chromeApi?.tabs?.create) {
    return { openedTabIds: [], tabs: [] };
  }

  const openedTabIds = [];
  const tabs = [];

  for (const url of validUrls) {
    if (signal?.aborted) break;
    let createdTab = null;
    try {
      // Always open background research tabs (active: false) so user's current active tab stays unchanged
      createdTab = await chromeApi.tabs.create({ url, active: false });
      if (createdTab?.id) {
        openedTabIds.push(createdTab.id);
      }

      if (createdTab?.id && chromeApi.tabs.onUpdated && createdTab.status !== 'complete') {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            chromeApi.tabs.onUpdated.removeListener(onUpdated);
            resolve();
          }, timeoutMs);
          function onUpdated(tabId, changeInfo) {
            if (tabId === createdTab.id && changeInfo.status === 'complete') {
              clearTimeout(timer);
              chromeApi.tabs.onUpdated.removeListener(onUpdated);
              resolve();
            }
          }
          chromeApi.tabs.onUpdated.addListener(onUpdated);
        });
      }

      tabs.push({
        tabId: createdTab?.id ? String(createdTab.id) : null,
        url: createdTab?.url || createdTab?.pendingUrl || url,
        title: createdTab?.title || url,
        createdByWorkflow: true,
        status: 'loaded',
      });
    } catch (error) {
      tabs.push({
        tabId: createdTab?.id ? String(createdTab.id) : null,
        url,
        title: url,
        createdByWorkflow: Boolean(createdTab?.id),
        status: 'failed',
        error: error?.message || 'Tab navigation failed.',
      });
    }
  }

  return { openedTabIds, tabs };
}

export async function closeWorkflowCreatedTabs({
  tabIds = [],
  chromeApi = typeof chrome !== 'undefined' ? chrome : null,
} = {}) {
  if (!chromeApi?.tabs?.remove || !Array.isArray(tabIds) || tabIds.length === 0) {
    return 0;
  }
  const numericIds = tabIds.filter((id) => typeof id === 'number');
  if (numericIds.length === 0) return 0;
  try {
    await chromeApi.tabs.remove(numericIds);
    return numericIds.length;
  } catch {
    return 0;
  }
}

export function buildBrowserContextPayload({
  tabSnapshot,
  extractionResult = null,
  explicitUrls = [],
  selectedTabSnapshots = [],
  sessionId = 'sidepanel-session',
} = {}) {
  const timestamp = new Date().toISOString();
  const cleanExplicitUrls = Array.from(
    new Set(
      (Array.isArray(explicitUrls) ? explicitUrls : [])
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => /^https?:\/\//i.test(u))
    )
  ).slice(0, 20);

  const selectedTabsPayload = (Array.isArray(selectedTabSnapshots) ? selectedTabSnapshots : [])
    .filter((t) => t?.url && /^https?:\/\//i.test(t.url))
    .map((t) => ({
      tabId: String(t.tabId || 'selected-tab'),
      url: t.url,
      title: t.title || t.domain || t.url,
      status: 'complete',
      accessStatus: 'accessible',
      metadata: {
        domain: t.domain || new URL(t.url).hostname,
        extractionStatus: t.extractedContent ? 'extracted' : 'not_requested',
      },
      extractedContent: t.extractedContent || null,
      userSelected: true,
      isActive: Boolean(t.isActive),
    }));

  const selectedOrigins = selectedTabsPayload
    .map((t) => {
      try {
        return `${new URL(t.url).origin}/*`;
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  if (!tabSnapshot || tabSnapshot.status === 'unavailable') {
    return {
      sessionId,
      source: 'chrome_extension',
      timestamp,
      availability: {
        status: 'unavailable',
        reason: tabSnapshot?.reason || 'No active browser tab detected.',
      },
      grantedPermissions: {
        origins: selectedOrigins,
        allowActiveTab: false,
        allowSelectedTabs: selectedTabsPayload.length > 0,
        allowNewTabs: false,
        extractionPermitted: false,
      },
      activeTab: null,
      selectedTabs: selectedTabsPayload,
      ...(cleanExplicitUrls.length > 0 ? { explicitUrls: cleanExplicitUrls } : {}),
      sources: selectedTabsPayload,
    };
  }

  if (tabSnapshot.status === 'permission_required') {
    return {
      sessionId,
      source: 'chrome_extension',
      timestamp,
      availability: {
        status: 'permission_required',
        reason: tabSnapshot.reason || 'Permission is required to inspect the active tab.',
      },
      grantedPermissions: {
        origins: selectedOrigins,
        allowActiveTab: false,
        allowSelectedTabs: selectedTabsPayload.length > 0,
        allowNewTabs: false,
        extractionPermitted: false,
      },
      activeTab: null,
      selectedTabs: selectedTabsPayload,
      ...(cleanExplicitUrls.length > 0 ? { explicitUrls: cleanExplicitUrls } : {}),
      sources: selectedTabsPayload,
    };
  }

  if (tabSnapshot.status === 'restricted') {
    return {
      sessionId,
      source: 'chrome_extension',
      timestamp,
      availability: {
        status: 'restricted',
        reason: tabSnapshot.reason || 'Current browser page is restricted.',
      },
      grantedPermissions: {
        origins: selectedOrigins,
        allowActiveTab: false,
        allowSelectedTabs: selectedTabsPayload.length > 0,
        allowNewTabs: false,
        extractionPermitted: false,
      },
      activeTab: null,
      selectedTabs: selectedTabsPayload,
      ...(cleanExplicitUrls.length > 0 ? { explicitUrls: cleanExplicitUrls } : {}),
      sources: selectedTabsPayload,
    };
  }

  const extStatus = extractionResult?.status || 'metadata_only';
  const extData = extractionResult?.data || null;
  const extractedContent = extData?.extractedContent
    ? extData.extractedContent.slice(0, MAX_EXTRACTED_TEXT_CHARS)
    : null;
  const selectedText = extData?.selectedText
    ? extData.selectedText.slice(0, MAX_SELECTED_TEXT_CHARS)
    : null;

  const activeTabPayload = {
    tabId: tabSnapshot.tabId || 'active-tab',
    url: extData?.url || tabSnapshot.url,
    title: extData?.title || tabSnapshot.title || tabSnapshot.domain,
    windowId: tabSnapshot.windowId ?? undefined,
    status: tabSnapshot.tabStatus || 'complete',
    favIconUrl: tabSnapshot.favIconUrl || null,
    accessStatus:
      extStatus === 'permission_required' ? 'permission_required' : 'accessible',
    metadata: {
      domain: tabSnapshot.domain,
      description: extData?.metaDescription || null,
      canonicalUrl: extData?.canonicalUrl || null,
      headings: Array.isArray(extData?.headings) ? extData.headings.slice(0, 30) : undefined,
      selectedText,
      links: Array.isArray(extData?.links) ? extData.links.slice(0, 20) : undefined,
      structuredData: extData?.structuredData || undefined,
      contentSizeBytes: extData?.contentSizeBytes ?? 0,
      extractionStatus: extStatus,
      extractionError: extractionResult?.errorMessage || null,
    },
    extractedContent,
    userSelected: true,
    isActive: true,
  };

  const origins = Array.from(
    new Set([
      ...(tabSnapshot.origin ? [`${tabSnapshot.origin}/*`] : []),
      ...selectedOrigins,
    ])
  );

  return {
    sessionId,
    source: 'chrome_extension',
    timestamp,
    availability: {
      status: extStatus === 'permission_required' ? 'permission_required' : 'accessible',
      reason: extractionResult?.errorMessage || null,
    },
    grantedPermissions: {
      origins,
      allowActiveTab: true,
      allowSelectedTabs: selectedTabsPayload.length > 0,
      allowNewTabs: false,
      extractionPermitted: extStatus === 'extracted',
    },
    activeTab: activeTabPayload,
    selectedTabs: selectedTabsPayload,
    ...(cleanExplicitUrls.length > 0 ? { explicitUrls: cleanExplicitUrls } : {}),
    sources: [activeTabPayload, ...selectedTabsPayload],
  };
}
