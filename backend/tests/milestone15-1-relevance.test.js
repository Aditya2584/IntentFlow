import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { validateBrowserContext } from '../src/services/browser/browser-context.validator.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore } from '../src/services/execution/workflow-executor.service.js';
import {
  classifySourceAuthority,
  evaluateSearchResultRelevance,
  performWebSearch,
  rankAndSelectSearchResults,
} from '../src/services/execution/web-search.service.js';
import { compareExtractedSources } from '../src/services/execution/comparison-engine.service.js';

const ANALYST = Object.freeze({
  principalId: 'dev-analyst-01',
  role: 'ANALYST',
  displayName: 'Dev Analyst',
  authMode: 'development_only',
});

function makeStores() {
  return {
    workflowStore: createInMemoryWorkflowStore(),
    approvalStore: createInMemoryApprovalStore(),
    auditStore: createInMemoryAuditStore(),
    executionStore: createInMemoryExecutionStore(),
  };
}

function makeIntent({
  query = 'React Server Components',
  goal = 'Explain React Server Components',
  requiresExistingTab = false,
  requiresWebSearch = true,
  requiresMultipleSources = false,
  wantsCompare = false,
  targetUrls = [],
} = {}) {
  return {
    intent: 'browser_task',
    task_category: 'BROWSER_RESEARCH',
    entity: 'browser',
    filters: [],
    operations: wantsCompare
      ? [{ type: 'compare', field: null, direction: null, aggregation: null, format: null }]
      : [],
    delivery: {
      requested: false,
      destination: null,
      recipient: null,
      destination_label: null,
      destination_configured: false,
    },
    source_requirements: {
      requires_existing_tab: requiresExistingTab,
      requires_selected_tabs: false,
      requires_new_tab: requiresWebSearch,
      requires_web_search: requiresWebSearch,
      requires_backend_data: false,
      requires_multiple_sources: requiresMultipleSources,
    },
    browser_plan_hints: {
      target_urls: targetUrls,
      search_queries: query ? [query] : [],
      extraction_goal: goal,
      interaction_actions: ['read'],
      comparison_targets: null,
    },
    communication: {
      requested: false,
      channel: null,
      recipient: null,
      subject_hint: null,
      include_active_url: false,
      include_summary: false,
      confirmation_required: false,
    },
    expected_result_type: wantsCompare ? 'comparison' : 'page_summary',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: goal,
  };
}

test('M15.1-1: Official React Server Components docs prioritized over third-party blogs & unrelated results', async () => {
  const stores = makeStores();
  const res = await processIntentCommand(
    'Find the official React documentation about Server Components. Open the documentation and explain how Server Components differ from Client Components.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeIntent({
        query: 'official React documentation Server Components Client Components',
        goal: 'Find official React documentation about Server Components and explain how they differ from Client Components',
      }),
      searchProvider: async () => [
        { title: 'SynactJS: A lightweight alternative', url: 'https://synactjs.dev/docs', snippet: 'New JS framework' },
        { title: 'goatdb.dev: Distributed Edge DB', url: 'https://goatdb.dev/docs', snippet: 'Database docs' },
        { title: 'React Server Components Tutorial', url: 'https://medium.com/@dev/rsc-guide', snippet: 'React Server Components vs Client Components' },
        { title: 'Server Components – React', url: 'https://react.dev/reference/rsc/server-components', snippet: 'Official React documentation on Server Components and Client Components' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: url.includes('react.dev') ? 'Server Components – React' : 'Third party blog',
        domain: new URL(url).hostname,
        extractedContent: 'React Server Components render on the server ahead of time, whereas Client Components can use state and browser APIs.',
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.title,
          attributes: [{ criterion: 'Difference', value: 'Server Components run on server; Client Components run on client with state.', status: 'found' }],
          summary: 'Server Components run ahead of time on the server; Client Components support interactive state.',
        })),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.searchSummary.results[0].domain, 'react.dev');
  assert.equal(res.execution.searchSummary.results[0].authorityType, 'official');
  assert.equal(res.execution.searchSummary.officialDocsUnavailable, false);
  // Unrelated domains rejected before opening
  assert.ok(!res.finalResponse.sourceUrls.some((u) => u.includes('synactjs') || u.includes('goatdb')));
});

