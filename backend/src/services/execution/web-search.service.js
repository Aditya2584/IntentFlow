import { isSupportedWebUrl } from '../browser/browser-context.schema.js';
import { assessTextAgainstResearchContext } from './research-context.service.js';

const DEFAULT_SEARCH_TIMEOUT_MS = 8000;
const MAX_ALLOWED_SEARCH_RESULTS = 8;
const MIN_RELEVANCE_SCORE = 28;

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'about', 'all', 'as', 'at', 'be', 'based', 'best', 'between',
  'by', 'can', 'compare', 'comparing', 'comparison', 'current', 'differ', 'difference',
  'differences', 'do', 'does', 'doc', 'docs', 'documentation', 'explain', 'features',
  'find', 'for', 'free', 'from', 'good', 'guide', 'how', 'in', 'into', 'is', 'it', 'its',
  'latest', 'main', 'me', 'most', 'official', 'of', 'on', 'open', 'or', 'overview', 'page',
  'pages', 'popular', 'price', 'pricing', 'recent', 'research', 'show', 'sources', 'summarise',
  'summarize', 'summary', 'tell', 'than', 'that', 'the', 'their', 'them', 'these', 'this',
  'three', 'to', 'tools', 'two', 'under', 'use', 'using', 'vs', 'versus', 'what', 'which',
  'with', 'websites',
]);

const OFFICIAL_DOC_CATALOG = [
  {
    name: 'React',
    entityTerms: ['react', 'reactjs', 'server components', 'rsc'],
    officialDomains: ['react.dev', 'legacy.reactjs.org'],
    knownPages: [
      {
        keywords: ['server', 'component', 'components', 'rsc', 'client'],
        title: 'Server Components – React Official Documentation',
        url: 'https://react.dev/reference/rsc/server-components',
      },
      {
        keywords: ['hooks', 'usestate', 'useeffect'],
        title: 'Built-in React Hooks – React Official Documentation',
        url: 'https://react.dev/reference/react/hooks',
      },
    ],
    fallbackRoot: 'https://react.dev/reference/react',
  },
  {
    name: 'MongoDB',
    entityTerms: ['mongodb', 'mongo', 'aggregation', 'pipeline'],
    officialDomains: ['www.mongodb.com', 'mongodb.com'],
    knownPages: [
      {
        keywords: ['aggregation', 'aggregate', 'pipeline', 'match', 'group'],
        title: 'Aggregation Operations – MongoDB Manual',
        url: 'https://www.mongodb.com/docs/manual/aggregation/',
      },
    ],
    fallbackRoot: 'https://www.mongodb.com/docs/manual/',
  },
  {
    name: 'Next.js',
    entityTerms: ['nextjs', 'next.js'],
    officialDomains: ['nextjs.org'],
    knownPages: [
      {
        keywords: ['server', 'components', 'app'],
        title: 'Server Components – Next.js Documentation',
        url: 'https://nextjs.org/docs/app/building-your-application/rendering/server-components',
      },
    ],
    fallbackRoot: 'https://nextjs.org/docs',
  },
  {
    name: 'Node.js',
    entityTerms: ['nodejs', 'node.js'],
    officialDomains: ['nodejs.org'],
    knownPages: [],
    fallbackRoot: 'https://nodejs.org/en/docs',
  },
  {
    name: 'MDN Web Docs',
    entityTerms: ['mdn', 'javascript', 'css', 'html', 'fetch'],
    officialDomains: ['developer.mozilla.org'],
    knownPages: [],
    fallbackRoot: 'https://developer.mozilla.org/en-US/docs/Web',
  },
];

const THIRD_PARTY_OR_COMMUNITY_DOMAINS = [
  'github.com',
  'medium.com',
  'dev.to',
  'hashnode.dev',
  'stackoverflow.com',
  'geeksforgeeks.org',
  'w3schools.com',
  'freecodecamp.org',
  'reddit.com',
  'news.ycombinator.com',
];

