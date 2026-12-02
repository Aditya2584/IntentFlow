import { isSupportedWebUrl } from '../browser/browser-context.schema.js';
import { assessTextAgainstResearchContext } from './research-context.service.js';

const MAX_HTML_BYTES = 200 * 1024;
const DEFAULT_CONCURRENCY = 3;
const DEFAULT_TIMEOUT_MS = 10000;

function isPrivateOrLoopbackHost(hostname) {
  const host = (hostname || '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  return false;
}

function normalizeUrlForDedupe(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch {
    return rawUrl.trim();
  }
}

export function extractUrlsFromText(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  return matches
    .map((u) => u.replace(/[.,;:!?]+$/, '').trim())
    .filter((u) => isSupportedWebUrl(u));
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

export function parseHtmlToReadablePage(html, finalUrl, maxChars = 10000) {
  const safeHtml = typeof html === 'string' ? html.slice(0, MAX_HTML_BYTES) : '';

  const titleMatch = safeHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 300) : '';

  const descMatch =
    safeHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
    safeHtml.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 600) : null;

  const headings = [];
  const headingRegex = /<(h[1-3])[^>]*>([\s\S]*?)<\/\1>/gi;
  let hMatch;
  while ((hMatch = headingRegex.exec(safeHtml)) !== null && headings.length < 25) {
    const cleanHeading = decodeHtmlEntities(hMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (cleanHeading) {
      headings.push({ level: hMatch[1].toLowerCase(), text: cleanHeading.slice(0, 200) });
    }
  }

  let structuredData = null;
  const ldMatch = safeHtml.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (ldMatch?.[1]) {
    try {
      const parsed = JSON.parse(ldMatch[1].slice(0, 15000));
      const item = Array.isArray(parsed) ? parsed[0] : parsed;
      if (item && typeof item === 'object') {
        structuredData = {
          schemaType: item['@type'] || null,
          name: item.name || null,
          price: item.offers?.price || item.offers?.[0]?.price || null,
          currency: item.offers?.priceCurrency || item.offers?.[0]?.priceCurrency || null,
        };
      }
    } catch {
      structuredData = null;
    }
  }

  const stripped = safeHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<input[^>]*>/gi, ' ')
    .replace(/<textarea[\s\S]*?<\/textarea>/gi, ' ')
    .replace(/<select[\s\S]*?<\/select>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(stripped)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);

  let domain = null;
  try {
    domain = new URL(finalUrl).hostname;
  } catch {
    domain = null;
  }

  return {
    title: title || domain || finalUrl,
    domain,
    description,
    headings,
    structuredData,
    extractedContent: text,
  };
}

export function collectMultipleSources({ node, browserContext, command = '' }) {
  const inputs = node?.inputs || {};
  const includeActiveTab = inputs.includeActiveTab !== false;
  const includeSelectedTabs = inputs.includeSelectedTabs !== false;

  const seenNormalized = new Set();
  const sources = [];
  let duplicateCount = 0;

  const addSource = (entry) => {
    if (!entry?.url || !isSupportedWebUrl(entry.url)) return;
    const norm = normalizeUrlForDedupe(entry.url);
    if (seenNormalized.has(norm)) {
      duplicateCount += 1;
      return;
    }
    seenNormalized.add(norm);
    const sourceId = `SRC-${sources.length + 1}`;
    let domain = entry.domain || null;
    if (!domain) {
      try {
        domain = new URL(entry.url).hostname;
      } catch {
        domain = null;
      }
    }
    sources.push({
      sourceId,
      sourceKind: entry.sourceKind,
      tabId: entry.tabId || null,
      url: entry.url,
      title: entry.title || domain || entry.url,
      domain,
      extractedContent: entry.extractedContent || null,
      metadata: entry.metadata || null,
      extractionStatus: entry.extractedContent ? 'extracted' : 'not_requested',
      timestamp: entry.timestamp || new Date().toISOString(),
      error: null,
    });
  };

  if (includeActiveTab && browserContext?.activeTab && browserContext.activeTab.accessStatus !== 'restricted') {
    const t = browserContext.activeTab;
    addSource({
      sourceKind: 'active_tab',
      tabId: t.tabId,
      url: t.url,
      title: t.title,
      domain: t.metadata?.domain,
      extractedContent: t.extractedContent || null,
      metadata: t.metadata || null,
      timestamp: browserContext.timestamp,
    });
  }

  if (includeSelectedTabs && Array.isArray(browserContext?.selectedTabs)) {
    for (const t of browserContext.selectedTabs) {
      if (!t.userSelected || t.accessStatus === 'restricted') continue;
      addSource({
        sourceKind: 'selected_tab',
        tabId: t.tabId,
        url: t.url,
        title: t.title,
        domain: t.metadata?.domain,
        extractedContent: t.extractedContent || null,
        metadata: t.metadata || null,
        timestamp: browserContext.timestamp,
      });
    }
  }

  if (Array.isArray(browserContext?.sources)) {
    for (const s of browserContext.sources) {
      if (!s.userSelected || s.accessStatus === 'restricted') continue;
      addSource({
        sourceKind: 'selected_tab',
        tabId: s.tabId,
        url: s.url,
        title: s.title,
        domain: s.metadata?.domain,
        extractedContent: s.extractedContent || null,
        metadata: s.metadata || null,
        timestamp: browserContext.timestamp,
      });
    }
  }

  const candidateUrls = [
    ...(Array.isArray(inputs.urls) ? inputs.urls : []),
    ...(Array.isArray(browserContext?.explicitUrls) ? browserContext.explicitUrls : []),
    ...extractUrlsFromText(command),
  ];

  for (const url of candidateUrls) {
    addSource({
      sourceKind: 'explicit_url',
      url,
      timestamp: new Date().toISOString(),
    });
  }

  return {
    sources,
    sourceUrls: sources.map((s) => s.url),
    duplicateCount,
  };
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(workers);
  return results;
}