test('M15.1-2: Official MongoDB aggregation documentation prioritized over GitHub/tutorials', () => {
  const ranked = rankAndSelectSearchResults(
    [
      { title: 'MongoDB Aggregation Examples Repo', url: 'https://github.com/user/mongo-agg', snippet: 'Aggregation pipeline examples' },
      { title: 'Aggregation Operations — MongoDB Manual', url: 'https://www.mongodb.com/docs/manual/aggregation/', snippet: 'Official MongoDB aggregation pipeline documentation' },
    ],
    { query: 'official MongoDB aggregation documentation', maxResults: 2, preferOfficialDocs: true }
  );

  assert.equal(ranked[0].domain, 'www.mongodb.com');
  assert.equal(ranked[0].authorityType, 'official');
  assert.equal(classifySourceAuthority('https://github.com/user/mongo-agg'), 'third_party');
});

test('M15.1-3 & M15.1-4: Compares two products across different websites and researches Notion alternatives', async () => {
  const rankedNotion = rankAndSelectSearchResults(
    [
      { title: 'Best Free Alternatives to Notion in 2026 (Obsidian, AppFlowy)', url: 'https://productivity.example/notion-alternatives', snippet: 'Free open-source alternatives to Notion' },
      { title: 'Unrelated Gardening Blog', url: 'https://garden.example/tomatoes', snippet: 'Growing tomatoes' },
    ],
    { query: 'free alternatives to Notion', maxResults: 3, preferOfficialDocs: false }
  );
  assert.equal(rankedNotion.length, 1);
  assert.match(rankedNotion[0].title, /Notion/);

  const stores = makeStores();
  const urls = ['https://store-a.example/keyboard-1', 'https://store-b.example/keyboard-2'];
  const ctx = validateBrowserContext({
    sessionId: 'm15-1-compare',
    source: 'chrome_extension',
    timestamp: '2026-12-02T11:00:00.000Z',
    availability: { status: 'not_required', reason: null },
    grantedPermissions: { origins: [], allowActiveTab: false, allowSelectedTabs: false, allowNewTabs: false, extractionPermitted: false },
    activeTab: null,
    selectedTabs: [],
    explicitUrls: urls,
  });

  const cmpRes = await processIntentCommand('Compare these two keyboards on price and switches.', ANALYST, {
    ...stores,
    browserContext: ctx.data,
    browserContextSummary: ctx.untrustedSummary,
    rawIntentOverride: makeIntent({
      query: '',
      goal: 'Compare two keyboards based on price and switches',
      requiresWebSearch: false,
      requiresMultipleSources: true,
      wantsCompare: true,
      targetUrls: urls,
    }),
    pageFetcher: async (url) => ({
      finalUrl: url,
      title: url.includes('keyboard-1') ? 'Keychron K2' : 'Royal Kludge RK84',
      domain: new URL(url).hostname,
      extractedContent: url.includes('keyboard-1') ? 'Price ₹7,999, Gateron Brown switches' : 'Price ₹4,599, RK Red switches',
    }),
    extractor: async ({ pages }) =>
      pages.map((p) => ({
        sourceId: p.sourceId,
        sourceUrl: p.url,
        sourceTitle: p.title,
        domain: p.domain,
        subjectName: p.title,
        attributes: [{ criterion: 'price', value: p.url.includes('keyboard-1') ? '₹7,999' : '₹4,599', status: 'found' }],
        summary: p.title,
      })),
    comparator: async ({ table }) => ({
      answer: 'Keychron K2 is ₹7,999 whereas Royal Kludge RK84 is ₹4,599.',
      criteria: ['price'],
      table,
      differences: ['₹3,400 price difference'],
      conflicts: [],
      missingInformation: [],
    }),
  });

  assert.equal(cmpRes.execution.executionStatus, 'COMPLETED');
  assert.equal(cmpRes.finalResponse.sources.length, 2);
});