export function extractQueryKeywords(query) {
  const tokens = String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9.+_-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

export function buildFocusedFallbackQuery(query, researchContext = null) {
  const keywords = extractQueryKeywords(query);
  const geo = researchContext?.geographicConstraints?.[0];
  const base = keywords.slice(0, 4).join(' ');
  if (geo && !base.toLowerCase().includes(geo.toLowerCase())) {
    return `${base} ${geo}`.trim();
  }
  return base;
}

export function buildFallbackQueries(query, researchContext = null) {
  const seen = new Set([String(query || '').trim().toLowerCase()]);
  const fallbacks = [];

  const addCandidate = (q) => {
    const clean = String(q || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      fallbacks.push(clean);
    }
  };

  addCandidate(buildFocusedFallbackQuery(query, researchContext));

  const keywords = extractQueryKeywords(query).filter((k) => !/^\d+$/.test(k));
  if (keywords.length >= 2) {
    addCandidate(keywords.slice(0, 2).join(' '));
  }

  return fallbacks.slice(0, 2);
}

function matchOfficialCatalogEntry(query) {
  const lower = String(query || '').toLowerCase();
  for (const entry of OFFICIAL_DOC_CATALOG) {
    if (entry.entityTerms.some((term) => lower.includes(term))) {
      return entry;
    }
  }
  return null;
}

function isOfficialDomainForQuery(url, catalogEntry) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (catalogEntry) {
      return catalogEntry.officialDomains.some(
        (d) => host === d || host.endsWith(`.${d}`)
      );
    }
    if (THIRD_PARTY_OR_COMMUNITY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
      return false;
    }
    return /^docs\./i.test(host) || /\.gov(\.[a-z]{2})?$/i.test(host) || /\.edu(\.[a-z]{2})?$/i.test(host);
  } catch {
    return false;
  }
}

export function classifySourceAuthority(url, catalogEntry = null) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (isOfficialDomainForQuery(url, catalogEntry)) {
      return 'official';
    }
    if (host.includes('wikipedia.org')) {
      return 'reference';
    }
    if (THIRD_PARTY_OR_COMMUNITY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
      return 'third_party';
    }
    return 'third_party';
  } catch {
    return 'third_party';
  }
}

function normalizeSearchUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    if (!isSupportedWebUrl(parsed.href)) return null;
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Deterministically score a candidate search result for relevance against the query keywords
 * and requested authority. Rejects unrelated pages before opening or extracting them.
 */
const NON_EXTRACTABLE_VIDEO_SOCIAL_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'instagram.com',
  'www.instagram.com',
  'tiktok.com',
  'www.tiktok.com',
]);

export function evaluateSearchResultRelevance(
  item,
  { query, keywords = null, preferOfficialDocs = false, catalogEntry = null, researchContext = null } = {}
) {
  const cleanUrl = normalizeSearchUrl(item?.url || '');
  if (!cleanUrl) {
    return { relevant: false, relevanceScore: 0, authorityType: 'third_party', reason: 'Invalid URL' };
  }

  try {
    const host = new URL(cleanUrl).hostname.toLowerCase();
    const queryLower = String(query || '').toLowerCase();
    const explicitlyWantsVideoOrSocial = /\b(youtube|video|facebook|instagram|tiktok)\b/.test(queryLower);
    if (!explicitlyWantsVideoOrSocial && NON_EXTRACTABLE_VIDEO_SOCIAL_HOSTS.has(host)) {
      return {
        relevant: false,
        relevanceScore: 0,
        authorityType: 'third_party',
        reason: `Non-article video/social domain (${host}) cannot be reliably extracted as text.`,
      };
    }
  } catch {
    // ignore URL parse error; handled above
  }

  if (researchContext?.targetEntities?.length > 0) {
    const entityCheck = assessTextAgainstResearchContext(
      {
        title: item.title || '',
        url: cleanUrl,
        text: item.snippet || '',
        publishedAt: item.publishedAt || null,
      },
      researchContext
    );
    if (!entityCheck.relevant) {
      return {
        relevant: false,
        relevanceScore: entityCheck.score,
        authorityType: classifySourceAuthority(cleanUrl, catalogEntry),
        matchedKeywords: entityCheck.matchedEntities,
        reason: entityCheck.reason,
      };
    }
  }

  const kw = Array.isArray(keywords) && keywords.length > 0 ? keywords : extractQueryKeywords(query);
  const titleLower = String(item.title || '').toLowerCase();
  const urlLower = cleanUrl.toLowerCase();
  const snippetLower = String(item.snippet || '').toLowerCase();
  const combined = `${titleLower} ${urlLower} ${snippetLower}`;

  const authorityType = item.authorityType || classifySourceAuthority(cleanUrl, catalogEntry);

  if (kw.length === 0) {
    return { relevant: true, relevanceScore: 50, authorityType, matchedKeywords: [] };
  }

  const matchedKeywords = [];
  let score = researchContext?.targetEntities?.length > 0 ? 15 : 0;
  for (const term of kw) {
    const singular = term.length > 3 && term.endsWith('s') ? term.slice(0, -1) : term;
    const inTitle = titleLower.includes(term) || titleLower.includes(singular);
    const inUrl = urlLower.includes(term) || urlLower.includes(singular);
    const inSnippet = snippetLower.includes(term) || snippetLower.includes(singular);
    if (inTitle || inUrl || inSnippet) {
      matchedKeywords.push(term);
      if (inTitle) score += 28;
      if (inUrl) score += 22;
      if (inSnippet) score += 14;
    }
  }

  if (catalogEntry) {
    const entityMatched = catalogEntry.entityTerms.some((t) => combined.includes(t));
    if (!entityMatched && authorityType !== 'official') {
      return {
        relevant: false,
        relevanceScore: 0,
        authorityType,
        matchedKeywords,
        reason: `Missing core entity (${catalogEntry.name})`,
      };
    }
  }

  const minMatchesRequired = kw.length >= 2 ? 1 : 1;
  if (matchedKeywords.length < minMatchesRequired || score < MIN_RELEVANCE_SCORE) {
    return {
      relevant: false,
      relevanceScore: score,
      authorityType,
      matchedKeywords,
      reason: 'Low keyword/topic relevance',
    };
  }

  if (preferOfficialDocs && authorityType === 'official') {
    score += 50;
  } else if (preferOfficialDocs && authorityType === 'third_party') {
    score -= 10;
  }

  return {
    relevant: true,
    relevanceScore: Math.min(100, Math.max(0, score)),
    authorityType,
    matchedKeywords,
  };
}

