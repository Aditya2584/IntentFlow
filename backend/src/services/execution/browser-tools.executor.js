import { isSupportedWebUrl } from '../browser/browser-context.schema.js';
import { collectMultipleSources, readMultiplePages } from './multi-source-extractor.service.js';
import { compareExtractedSources, extractStructuredForSources } from './comparison-engine.service.js';
import { performWebSearch } from './web-search.service.js';
import { createWorkflowTabTracker } from './tab-manager.service.js';

export const READ_ONLY_BROWSER_TOOL_IDS = Object.freeze([
  'browser.get_active_tab',
  'browser.read_page',
  'browser.extract_content',
  'browser.get_page_metadata',
  'browser.get_selected_text',
  'browser.get_multiple_sources',
  'browser.read_multiple_pages',
  'browser.extract_structured_information',
  'browser.compare_sources',
  'browser.search_web',
  'browser.open_url',
  'browser.open_tab',
  'browser.navigate',
  'browser.get_tabs',
  'browser.close_tab',
]);

const READ_ONLY_BROWSER_TOOL_SET = new Set(READ_ONLY_BROWSER_TOOL_IDS);

export function isReadOnlyBrowserTool(toolId) {
  return typeof toolId === 'string' && READ_ONLY_BROWSER_TOOL_SET.has(toolId);
}

function createToolExecutionError(message, code = 'TOOL_EXECUTION_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function getVerifiedActiveTab(browserContext) {
  const activeTab = browserContext?.activeTab;
  if (!activeTab) {
    throw createToolExecutionError(
      'No active tab was provided in browserContext.',
      'ACTIVE_TAB_UNAVAILABLE'
    );
  }

  if (!isSupportedWebUrl(activeTab.url)) {
    throw createToolExecutionError(
      'Active tab URL is restricted or unsupported for browser execution.',
      'RESTRICTED_PAGE'
    );
  }

  if (activeTab.accessStatus === 'restricted') {
    throw createToolExecutionError(
      'Active tab is marked restricted and cannot be inspected.',
      'RESTRICTED_PAGE'
    );
  }

  return activeTab;
}

function validateUpstreamRefOutput(node, resolvedInputs) {
  const ref = node?.inputs?.inputRef;
  const refs = node?.inputs?.inputRefs;

  if (Array.isArray(refs) && refs.length > 0) {
    const upstreamList = resolvedInputs?.inputRefs;
    if (!Array.isArray(upstreamList) || upstreamList.length !== refs.length) {
      throw createToolExecutionError(
        `Missing one or more upstream outputs for multi-input node "${node.nodeId}".`,
        'MISSING_UPSTREAM_OUTPUT'
      );
    }
    return upstreamList;
  }

  if (!ref) {
    return null;
  }

  const upstream = resolvedInputs?.inputRef;
  if (upstream === undefined || upstream === null) {
    throw createToolExecutionError(
      `Missing upstream output from node ${ref.sourceNodeId}.${ref.outputField}.`,
      'MISSING_UPSTREAM_OUTPUT'
    );
  }

  return upstream;
}

function flattenUpstreamList(upstream, nestedKey) {
  if (!upstream) return [];
  if (!Array.isArray(upstream)) {
    return Array.isArray(upstream?.[nestedKey]) ? upstream[nestedKey] : [];
  }
  const items = [];
  for (const entry of upstream) {
    if (Array.isArray(entry)) {
      items.push(...entry);
    } else if (entry && typeof entry === 'object' && Array.isArray(entry[nestedKey])) {
      items.push(...entry[nestedKey]);
    } else if (entry !== null && entry !== undefined) {
      items.push(entry);
    }
  }
  return items;
}

function executeGetActiveTab({ browserContext }) {
  const activeTab = getVerifiedActiveTab(browserContext);
  let domain = activeTab.metadata?.domain || null;
  if (!domain) {
    try {
      domain = new URL(activeTab.url).hostname;
    } catch {
      domain = null;
    }
  }

  return {
    tabId: activeTab.tabId,
    url: activeTab.url,
    title: activeTab.title || domain || activeTab.url,
    metadata: {
      domain,
      description: activeTab.metadata?.description || null,
      canonicalUrl: activeTab.metadata?.canonicalUrl || null,
      windowId: activeTab.windowId ?? null,
      status: activeTab.status || 'complete',
      accessStatus: activeTab.accessStatus || 'accessible',
      extractionStatus: activeTab.metadata?.extractionStatus || null,
      headings: activeTab.metadata?.headings || [],
      structuredData: activeTab.metadata?.structuredData || null,
      selectedText: activeTab.metadata?.selectedText || null,
      links: activeTab.metadata?.links || [],
    },
  };
}