test('M15.1-5 & M15.1-6: Isolates unrelated active Flipkart tab, but includes it when user asks to summarise this page', async () => {
  const flipkartCtx = validateBrowserContext({
    sessionId: 'm15-1-flipkart',
    source: 'chrome_extension',
    timestamp: '2026-12-02T11:00:00.000Z',
    availability: { status: 'accessible', reason: null },
    grantedPermissions: {
      origins: ['https://www.flipkart.com/*'],
      allowActiveTab: true,
      allowSelectedTabs: false,
      allowNewTabs: false,
      extractionPermitted: true,
    },
    activeTab: {
      tabId: '888',
      url: 'https://www.flipkart.com/samsung-galaxy-s25/p/itm123',
      title: 'Samsung Galaxy S25 5G : Flipkart.com',
      accessStatus: 'accessible',
      metadata: { domain: 'www.flipkart.com', extractionStatus: 'extracted' },
      extractedContent: 'Samsung Galaxy S25 5G 256GB Price ₹80,999.',
      userSelected: true,
      isActive: true,
    },
    selectedTabs: [],
  });

  // Case 5: Request unrelated to active Flipkart tab -> must NOT include Flipkart URL
  const unrelatedRes = await processIntentCommand(
    'Find the official React documentation about Server Components.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: flipkartCtx.data,
      browserContextSummary: flipkartCtx.untrustedSummary,
      rawIntentOverride: makeIntent({
        query: 'React Server Components',
        goal: 'Find official React documentation about Server Components',
        requiresExistingTab: false,
      }),
      searchProvider: async () => [
        { title: 'Server Components – React', url: 'https://react.dev/reference/rsc/server-components', snippet: 'Official React docs' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: 'Server Components – React',
        domain: 'react.dev',
        extractedContent: 'Server Components run on the server.',
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.title,
          attributes: [],
          summary: 'Official React Server Components docs.',
        })),
    }
  );

  assert.equal(unrelatedRes.execution.executionStatus, 'COMPLETED');
  assert.ok(!unrelatedRes.finalResponse.sourceUrls.some((u) => u.includes('flipkart.com')));

  // Case 6: User explicitly asks to summarise the active product page -> MUST use Flipkart tab
  const summaryRes = await processIntentCommand(
    'Summarise this page.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: flipkartCtx.data,
      browserContextSummary: flipkartCtx.untrustedSummary,
      rawIntentOverride: makeIntent({
        query: '',
        goal: 'Summarise active product page',
        requiresExistingTab: true,
        requiresWebSearch: false,
        targetUrls: ['https://www.flipkart.com/samsung-galaxy-s25/p/itm123'],
      }),
    }
  );

  assert.equal(summaryRes.execution.executionStatus, 'COMPLETED');
  assert.equal(summaryRes.finalResponse.sourceUrl, 'https://www.flipkart.com/samsung-galaxy-s25/p/itm123');
});

test('M15.1-7, M15.1-8 & M15.1-9: Rejects unrelated results, retries with focused query, fails on zero relevant results, and flags third-party fallback', async () => {
  // Case 7: All results unrelated -> triggers bounded retry and fails cleanly with NO_RELEVANT_RESULTS
  const relCheck = evaluateSearchResultRelevance(
    { title: 'Samsung Galaxy S25 Review', url: 'https://phones.example/s25', snippet: 'Smartphone camera test' },
    { query: 'React Server Components', preferOfficialDocs: true }
  );
  assert.equal(relCheck.relevant, false);

  let seenQueries = [];
  await assert.rejects(
    () =>
      performWebSearch(
        { query: 'official React documentation about Server Components', maxResults: 3, preferOfficialDocs: true },
        {
          searchProvider: async ({ query }) => {
            seenQueries.push(query);
            return [
              { title: 'Upstreet Docs', url: 'https://upstreet.example/docs', snippet: 'Upstreet agent' },
              { title: 'goatdb.dev', url: 'https://goatdb.dev', snippet: 'Embedded DB' },
            ];
          },
        }
      ),
    (err) => err.code === 'NO_RELEVANT_RESULTS'
  );
  // Bounded retry: initial query + up to 2 focused fallback queries
  assert.equal(seenQueries.length, 3);

  // Case 9: Official docs inaccessible, third-party relevant sources available -> flags officialDocsUnavailable: true
  const fallbackSearch = await performWebSearch(
    { query: 'official React Server Components', maxResults: 3, preferOfficialDocs: true },
    {
      searchProvider: async () => [
        { title: 'Understanding React Server Components', url: 'https://www.joshwcomeau.com/react/server-components/', snippet: 'Deep dive on React Server Components' },
      ],
    }
  );
  assert.equal(fallbackSearch.officialDocsUnavailable, true);
  assert.equal(fallbackSearch.results[0].authorityType, 'third_party');
});