async function verifyOfficialPageReachable(url, keywords, timeoutMs) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'IntentFlow-Research/1.0 (Read-Only)' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 65000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : url;
    const lowerHtml = html.toLowerCase();
    const hasTopicMatch = keywords.length === 0 || keywords.some((k) => lowerHtml.includes(k));
    if (!hasTopicMatch) return null;
    return {
      title,
      url: res.url || url,
      snippet: `Official documentation page (${new URL(res.url || url).hostname})`,
      publishedAt: null,
      authorityType: 'official',
    };
  } catch {
    return null;
  }
}

async function searchOfficialDocsForQuery(query, catalogEntry, timeoutMs) {
  if (!catalogEntry) return [];
  const kw = extractQueryKeywords(query);
  const candidates = [];

  for (const page of catalogEntry.knownPages) {
    if (page.keywords.some((k) => kw.includes(k))) {
      candidates.push(page.url);
    }
  }
  if (candidates.length === 0 && catalogEntry.fallbackRoot) {
    candidates.push(catalogEntry.fallbackRoot);
  }

  const verified = [];
  for (const url of candidates.slice(0, 2)) {
    const hit = await verifyOfficialPageReachable(url, kw, timeoutMs);
    if (hit) verified.push(hit);
  }
  return verified;
}

async function searchWikipedia(query, maxResults, timeoutMs) {
  const endpoint = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&srlimit=${Math.min(5, maxResults)}`;
  const res = await fetch(endpoint, {
    headers: { 'User-Agent': 'IntentFlow-Research/1.0 (Read-Only)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const items = Array.isArray(data?.query?.search) ? data.query.search : [];
  return items.map((item) => ({
    title: item.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title).replace(/\s+/g, '_'))}`,
    snippet: String(item.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    publishedAt: item.timestamp || null,
  }));
}