function executeReadPage({ node, browserContext, resolvedInputs }) {
  validateUpstreamRefOutput(node, resolvedInputs);
  const activeTab = getVerifiedActiveTab(browserContext);

  const maxChars = Number.isInteger(node.inputs?.maxChars) ? node.inputs.maxChars : 12000;
  const rawContent = typeof activeTab.extractedContent === 'string' ? activeTab.extractedContent.trim() : '';
  const headings = Array.isArray(activeTab.metadata?.headings) ? activeTab.metadata.headings : [];
  const description = activeTab.metadata?.description?.trim() || '';
  const selectedText = activeTab.metadata?.selectedText?.trim() || '';
  const structuredData = activeTab.metadata?.structuredData || null;

  if (!rawContent && headings.length === 0 && !description && !selectedText) {
    const extErr = activeTab.metadata?.extractionError;
    const extStatus = activeTab.metadata?.extractionStatus;
    const isPermissionRequired =
      activeTab.accessStatus === 'permission_required' ||
      extStatus === 'permission_required' ||
      browserContext?.grantedPermissions?.extractionPermitted === false;

    throw createToolExecutionError(
      extErr ||
      (isPermissionRequired
        ? 'Page content could not be read because site access permission has not been granted.'
        : 'No extractable visible text content is available from the active webpage.'),
      isPermissionRequired ? 'BROWSER_PERMISSION_REQUIRED' : 'PAGE_CONTENT_UNAVAILABLE'
    );
  }

  const combinedParts = [];
  if (rawContent) {
    combinedParts.push(rawContent);
  } else {
    if (description) combinedParts.push(`Description: ${description}`);
    if (headings.length > 0) combinedParts.push(`Headings: ${headings.map((h) => h.text).join(' | ')}`);
    if (selectedText) combinedParts.push(`Selected Text: ${selectedText}`);
  }

  const content = combinedParts.join('\n\n').slice(0, maxChars);

  return {
    content,
    url: activeTab.url,
    title: activeTab.title || activeTab.metadata?.domain || activeTab.url,
    contentLength: content.length,
    extractionStatus: activeTab.metadata?.extractionStatus || 'extracted',
    metadata: {
      domain: activeTab.metadata?.domain || null,
      description: description || null,
      headings,
      structuredData,
      selectedText: selectedText || null,
    },
  };
}

function normalizeUrlKey(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href.toLowerCase();
  } catch {
    return String(rawUrl || '').trim().replace(/\/$/, '').toLowerCase();
  }
}

function findPreExtractedTabForUrl(url, browserContext) {
  if (!url || !browserContext) return null;
  const targetKey = normalizeUrlKey(url);
  const candidates = [
    ...(Array.isArray(browserContext.selectedTabs) ? browserContext.selectedTabs : []),
    ...(Array.isArray(browserContext.sources) ? browserContext.sources : []),
  ];
  return (
    candidates.find(
      (t) =>
        t &&
        t.accessStatus !== 'restricted' &&
        t.extractedContent &&
        String(t.extractedContent).trim().length > 0 &&
        normalizeUrlKey(t.url) === targetKey
    ) || null
  );
}

function resolveTabRecordFromUpstream(upstream, options) {
  if (!upstream) return null;
  if (typeof upstream === 'object' && (upstream.finalUrl || upstream.url)) {
    return upstream;
  }
  const tabId = typeof upstream === 'string' ? upstream : upstream?.tabId;
  if (!tabId || !options?.tabTracker) return null;
  const tabs = options.tabTracker.getTabsSnapshot();
  return tabs.find((t) => t.tabId === tabId) || null;
}

