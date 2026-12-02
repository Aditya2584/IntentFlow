import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { validateBrowserContext } from '../src/services/browser/browser-context.validator.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore } from '../src/services/execution/workflow-executor.service.js';
import { performWebSearch } from '../src/services/execution/web-search.service.js';
import { buildResearchContext } from '../src/services/execution/research-context.service.js';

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

function makeSearchIntent({ query = 'smartphones under 30000 gaming performance', goal = 'Find three smartphones under ₹30,000 and recommend the best for gaming' } = {}) {
  return {
    intent: 'browser_task',
    task_category: 'BROWSER_RESEARCH',
    entity: 'browser',
    filters: [],
    operations: [{ type: 'compare', field: null, direction: null, aggregation: null, format: null }],
    delivery: { requested: false, destination: null, recipient: null, destination_label: null, destination_configured: false },
    source_requirements: {
      requires_existing_tab: false,
      requires_selected_tabs: false,
      requires_new_tab: true,
      requires_web_search: true,
      requires_backend_data: false,
      requires_multiple_sources: true,
    },
    browser_plan_hints: {
      target_urls: [],
      search_queries: [query],
      extraction_goal: goal,
      interaction_actions: ['read'],
      comparison_targets: 3,
    },
    communication: { requested: false, channel: null, recipient: null, subject_hint: null, include_active_url: false, include_summary: false, confirmation_required: false },
    expected_result_type: 'comparison',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: goal,
  };
}

test('M15-Dbg-1 & 9: Valid relevant results pass cleanly from search_web into open_url and read_multiple_pages', async () => {
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'POCO X6 Pro 5G Gaming Smartphone', url: 'https://gsm.example/poco-x6-pro', snippet: 'Smartphone under ₹30,000 for gaming' },
        { title: 'iQOO Neo 7 Pro Gaming Phone', url: 'https://gsm.example/iqoo-neo-7', snippet: 'Gaming phone ₹29,999 India' },
        { title: 'OnePlus Nord CE 4 Smartphone', url: 'https://gsm.example/nord-ce-4', snippet: 'Best phone under 30000' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: url,
        domain: 'gsm.example',
        extractedContent: `Smartphone review ${url} under ₹30,000 with gaming benchmarks.`,
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.title,
          attributes: [{ criterion: 'price', value: '₹26,999', status: 'found' }],
          summary: `${p.title} smartphone`,
        })),
      comparator: async ({ table }) => ({
        answer: 'Compared 3 smartphones under ₹30,000 for gaming.',
        criteria: ['price'],
        table,
        differences: [],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.nodeResults[0].toolId, 'browser.search_web');
  assert.equal(res.execution.nodeResults[1].toolId, 'browser.open_url');
  assert.equal(res.execution.nodeResults[2].toolId, 'browser.read_multiple_pages');
  assert.equal(res.finalResponse.sources.length, 3);
});

test('M15-Dbg-2: Distinguishes zero raw results with NO_SEARCH_RESULTS and recovery suggestion', async () => {
  const ctx = buildResearchContext({ command: 'Find three smartphones under ₹30,000 and recommend the best for gaming.' });
  await assert.rejects(
    () =>
      performWebSearch(
        { query: 'smartphones under 30000 gaming performance', maxResults: 3 },
        { researchContext: ctx, searchProvider: async () => [] }
      ),
    (err) => err.code === 'NO_SEARCH_RESULTS' && Boolean(err.details?.recoverySuggestion)
  );
});

test('M15-Dbg-3 & 10: Rejects unrelated results with NO_RELEVANT_RESULTS so they never reach extraction or comparison', async () => {
  let extractorCalled = false;
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'PlayStation', url: 'https://en.wikipedia.org/wiki/PlayStation', snippet: 'Gaming console' },
        { title: 'Minas Gerais', url: 'https://en.wikipedia.org/wiki/Minas_Gerais', snippet: 'State in Brazil 30000' },
      ],
      extractor: async () => {
        extractorCalled = true;
        return [];
      },
    }
  );

  assert.equal(res.execution.executionStatus, 'FAILED');
  assert.equal(res.execution.error.code, 'NO_RELEVANT_RESULTS');
  assert.equal(extractorCalled, false);
});