async function searchDuckDuckGoInstant(query, timeoutMs) {
  const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(endpoint, {
    headers: { 'User-Agent': 'IntentFlow-Research/1.0 (Read-Only)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const results = [];
  if (data.AbstractURL) {
    results.push({
      title: data.Heading || query,
      url: data.AbstractURL,
      snippet: data.AbstractText || '',
      publishedAt: null,
    });
  }
  const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
  for (const topic of topics) {
    if (topic?.FirstURL) {
      results.push({
        title: topic.Text?.slice(0, 120) || topic.FirstURL,
        url: topic.FirstURL,
        snippet: topic.Text || '',
        publishedAt: null,
      });
    }
    if (results.length >= 4) break;
  }
  return results;
}

async function searchAlgoliaHn(query, maxResults, timeoutMs) {
  const endpoint = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
    query
  )}&tags=story&hitsPerPage=${Math.min(10, maxResults * 3)}`;
  const res = await fetch(endpoint, {
    headers: { 'User-Agent': 'IntentFlow-Research/1.0 (Read-Only)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const hits = Array.isArray(data?.hits) ? data.hits : [];
  return hits
    .filter((h) => h?.url && isSupportedWebUrl(h.url))
    .map((h) => ({
      title: h.title || h.url,
      url: h.url,
      snippet: h.story_text ? String(h.story_text).slice(0, 240) : '',
      publishedAt: h.created_at || null,
    }));
}

async function searchSerper(query, maxResults, timeoutMs, apiKey) {
  const res = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      q: query,
      num: Math.min(10, Math.max(6, maxResults * 3)),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`Serper search returned HTTP ${res.status}.`);
    err.code = 'SERPER_HTTP_ERROR';
    throw err;
  }
  const data = await res.json();
  const organic = Array.isArray(data?.organic) ? data.organic : [];
  const mapped = organic
    .filter((item) => item?.link && isSupportedWebUrl(item.link))
    .map((item) => ({
      title: item.title || item.link,
      url: item.link,
      snippet: item.snippet || '',
      publishedAt: item.date || null,
    }));

  if (data?.answerBox?.link && isSupportedWebUrl(data.answerBox.link)) {
    mapped.unshift({
      title: data.answerBox.title || data.answerBox.link,
      url: data.answerBox.link,
      snippet: data.answerBox.snippet || data.answerBox.answer || '',
      publishedAt: null,
    });
  }

  return mapped;
}

export function rankAndFilterSearchResultsWithDiagnostics(
  rawResults,
  { query, maxResults = 3, preferOfficialDocs = false, needsFreshInfo = false, researchContext = null } = {}
) {
  const seenUrls = new Set();
  const nowIso = new Date().toISOString();
  const keywords = extractQueryKeywords(query);
  const catalogEntry = preferOfficialDocs ? matchOfficialCatalogEntry(query) : null;
  const scored = [];
  const rejected = [];

  for (let i = 0; i < (rawResults || []).length; i += 1) {
    const item = rawResults[i];
    const cleanUrl = normalizeSearchUrl(item?.url || '');
    if (!cleanUrl) {
      rejected.push({
        title: String(item?.title || '').slice(0, 120),
        url: item?.url || null,
        reason: 'Invalid or unsupported URL',
        relevanceScore: 0,
      });
      continue;
    }
    if (seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const evaluation = evaluateSearchResultRelevance(item, {
      query,
      keywords,
      preferOfficialDocs,
      catalogEntry,
      researchContext,
    });
    if (!evaluation.relevant) {
      rejected.push({
        title: String(item?.title || cleanUrl).slice(0, 120),
        url: cleanUrl,
        reason: evaluation.reason || 'Failed relevance gate',
        relevanceScore: evaluation.relevanceScore || 0,
      });
      continue;
    }

    const domain = new URL(cleanUrl).hostname;
    const authorityBonus =
      preferOfficialDocs && evaluation.authorityType === 'official'
        ? 100
        : preferOfficialDocs && evaluation.authorityType === 'reference'
          ? 20
          : 0;
    let totalScore = evaluation.relevanceScore + authorityBonus + Math.max(0, 20 - i * 2);

    if (needsFreshInfo && item.publishedAt) {
      const ts = Date.parse(item.publishedAt);
      if (!Number.isNaN(ts)) {
        const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
        if (ageDays <= 90) totalScore += 25;
        else if (ageDays <= 365) totalScore += 10;
      }
    }

    scored.push({
      title: String(item.title || domain).trim().slice(0, 200),
      url: cleanUrl,
      domain,
      snippet: item.snippet ? String(item.snippet).trim().slice(0, 300) : null,
      query,
      position: scored.length + 1,
      publishedAt: item.publishedAt || null,
      sourceType: evaluation.authorityType,
      authorityType: evaluation.authorityType,
      relevanceScore: evaluation.relevanceScore,
      retrievedAt: nowIso,
      _score: totalScore,
    });
  }

  scored.sort((a, b) => b._score - a._score);
  return {
    results: scored
      .slice(0, Math.min(MAX_ALLOWED_SEARCH_RESULTS, Math.max(1, maxResults)))
      .map(({ _score, ...rest }, idx) => ({ ...rest, position: idx + 1 })),
    rejected,
  };
}

export function rankAndSelectSearchResults(rawResults, options = {}) {
  return rankAndFilterSearchResultsWithDiagnostics(rawResults, options).results;
}

export async function performWebSearch(
  { query, maxResults = 3, preferOfficialDocs = false, needsFreshInfo = false },
  options = {}
) {
  const trimmedQuery = typeof query === 'string' ? query.trim() : '';
  if (!trimmedQuery) {
    const err = new Error('Search query cannot be empty.');
    err.code = 'EMPTY_SEARCH_QUERY';
    throw err;
  }

  const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : DEFAULT_SEARCH_TIMEOUT_MS;
  const researchContext = options.researchContext || null;
  const catalogEntry = preferOfficialDocs ? matchOfficialCatalogEntry(trimmedQuery) : null;

  if (typeof options.searchProvider === 'function') {
    const runProviderQuery = async (q) => {
      let providerResults;
      try {
        providerResults = await options.searchProvider({
          query: q,
          maxResults,
          preferOfficialDocs,
          needsFreshInfo,
          researchContext,
        });
      } catch (providerErr) {
        const err = new Error(providerErr?.message || 'Web search provider is unavailable.');
        err.code = providerErr?.code || 'SEARCH_PROVIDER_UNAVAILABLE';
        throw err;
      }

      if (!Array.isArray(providerResults)) {
        const err = new Error('Web search provider returned a malformed non-array response.');
        err.code = 'MALFORMED_SEARCH_RESPONSE';
        throw err;
      }

      const { results: rankedHits, rejected } = rankAndFilterSearchResultsWithDiagnostics(providerResults, {
        query: q,
        maxResults,
        preferOfficialDocs,
        needsFreshInfo,
        researchContext,
      });

      return {
        rawCount: providerResults.length,
        rankedHits,
        rejected,
      };
    };

    const attempts = [trimmedQuery, ...buildFallbackQueries(trimmedQuery, researchContext)];
    let ranked = [];
    let retriedQuery = null;
    let totalRawHits = 0;
    const allRejected = [];

    for (let i = 0; i < attempts.length; i += 1) {
      const attemptQuery = attempts[i];
      if (i > 0) retriedQuery = attemptQuery;
      const { rawCount, rankedHits, rejected } = await runProviderQuery(attemptQuery);
      totalRawHits += rawCount;
      if (rejected?.length) allRejected.push(...rejected);
      if (rankedHits.length > 0) {
        ranked = rankedHits;
        break;
      }
    }

    if (ranked.length === 0) {
      const code = totalRawHits === 0 ? 'NO_SEARCH_RESULTS' : 'NO_RELEVANT_RESULTS';
      const err = new Error(
        totalRawHits === 0
          ? `Search provider returned zero results for "${trimmedQuery}".`
          : `Search returned ${totalRawHits} result(s) for "${trimmedQuery}", but none matched the research objective.`
      );
      err.code = code;
      err.details = {
        query: trimmedQuery,
        attempts,
        totalRawHits,
        rejectedCount: allRejected.length || totalRawHits,
        rejectedResults: allRejected.slice(0, 15),
        recoverySuggestion:
          'Refine your search terms or paste 2–3 product/documentation URLs directly into Research Sources.',
      };
      console.warn(`[web-search] ${code}: query="${trimmedQuery}" rawHits=${totalRawHits} attempts=${attempts.length}`);
      throw err;
    }

    const hasOfficial = ranked.some((r) => r.authorityType === 'official');
    return {
      provider: 'configured_provider',
      searchPerformed: true,
      query: trimmedQuery,
      retriedQuery,
      officialDocsRequested: Boolean(preferOfficialDocs),
      officialDocsUnavailable: Boolean(preferOfficialDocs && !hasOfficial),
      results: ranked,
      rejectedResults: allRejected.slice(0, 15),
      urls: ranked.map((r) => r.url),
      retrievedAt: new Date().toISOString(),
    };
  }

  const serperApiKey = String(options.serperApiKey ?? process.env.SERPER_API_KEY ?? '').trim();

  const runPublicSearch = async (q) => {
    const officialPromise =
      preferOfficialDocs && catalogEntry
        ? searchOfficialDocsForQuery(q, catalogEntry, timeoutMs)
        : Promise.resolve([]);

    if (serperApiKey) {
      const [officialSettled, serperSettled] = await Promise.allSettled([
        officialPromise,
        searchSerper(q, maxResults, timeoutMs, serperApiKey),
      ]);
      const officialHits = officialSettled.status === 'fulfilled' ? officialSettled.value : [];
      const serperHits = serperSettled.status === 'fulfilled' ? serperSettled.value : [];
      const combinedSerper = [...officialHits, ...serperHits];

      if (combinedSerper.length > 0) {
        const { results: rankedHits, rejected } = rankAndFilterSearchResultsWithDiagnostics(
          combinedSerper,
          {
            query: q,
            maxResults,
            preferOfficialDocs,
            needsFreshInfo,
            researchContext,
          }
        );
        if (rankedHits.length > 0) {
          return {
            rawCount: combinedSerper.length,
            rankedHits,
            rejected,
          };
        }
      }
    }

    const [officialSettled, hnSettled, ddgSettled, wikiSettled] = await Promise.allSettled([
      officialPromise,
      searchAlgoliaHn(q, maxResults, timeoutMs),
      searchDuckDuckGoInstant(q, timeoutMs),
      searchWikipedia(q, maxResults, timeoutMs),
    ]);

    const allFailed =
      officialSettled.status === 'rejected' &&
      hnSettled.status === 'rejected' &&
      ddgSettled.status === 'rejected' &&
      wikiSettled.status === 'rejected';

    if (allFailed) {
      const err = new Error('All configured public web search endpoints are currently unreachable.');
      err.code = 'SEARCH_PROVIDER_UNAVAILABLE';
      throw err;
    }

    const combined = [
      ...(officialSettled.status === 'fulfilled' ? officialSettled.value : []),
      ...(hnSettled.status === 'fulfilled' ? hnSettled.value : []),
      ...(ddgSettled.status === 'fulfilled' ? ddgSettled.value : []),
      ...(wikiSettled.status === 'fulfilled' ? wikiSettled.value : []),
    ];

    const { results: rankedHits, rejected } = rankAndFilterSearchResultsWithDiagnostics(combined, {
      query: q,
      maxResults,
      preferOfficialDocs,
      needsFreshInfo,
      researchContext,
    });

    return {
      rawCount: combined.length,
      rankedHits,
      rejected,
    };
  };

  const attempts = [trimmedQuery, ...buildFallbackQueries(trimmedQuery, researchContext)];
  let ranked = [];
  let retriedQuery = null;
  let totalRawHits = 0;
  const allRejected = [];

  for (let i = 0; i < attempts.length; i += 1) {
    const attemptQuery = attempts[i];
    if (i > 0) retriedQuery = attemptQuery;
    const { rawCount, rankedHits, rejected } = await runPublicSearch(attemptQuery);
    totalRawHits += rawCount;
    if (rejected?.length) allRejected.push(...rejected);
    if (rankedHits.length > 0) {
      ranked = rankedHits;
      break;
    }
  }

  if (ranked.length === 0) {
    const code = totalRawHits === 0 ? 'NO_SEARCH_RESULTS' : 'NO_RELEVANT_RESULTS';
    const err = new Error(
      totalRawHits === 0
        ? `Public web search returned zero results for "${trimmedQuery}".`
        : `Public web search returned ${totalRawHits} result(s) for "${trimmedQuery}", but none matched the research objective.`
    );
    err.code = code;
    err.details = {
      query: trimmedQuery,
      attempts,
      totalRawHits,
      rejectedCount: allRejected.length || totalRawHits,
      rejectedResults: allRejected.slice(0, 15),
      recoverySuggestion:
        'Try pasting 2–3 direct product/article URLs into Research Sources in the side panel.',
    };
    console.warn(`[web-search] ${code}: query="${trimmedQuery}" rawHits=${totalRawHits} attempts=${attempts.length}`);
    throw err;
  }

  const hasOfficial = ranked.some((r) => r.authorityType === 'official');
  return {
    provider: 'public_multi_index',
    searchPerformed: true,
    query: trimmedQuery,
    retriedQuery,
    officialDocsRequested: Boolean(preferOfficialDocs),
    officialDocsUnavailable: Boolean(preferOfficialDocs && !hasOfficial),
    results: ranked,
    rejectedResults: allRejected.slice(0, 15),
    urls: ranked.map((r) => r.url),
    retrievedAt: new Date().toISOString(),
  };
}