async function executeExtractContent({ node, browserContext, resolvedInputs, options }) {
  const upstream = resolvedInputs?.inputRef;
  const resolvedTab = resolveTabRecordFromUpstream(upstream, options);
  const upstreamUrl = resolvedTab?.finalUrl || resolvedTab?.url || null;
  const activeUrl = browserContext?.activeTab?.url || null;
  const refSourceId = String(node?.inputs?.inputRef?.sourceNodeId || '');
  const isFromNewTabNode = refSourceId.includes('navigate') || refSourceId.includes('open_tab');

  if (isFromNewTabNode && (!upstreamUrl || !isSupportedWebUrl(upstreamUrl) || upstreamUrl === activeUrl)) {
    throw createToolExecutionError(
      'Target extraction failed because no valid navigated tab URL distinct from the active page was available.',
      'TARGET_TAB_EXTRACTION_FAILED'
    );
  }

  if (upstreamUrl && isSupportedWebUrl(upstreamUrl) && upstreamUrl !== activeUrl) {
    const preTab = findPreExtractedTabForUrl(upstreamUrl, browserContext);
    const readRes = await readMultiplePages(
      {
        sources: [
          {
            sourceId: `SRC-${node.nodeId}`,
            sourceKind: 'workflow_tab',
            tabId: resolvedTab?.tabId || upstream?.tabId || preTab?.tabId || null,
            url: upstreamUrl,
            title: resolvedTab?.title || upstream?.title || preTab?.title || upstreamUrl,
            domain: (() => {
              try {
                return new URL(upstreamUrl).hostname;
              } catch {
                return null;
              }
            })(),
            extractedContent:
              resolvedTab?.extractedContent || upstream?.extractedContent || preTab?.extractedContent || null,
          },
        ],
      },
      options
    );
    const page = readRes.pages?.[0];
    const resolvedTitle = page?.title || resolvedTab?.title || upstreamUrl;
    const resolvedUrl = page?.finalUrl || page?.url || upstreamUrl;
    const resolvedContent = page?.extractedContent || '';
    return {
      content: resolvedContent,
      url: resolvedUrl,
      title: resolvedTitle,
      extracted: {
        extractionGoal: node.inputs?.extractionGoal || 'Extract visible page information',
        url: resolvedUrl,
        title: resolvedTitle,
        content: resolvedContent,
        headings: page?.headings || [],
        structuredData: page?.structuredData || null,
      },
    };
  }

  const pageOutput = executeReadPage({ node, browserContext, resolvedInputs });
  return {
    content: pageOutput.content,
    url: pageOutput.url,
    title: pageOutput.title,
    extracted: {
      extractionGoal: node.inputs?.extractionGoal || 'Extract visible page information',
      url: pageOutput.url,
      title: pageOutput.title,
      content: pageOutput.content,
      headings: pageOutput.metadata?.headings || [],
      structuredData: pageOutput.metadata?.structuredData || null,
    },
  };
}

function executeGetPageMetadata({ node, browserContext, resolvedInputs }) {
  validateUpstreamRefOutput(node, resolvedInputs);
  const tabOutput = executeGetActiveTab({ browserContext });
  return {
    metadata: {
      url: tabOutput.url,
      title: tabOutput.title,
      ...tabOutput.metadata,
    },
  };
}

function executeGetSelectedText({ node, browserContext, resolvedInputs }) {
  validateUpstreamRefOutput(node, resolvedInputs);
  const activeTab = getVerifiedActiveTab(browserContext);
  const maxChars = Number.isInteger(node.inputs?.maxChars) ? node.inputs.maxChars : 4000;
  const selectedText = (activeTab.metadata?.selectedText || '').trim().slice(0, maxChars);

  if (!selectedText) {
    throw createToolExecutionError(
      'No text is currently selected on the active webpage.',
      'SELECTED_TEXT_EMPTY'
    );
  }

  return {
    selectedText,
    url: activeTab.url,
    title: activeTab.title || activeTab.url,
  };
}

function normalizeUrlKeyForCompare(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch {
    return String(rawUrl || '').trim();
  }
}

