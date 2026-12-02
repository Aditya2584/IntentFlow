import { isSupportedWebUrl } from '../browser/browser-context.schema.js';
import { collectMultipleSources, readMultiplePages } from './multi-source-extractor.service.js';
import { compareExtractedSources, extractStructuredForSources } from './comparison-engine.service.js';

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
    const sources = validateUpstreamRefOutput(node, resolvedInputs);
    return readMultiplePages(
      {
        sources: Array.isArray(sources) ? sources : sources?.sources || [],
        maxCharsPerSource: node.inputs?.maxCharsPerSource || 10000,
        concurrency: node.inputs?.concurrency || 3,
        timeoutMs: node.inputs?.timeoutMs || 10000,
      },
      options
    );
  },
  'browser.extract_structured_information': async ({ node, resolvedInputs, command, options }) => {
    const pages = validateUpstreamRefOutput(node, resolvedInputs);
    return extractStructuredForSources(
      {
        pages: Array.isArray(pages) ? pages : pages?.pages || [],
        criteria: node.inputs?.criteria || [],
        objective: node.inputs?.objective || 'Extract structured attributes',
        command,
      },
      options
    );
  },
  'browser.compare_sources': async ({ node, resolvedInputs, options }) => {
    const upstream = validateUpstreamRefOutput(node, resolvedInputs);
    const structuredSources = Array.isArray(upstream) ? upstream : upstream?.structuredSources || [];
    const failedSources = upstream?.failedSources || [];
    return compareExtractedSources(
      {
        structuredSources,
        failedSources,
        criteria: node.inputs?.criteria || upstream?.criteria || [],
        objective: node.inputs?.objective || 'Compare sources',
        recommend: Boolean(node.inputs?.recommend),
      },
      options
    );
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