async function defaultPageFetcher(url, { timeoutMs = DEFAULT_TIMEOUT_MS, maxCharsPerSource = 10000 }) {
  const parsed = new URL(url);
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    const err = new Error(`Access to private or local host "${parsed.hostname}" is restricted.`);
    err.code = 'RESTRICTED_HOST';
    throw err;
  }

  const response = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': 'IntentFlow-Research-Assistant/1.0 (Read-Only)',
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
    },
  });

  if (response.status === 401 || response.status === 403) {
    const err = new Error(`Page returned HTTP ${response.status} (access restricted or authentication required).`);
    err.code = 'ACCESS_RESTRICTED';
    throw err;
  }

  if (!response.ok) {
    const err = new Error(`Page returned HTTP ${response.status}.`);
    err.code = 'HTTP_FETCH_FAILED';
    throw err;
  }

  const finalUrl = response.url || url;
  if (!isSupportedWebUrl(finalUrl)) {
    const err = new Error('Redirect target uses an unsupported URL scheme.');
    err.code = 'UNSUPPORTED_REDIRECT';
    throw err;
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('text/') && !contentType.includes('xhtml') && !contentType.includes('json')) {
    const err = new Error(`Unsupported non-text content-type: ${contentType}`);
    err.code = 'UNSUPPORTED_CONTENT_TYPE';
    throw err;
  }

  const rawBody = await response.text();
  if (contentType.includes('text/plain')) {
    return {
      finalUrl,
      title: new URL(finalUrl).hostname,
      domain: new URL(finalUrl).hostname,
      description: null,
      headings: [],
      structuredData: null,
      extractedContent: rawBody.replace(/\s+/g, ' ').trim().slice(0, maxCharsPerSource),
    };
  }

  const parsedPage = parseHtmlToReadablePage(rawBody, finalUrl, maxCharsPerSource);
  return {
    finalUrl,
    ...parsedPage,
  };
}