function selectDistinctTargetUrl({ inputUrl = null, upstreamRef = null, activeTabUrl = null }) {
  const activeKey = activeTabUrl ? normalizeUrlKeyForCompare(activeTabUrl) : null;
  const candidates = [];
  if (typeof inputUrl === 'string' && inputUrl.trim()) {
    candidates.push(inputUrl.trim());
  }
  if (Array.isArray(upstreamRef)) {
    for (const item of upstreamRef) {
      if (typeof item === 'string') candidates.push(item.trim());
      else if (item?.url) candidates.push(String(item.url).trim());
    }
  } else if (upstreamRef && typeof upstreamRef === 'object') {
    if (typeof upstreamRef.url === 'string') candidates.push(upstreamRef.url.trim());
    if (Array.isArray(upstreamRef.urls)) {
      for (const u of upstreamRef.urls) {
        if (typeof u === 'string') candidates.push(u.trim());
      }
    }
    if (Array.isArray(upstreamRef.results)) {
      for (const r of upstreamRef.results) {
        if (typeof r?.url === 'string') candidates.push(r.url.trim());
      }
    }
  } else if (typeof upstreamRef === 'string') {
    candidates.push(upstreamRef.trim());
  }

  for (const candidate of candidates) {
    if (!isSupportedWebUrl(candidate)) continue;
    if (activeKey && normalizeUrlKeyForCompare(candidate) === activeKey) continue;
    return candidate;
  }
  return null;
}

