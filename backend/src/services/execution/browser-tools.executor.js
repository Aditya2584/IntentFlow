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

function executeExtractContent({ node, browserContext, resolvedInputs }) {
  const pageOutput = executeReadPage({ node, browserContext, resolvedInputs });
  return {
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
    const structuredSources = flattenUpstreamList(upstream, 'structuredSources');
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
  'browser.search_web': async ({ node, options }) => {
    return performWebSearch(
      {
        query: node.inputs?.query || '',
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

    const upstreamUrls = Array.isArray(resolvedInputs?.inputRef)
      ? resolvedInputs.inputRef
      : Array.isArray(resolvedInputs?.inputRef?.urls)
        ? resolvedInputs.inputRef.urls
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
      let navResult = null;
      if (typeof options?.tabNavigator === 'function') {
        navResult = await options.tabNavigator(url, { active: false });
      }
      const tabRecord = tracker.registerOpenedTab({
        url,
        finalUrl: navResult?.finalUrl || url,
        title: navResult?.title || null,
        tabId: navResult?.tabId || null,
        status: navResult?.status || 'loaded',
        error: navResult?.error || null,
      });
      openedTabs.push(tabRecord);
      sources.push({
        sourceId: tabRecord.sourceId,
        sourceKind: 'workflow_tab',
        tabId: tabRecord.tabId,
        url: tabRecord.url,
        title: tabRecord.title,
        domain: new URL(tabRecord.url).hostname,
        extractedContent: navResult?.extractedContent || null,
        metadata: null,
        extractionStatus: navResult?.extractedContent ? 'extracted' : 'not_requested',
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
  'browser.open_tab': async ({ node, browserContext, options }) => {
    const tracker =
      options?.tabTracker ||
      createWorkflowTabTracker({
        maxTabs: 5,
        originalActiveTab: browserContext?.activeTab || null,
      });
    const url = node.inputs?.url;
    if (!url || !isSupportedWebUrl(url)) {
      throw createToolExecutionError('open_tab requires a valid http:// or https:// URL.', 'INVALID_URL');
    }
    const tabRecord = tracker.registerOpenedTab({ url });
    return {
      tabId: tabRecord.tabId,
      url: tabRecord.url,
      title: tabRecord.title,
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