test('M15.1-Table: Deduplicates repeated URLs, disambiguates identical product names across 4+ sources, and distinguishes missing vs unavailable', async () => {
  const result = await compareExtractedSources(
    {
      structuredSources: [
        {
          sourceId: 'SRC-1',
          sourceUrl: 'https://amazon.in/dp/B0WATCH1',
          domain: 'amazon.in',
          subjectName: 'Smart Watch Pro Ultra Max Edition',
          attributes: [
            { criterion: 'Price', value: '₹4,999', status: 'found', evidenceExcerpt: '₹4,999' },
            { criterion: 'GPS', value: null, status: 'unavailable' },
          ],
        },
        {
          sourceId: 'SRC-1-DUP',
          sourceUrl: 'https://amazon.in/dp/B0WATCH1/',
          domain: 'amazon.in',
          subjectName: 'Smart Watch Pro Ultra Max Edition',
          attributes: [{ criterion: 'Price', value: '₹4,999', status: 'found' }],
        },
        {
          sourceId: 'SRC-2',
          sourceUrl: 'https://flipkart.com/p/watch-pro',
          domain: 'flipkart.com',
          subjectName: 'Smart Watch Pro Ultra Max Edition',
          attributes: [{ criterion: 'Price', value: '₹4,799', status: 'found' }],
        },
        {
          sourceId: 'SRC-3',
          sourceUrl: 'https://noise.example/watch-3',
          domain: 'noise.example',
          subjectName: 'Noise Fit 3',
          attributes: [{ criterion: 'Price', value: '₹2,999', status: 'found' }],
        },
        {
          sourceId: 'SRC-4',
          sourceUrl: 'https://boat.example/watch-4',
          domain: 'boat.example',
          subjectName: 'boAt Wave 4',
          attributes: [{ criterion: 'Price', value: '₹3,299', status: 'found' }],
        },
      ],
      failedSources: [
        { url: 'https://croma.example/watch-5', extractionStatus: 'failed', error: { message: 'HTTP 403' } },
      ],
      criteria: ['Price', 'GPS'],
      objective: 'Compare smartwatches',
    },
    {
      client: {
        models: {
          async generateContent() {
            return {
              text: JSON.stringify({
                answer: 'Compared 4 accessible sources; 1 source failed to load.',
                criteria: ['Price', 'GPS'],
                differences: ['Prices range from ₹2,999 to ₹4,999.'],
                conflicts: [],
                missingInformation: [],
              }),
            };
          },
        },
      },
    }
  );

  // Duplicate URL removed (5 input -> 4 unique columns + Criteria = 5 total columns)
  assert.equal(result.table.subjectColumns.length, 4);
  assert.equal(result.table.columns.length, 5);
  // Identical subject names on different domains are disambiguated
  assert.equal(result.table.subjectColumns[0].label, 'Smart Watch Pro Ultra Max Edition (amazon.in)');
  assert.equal(result.table.subjectColumns[1].label, 'Smart Watch Pro Ultra Max Edition (flipkart.com)');
  // Distinguishes explicitly unavailable vs not found in sources
  const gpsRow = result.table.rows.find((r) => r.criterion === 'GPS');
  assert.equal(gpsRow.values[0].value, 'Explicitly unavailable');
  assert.equal(gpsRow.values[1].value, 'Not found in sources');
  // Missing information stays synced with table + failed source
  assert.ok(result.missingInformation.some((m) => /GPS/i.test(m)));
  assert.ok(result.missingInformation.some((m) => /croma\.example/i.test(m)));
});