export const READ_ONLY_BROWSER_EXECUTORS = Object.freeze({
  'browser.get_active_tab': executeGetActiveTab,
  'browser.read_page': executeReadPage,
  'browser.extract_content': executeExtractContent,
  'browser.get_page_metadata': executeGetPageMetadata,
  'browser.get_selected_text': executeGetSelectedText,
  'browser.get_multiple_sources': ({ node, browserContext, command }) =>
    collectMultipleSources({ node, browserContext, command }),
  'browser.read_multiple_pages': async ({ node, resolvedInputs, options }) => {
    const upstream = validateUpstreamRefOutput(node, resolvedInputs);
    return readMultiplePages(
      {
        sources: flattenUpstreamList(upstream, 'sources'),
        maxCharsPerSource: node.inputs?.maxCharsPerSource || 10000,
        concurrency: node.inputs?.concurrency || 3,
        timeoutMs: node.inputs?.timeoutMs || 10000,
      },
      options
    );
  },
  'browser.extract_structured_information': async ({ node, resolvedInputs, command, options }) => {
    const upstream = validateUpstreamRefOutput(node, resolvedInputs);
    return extractStructuredForSources(
      {
        pages: flattenUpstreamList(upstream, 'pages'),
        criteria: node.inputs?.criteria || [],
        objective: node.inputs?.objective || 'Extract structured attributes',
        command,
        researchContext: options?.researchContext || null,
      },
      options
    );
  },
  'browser.compare_sources': async ({ node, resolvedInputs, options }) => {
    const upstream = validateUpstreamRefOutput(node, resolvedInputs);
    let structuredSources = flattenUpstreamList(upstream, 'structuredSources').filter(
      (item) => item && typeof item === 'object' && (item.subjectName || item.attributes)
    );
    if (structuredSources.length === 0) {
      const upstreamArr = Array.isArray(upstream) ? upstream : [upstream];
      structuredSources = upstreamArr
        .map((entry, idx) => {
          const ext = entry?.extracted || entry;
          if (!ext || typeof ext !== 'object' || (!ext.url && !ext.content && !ext.title)) return null;
          const domain = (() => {
            try {
              return ext.url ? new URL(ext.url).hostname : null;
            } catch {
              return null;
            }
          })();
          return {
            sourceId: `SRC-${idx + 1}`,
            sourceUrl: ext.url || null,
            sourceTitle: ext.title || domain || `Source ${idx + 1}`,
            domain,
            subjectName: ext.title || domain || `Source ${idx + 1}`,
            attributes: ext.structuredData?.price
              ? [{ criterion: 'Price', value: String(ext.structuredData.price), status: 'found' }]
              : [],
            summary: String(ext.content || '').slice(0, 400),
          };
        })
        .filter(Boolean);
    }
    const failedSources = Array.isArray(upstream)
      ? upstream.flatMap((u) => (Array.isArray(u?.failedSources) ? u.failedSources : []))
      : upstream?.failedSources || [];
    const rejectedSources = Array.isArray(upstream)
      ? upstream.flatMap((u) => (Array.isArray(u?.rejectedSources) ? u.rejectedSources : []))
      : upstream?.rejectedSources || [];
    return compareExtractedSources(
      {
        structuredSources,
        failedSources,
        rejectedSources,
        criteria: node.inputs?.criteria || upstream?.criteria || [],
        objective: node.inputs?.objective || 'Compare sources',
        recommend: Boolean(node.inputs?.recommend),
        researchContext: options?.researchContext || null,
      },
      options
    );
  },
  'browser.search_web': async ({ node, resolvedInputs, options }) => {
    let query = node.inputs?.query || '';
    if (!query && resolvedInputs?.inputRef) {
      const refVal = resolvedInputs.inputRef;
      if (Array.isArray(refVal) && refVal.length > 0) {
        const first = refVal[0];
        query = String(first?.productName || first?.name || first?.title || first?.transactionId || first?.orderId || '').trim();
      } else if (typeof refVal === 'string') {
        query = refVal.trim();
      }
    }
    return performWebSearch(
      {
        query,
        maxResults: node.inputs?.maxResults || 3,
        preferOfficialDocs: Boolean(node.inputs?.preferOfficialDocs),
        needsFreshInfo: Boolean(node.inputs?.needsFreshInfo),
      },
      options
    );
  },
  'browser.open_url': async ({ node, browserContext, resolvedInputs, options }) => {
    const tracker =
      options?.tabTracker ||
      createWorkflowTabTracker({
        maxTabs: 5,
        originalActiveTab: browserContext?.activeTab || null,
      });

    const extractUrlCandidate = (x) =>
      typeof x === 'string' ? x : x?.url || x?.productUrl || x?.website || null;
    const rawUpstream = resolvedInputs?.inputRef ?? resolvedInputs?.inputDataRef;
    const upstreamUrls = Array.isArray(rawUpstream)
      ? rawUpstream.map(extractUrlCandidate).filter(Boolean)
      : Array.isArray(rawUpstream?.urls)
        ? rawUpstream.urls
        : Array.isArray(rawUpstream?.records)
          ? rawUpstream.records.map(extractUrlCandidate).filter(Boolean)
          : [];
    const directUrls = node.inputs?.url ? [node.inputs.url] : [];
    const candidateUrls = Array.from(new Set([...directUrls, ...upstreamUrls])).filter((u) =>
      isSupportedWebUrl(u)
    );

    const openedTabs = [];
    const sources = [];

    if (
      node.inputs?.includeActiveTab === true &&
      browserContext?.activeTab &&
      browserContext.activeTab.accessStatus !== 'restricted'
    ) {
      const t = browserContext.activeTab;
      sources.push({
        sourceId: 'SRC-ACTIVE',
        sourceKind: 'active_tab',
        tabId: t.tabId,
        url: t.url,
        title: t.title || t.url,
        domain: t.metadata?.domain || new URL(t.url).hostname,
        extractedContent: t.extractedContent || null,
        metadata: t.metadata || null,
        extractionStatus: t.extractedContent ? 'extracted' : 'not_requested',
        timestamp: browserContext.timestamp || new Date().toISOString(),
        error: null,
      });
    }

    for (const url of candidateUrls) {
      const preTab = findPreExtractedTabForUrl(url, browserContext);
      let navResult = null;
      if (!preTab?.extractedContent && typeof options?.tabNavigator === 'function') {
        navResult = await options.tabNavigator(url, { active: false });
      }
      const tabRecord = tracker.registerOpenedTab({
        url,
        finalUrl: navResult?.finalUrl || url,
        title: navResult?.title || preTab?.title || null,
        tabId: navResult?.tabId || preTab?.tabId || null,
        status: navResult?.status || 'loaded',
        error: navResult?.error || null,
      });
      openedTabs.push(tabRecord);
      const resolvedContent = navResult?.extractedContent || preTab?.extractedContent || null;
      sources.push({
        sourceId: tabRecord.sourceId,
        sourceKind: 'workflow_tab',
        tabId: tabRecord.tabId,
        url: tabRecord.url,
        title: tabRecord.title,
        domain: new URL(tabRecord.url).hostname,
        extractedContent: resolvedContent,
        metadata: preTab?.metadata || null,
        extractionStatus: resolvedContent ? 'extracted' : 'not_requested',
        timestamp: tabRecord.openedAt,
        error: tabRecord.error,
      });
    }

    return {
      tabs: openedTabs,
      sources,
      sourceUrls: sources.map((s) => s.url),
      urls: candidateUrls,
    };
  },
  'browser.open_tab': async ({ node, browserContext, resolvedInputs, options }) => {
    if (browserContext?.grantedPermissions && browserContext.grantedPermissions.allowNewTabs === false) {
      throw createToolExecutionError(
        'Browser permissions do not permit opening new tabs.',
        'NEW_TAB_PERMISSION_DENIED'
      );
    }

    const tracker =
      options?.tabTracker ||
      createWorkflowTabTracker({
        maxTabs: 5,
        originalActiveTab: browserContext?.activeTab || null,
      });

    const url = selectDistinctTargetUrl({
      inputUrl: node.inputs?.url,
      upstreamRef: resolvedInputs?.inputRef,
      activeTabUrl: browserContext?.activeTab?.url || null,
    });
    if (!url || !isSupportedWebUrl(url)) {
      throw createToolExecutionError(
        'No suitable target URL distinct from the active page was found.',
        'NO_SUITABLE_TARGET_URL'
      );
    }

    let navResult = null;
    if (typeof options?.tabNavigator === 'function') {
      navResult = await options.tabNavigator(url, { active: Boolean(node.inputs?.active) });
      if (navResult?.error || navResult?.status === 'failed') {
        throw createToolExecutionError(
          navResult.error || `Failed to open research tab for "${url}".`,
          'TAB_CREATION_FAILED'
        );
      }
    }

    const tabRecord = tracker.registerOpenedTab({
      url,
      finalUrl: navResult?.finalUrl || url,
      title: navResult?.title || null,
      tabId: navResult?.tabId || null,
      status: navResult?.status || 'loaded',
      error: navResult?.error || null,
    });
    return {
      tabId: tabRecord.tabId,
      url: tabRecord.url,
      title: tabRecord.title,
      extractedContent: navResult?.extractedContent || null,
    };
  },
  'browser.navigate': async ({ node, browserContext, resolvedInputs, options }) => {
    const upstream = resolvedInputs?.inputRef;
    const trackerTab = resolveTabRecordFromUpstream(upstream, options);
    const url = selectDistinctTargetUrl({
      inputUrl: node.inputs?.url,
      upstreamRef: trackerTab || upstream,
      activeTabUrl: browserContext?.activeTab?.url || null,
    });
    if (!url || !isSupportedWebUrl(url)) {
      throw createToolExecutionError(
        'navigate requires a valid target URL distinct from the active page.',
        'INVALID_URL'
      );
    }
    let navResult = null;
    if (typeof options?.tabNavigator === 'function') {
      navResult = await options.tabNavigator(url, { active: true });
      if (navResult?.error || navResult?.status === 'failed') {
        throw createToolExecutionError(
          navResult.error || `Failed to navigate to "${url}".`,
          'NAVIGATION_FAILED'
        );
      }
    }
    return {
      tabId: trackerTab?.tabId || upstream?.tabId || (typeof upstream === 'string' ? upstream : null) || navResult?.tabId || 'tab-nav',
      url,
      finalUrl: navResult?.finalUrl || url,
      title: navResult?.title || trackerTab?.title || upstream?.title || url,
      status: navResult?.status || 'navigated',
      extractedContent: navResult?.extractedContent || trackerTab?.extractedContent || upstream?.extractedContent || null,
    };
  },
  'browser.get_tabs': ({ browserContext, options }) => {
    const trackerTabs = options?.tabTracker ? options.tabTracker.getTabsSnapshot() : [];
    const selected = Array.isArray(browserContext?.selectedTabs) ? browserContext.selectedTabs : [];
    const tabs = [...trackerTabs, ...selected];
    return {
      tabs,
      count: tabs.length,
    };
  },
  'browser.close_tab': ({ node, options }) => {
    const tracker = options?.tabTracker;
    if (!tracker) {
      return { closedTabs: [], count: 0 };
    }
    if (node.inputs?.tabId) {
      const closed = tracker.closeWorkflowTab(node.inputs.tabId);
      return { closedTabs: [closed], count: 1 };
    }
    const closedTabs = tracker.closeAllWorkflowTabs();
    return { closedTabs, count: closedTabs.length };
  },
});

export function executeReadOnlyBrowserNode({
  node,
  browserContext,
  resolvedInputs = {},
  command = '',
  options = {},
}) {
  if (!isReadOnlyBrowserTool(node?.toolId)) {
    throw createToolExecutionError(
      `Tool "${node?.toolId || 'unknown'}" is not an allowlisted read-only browser tool.`,
      'UNSAFE_TOOL_EXECUTION_BLOCKED'
    );
  }

  const executor = READ_ONLY_BROWSER_EXECUTORS[node.toolId];
  return executor({ node, browserContext, resolvedInputs, command, options });
}