export async function readMultiplePages(
  { sources, maxCharsPerSource = 10000, concurrency = DEFAULT_CONCURRENCY, timeoutMs = DEFAULT_TIMEOUT_MS },
  options = {}
) {
  if (!Array.isArray(sources) || sources.length === 0) {
    const err = new Error('No valid HTTP/HTTPS sources were provided for multi-page extraction.');
    err.code = 'NO_SOURCES_PROVIDED';
    throw err;
  }

  const fetcher = typeof options.pageFetcher === 'function' ? options.pageFetcher : defaultPageFetcher;

  const pages = await runWithConcurrency(sources, concurrency, async (source) => {
    const timestamp = new Date().toISOString();
    if (source.extractedContent && String(source.extractedContent).trim().length > 0) {
      const preContent = String(source.extractedContent).trim().slice(0, maxCharsPerSource);
      const preTitle = source.title || source.domain || source.url;
      const preRelevance = options.researchContext
        ? assessTextAgainstResearchContext(
            { title: preTitle, url: source.url, text: preContent },
            options.researchContext
          )
        : { relevant: true, score: 100, matchedEntities: [], reason: null };

      if (!preRelevance.relevant) {
        return {
          sourceId: source.sourceId,
          sourceKind: source.sourceKind,
          url: source.url,
          finalUrl: source.url,
          title: preTitle,
          domain: source.domain || null,
          description: source.metadata?.description || null,
          headings: source.metadata?.headings || [],
          structuredData: source.metadata?.structuredData || null,
          extractedContent: '',
          extractionStatus: 'irrelevant',
          relevanceAssessment: preRelevance,
          timestamp,
          error: {
            code: 'IRRELEVANT_PAGE',
            message: preRelevance.reason || 'Webpage content is unrelated to the research objective.',
          },
        };
      }

      return {
        sourceId: source.sourceId,
        sourceKind: source.sourceKind,
        url: source.url,
        finalUrl: source.url,
        title: preTitle,
        domain: source.domain || null,
        description: source.metadata?.description || null,
        headings: source.metadata?.headings || [],
        structuredData: source.metadata?.structuredData || null,
        extractedContent: preContent,
        extractionStatus: 'extracted',
        relevanceAssessment: preRelevance,
        timestamp,
        error: null,
      };
    }

    try {
      const fetched = await fetcher(source.url, { timeoutMs, maxCharsPerSource });
      const content = (fetched?.extractedContent || '').trim().slice(0, maxCharsPerSource);
      if (!content) {
        return {
          sourceId: source.sourceId,
          sourceKind: source.sourceKind,
          url: source.url,
          finalUrl: fetched?.finalUrl || source.url,
          title: fetched?.title || source.title,
          domain: fetched?.domain || source.domain,
          description: fetched?.description || null,
          headings: fetched?.headings || [],
          structuredData: fetched?.structuredData || null,
          extractedContent: '',
          extractionStatus: 'failed',
          timestamp,
          error: {
            code: 'EMPTY_PAGE_CONTENT',
            message: 'No readable text could be extracted from this webpage.',
          },
        };
      }

      const resolvedFinalUrl = fetched.finalUrl || source.url;
      const resolvedTitle = fetched.title || source.title;
      const relevanceAssessment = options.researchContext
        ? assessTextAgainstResearchContext(
            { title: resolvedTitle, url: resolvedFinalUrl, text: content },
            options.researchContext
          )
        : { relevant: true, score: 100, matchedEntities: [], reason: null };

      if (!relevanceAssessment.relevant) {
        return {
          sourceId: source.sourceId,
          sourceKind: source.sourceKind,
          url: source.url,
          finalUrl: resolvedFinalUrl,
          title: resolvedTitle,
          domain: fetched.domain || source.domain,
          description: fetched.description || null,
          headings: fetched.headings || [],
          structuredData: fetched.structuredData || null,
          extractedContent: '',
          extractionStatus: 'irrelevant',
          relevanceAssessment,
          timestamp,
          error: {
            code: 'IRRELEVANT_PAGE',
            message: relevanceAssessment.reason || 'Loaded webpage content is unrelated to the research objective.',
          },
        };
      }

      return {
        sourceId: source.sourceId,
        sourceKind: source.sourceKind,
        url: source.url,
        finalUrl: resolvedFinalUrl,
        title: resolvedTitle,
        domain: fetched.domain || source.domain,
        description: fetched.description || null,
        headings: fetched.headings || [],
        structuredData: fetched.structuredData || null,
        extractedContent: content,
        extractionStatus: 'extracted',
        relevanceAssessment,
        timestamp,
        error: null,
      };
    } catch (fetchError) {
      const isRestricted =
        fetchError?.code === 'ACCESS_RESTRICTED' || fetchError?.code === 'RESTRICTED_HOST';
      return {
        sourceId: source.sourceId,
        sourceKind: source.sourceKind,
        url: source.url,
        finalUrl: source.url,
        title: source.title,
        domain: source.domain,
        description: null,
        headings: [],
        structuredData: null,
        extractedContent: '',
        extractionStatus: isRestricted ? 'restricted' : 'failed',
        timestamp,
        error: {
          code: fetchError?.code || 'PAGE_FETCH_FAILED',
          message: fetchError?.message || 'Failed to read webpage.',
        },
      };
    }
  });

  const succeeded = pages.filter((p) => p.extractionStatus === 'extracted');
  const irrelevantPages = pages.filter((p) => p.extractionStatus === 'irrelevant');
  if (succeeded.length === 0) {
    const onlyIrrelevant = irrelevantPages.length > 0 && irrelevantPages.length === pages.length;
    const err = new Error(
      onlyIrrelevant
        ? 'None of the opened webpages matched the requested research objective.'
        : 'All target webpages failed extraction, were irrelevant, or were restricted.'
    );
    err.code = onlyIrrelevant ? 'NO_RELEVANT_PAGES_EXTRACTED' : 'ALL_SOURCES_FAILED';
    throw err;
  }

  return {
    pages,
    sourceUrls: succeeded.map((p) => p.url),
    succeededCount: succeeded.length,
    failedCount: pages.length - succeeded.length,
    irrelevantCount: irrelevantPages.length,
    rejectionReasons: irrelevantPages.map((p) => ({
      url: p.url,
      title: p.title,
      reason: p.error?.message || 'Irrelevant page content',
    })),
  };
}