test('M15-Dbg-4: Rejects malformed provider response with MALFORMED_SEARCH_RESPONSE', async () => {
  await assert.rejects(
    () =>
      performWebSearch(
        { query: 'smartphones under 30000', maxResults: 3 },
        { searchProvider: async () => ({ invalid: 'not-an-array' }) }
      ),
    (err) => err.code === 'MALFORMED_SEARCH_RESPONSE'
  );
});

test('M15-Dbg-5: Recovers from transient search error via bounded retry in workflow executor', async () => {
  let calls = 0;
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => {
        calls += 1;
        if (calls === 1) {
          const e = new Error('Temporary 503 rate limit');
          e.code = 'RATE_LIMITED';
          throw e;
        }
        return [
          { title: 'Phone 1 Gaming Smartphone', url: 'https://gsm.example/p1', snippet: 'Smartphone ₹25,000' },
          { title: 'Phone 2 Gaming Smartphone', url: 'https://gsm.example/p2', snippet: 'Smartphone ₹27,000' },
          { title: 'Phone 3 Gaming Smartphone', url: 'https://gsm.example/p3', snippet: 'Smartphone ₹29,000' },
        ];
      },
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'gsm.example', extractedContent: 'Smartphone gaming review ₹25,000' }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({ sourceId: p.sourceId, sourceUrl: p.url, sourceTitle: p.title, domain: p.domain, subjectName: p.title, attributes: [], summary: 'Smartphone' })),
      comparator: async ({ table }) => ({ answer: 'Compared 3 smartphones.', criteria: [], table, differences: [], conflicts: [], missingInformation: [] }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.nodeResults[0].retryCount, 1);
});

test('M15-Dbg-6 & 7: First query fails, fallback query succeeds; all fallback queries failing reports bounded attempts', async () => {
  const ctx = buildResearchContext({ command: 'Find three smartphones under ₹30,000 in India for gaming.' });
  const seenQueries = [];
  const okFallback = await performWebSearch(
    { query: 'smartphones under 30000 gaming performance', maxResults: 3 },
    {
      researchContext: ctx,
      searchProvider: async ({ query }) => {
        seenQueries.push(query);
        if (seenQueries.length === 1) return [];
        return [{ title: 'Best Gaming Smartphone India', url: 'https://gsm.example/gaming-phone', snippet: 'Smartphone under ₹30,000' }];
      },
    }
  );
  assert.equal(seenQueries.length, 2);
  assert.ok(okFallback.retriedQuery.includes('India'));

  const allFailQueries = [];
  await assert.rejects(
    () =>
      performWebSearch(
        { query: 'smartphones under 30000 gaming performance', maxResults: 3 },
        {
          researchContext: ctx,
          searchProvider: async ({ query }) => {
            allFailQueries.push(query);
            return [];
          },
        }
      ),
    (err) => err.code === 'NO_SEARCH_RESULTS' && err.details.attempts.length === 3
  );
  assert.equal(allFailQueries.length, 3);
});

test('M15-Dbg-8: Restricted active tab (chrome://extensions) does NOT block independent web search', async () => {
  const restrictedCtx = validateBrowserContext({
    sessionId: 'm15-dbg-restricted',
    source: 'chrome_extension',
    timestamp: '2026-12-02T12:00:00.000Z',
    availability: { status: 'restricted', reason: 'Chrome internal extensions page cannot be inspected.' },
    grantedPermissions: { origins: [], allowActiveTab: false, allowSelectedTabs: false, allowNewTabs: false, extractionPermitted: false },
    activeTab: null,
    selectedTabs: [],
  });
  assert.equal(restrictedCtx.valid, true);

  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: restrictedCtx.data,
      browserContextSummary: restrictedCtx.untrustedSummary,
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'Phone 1 Smartphone', url: 'https://gsm.example/p1', snippet: 'Gaming phone ₹25,000' },
        { title: 'Phone 2 Smartphone', url: 'https://gsm.example/p2', snippet: 'Gaming phone ₹27,000' },
        { title: 'Phone 3 Smartphone', url: 'https://gsm.example/p3', snippet: 'Gaming phone ₹29,000' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'gsm.example', extractedContent: 'Smartphone gaming review' }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({ sourceId: p.sourceId, sourceUrl: p.url, sourceTitle: p.title, domain: p.domain, subjectName: p.title, attributes: [], summary: 'Smartphone' })),
      comparator: async ({ table }) => ({ answer: 'Compared 3 smartphones.', criteria: [], table, differences: [], conflicts: [], missingInformation: [] }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.finalResponse.sources.length, 3);
});
