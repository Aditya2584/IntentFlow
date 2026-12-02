import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore, executeReadOnlyBrowserWorkflow } from '../src/services/execution/workflow-executor.service.js';
import { performWebSearch } from '../src/services/execution/web-search.service.js';
import { readMultiplePages } from '../src/services/execution/multi-source-extractor.service.js';
import { buildResearchContext } from '../src/services/execution/research-context.service.js';

const ANALYST = Object.freeze({
  principalId: 'dev-analyst-01',
  role: 'ANALYST',
  displayName: 'Dev Analyst',
  authMode: 'development_only',
});

const VIEWER = Object.freeze({
  principalId: 'dev-viewer-01',
  role: 'VIEWER',
  displayName: 'Dev Viewer',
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

function makeSearchIntent({
  query = 'smartphones under 30000 gaming performance',
  goal = 'Find three smartphones under ₹30,000 and recommend the best for gaming',
  comparisonTargets = 3,
} = {}) {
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
      comparison_targets: comparisonTargets,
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

test('M15.1-Rel-1 & 14: Preserves strict node-to-node data lineage and achieves GOAL_COMPLETED when all contracts pass', async () => {
  const openedUrls = [];
  const fetchedUrls = [];
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'iQOO Neo 9 Pro Gaming Smartphone', url: 'https://gsm.example/iqoo-neo-9', snippet: '₹29,999 Snapdragon 8 Gen 2 5G' },
        { title: 'POCO X6 Pro Gaming Smartphone', url: 'https://gsm.example/poco-x6-pro', snippet: '₹26,999 Dimensity 8300 Ultra 5G' },
        { title: 'OnePlus Nord 4 Gaming Smartphone', url: 'https://gsm.example/nord-4', snippet: '₹29,999 Snapdragon 7+ Gen 3 5G' },
      ],
      tabNavigator: async (url) => {
        openedUrls.push(url);
        return { tabId: `tab-${openedUrls.length}`, finalUrl: url, title: url, status: 'loaded' };
      },
      pageFetcher: async (url) => {
        fetchedUrls.push(url);
        return { finalUrl: url, title: url, domain: 'gsm.example', extractedContent: `5G gaming smartphone review ${url}` };
      },
      extractor: async ({ pages }) =>
        pages.map((p, i) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
          productDetails: { productName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i], model: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i], priceValue: [29999, 26999, 29999][i], currency: 'INR', priceStatus: 'verified' },
          attributes: [{ criterion: 'Price', value: ['₹29,999', '₹26,999', '₹29,999'][i], status: 'found' }],
          summary: 'Verified gaming smartphone.',
        })),
      comparator: async ({ table }) => ({
        answer: 'iQOO Neo 9 Pro offers the strongest gaming chipset under ₹30,000.',
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: ['Snapdragon 8 Gen 2 vs Dimensity 8300 Ultra'],
        conflicts: [],
        missingInformation: [],
        recommendation: 'iQOO Neo 9 Pro',
      }),
    }
  );

  assert.equal(openedUrls.length, 3);
  assert.deepEqual(fetchedUrls, openedUrls);
  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.goalStatus, 'GOAL_COMPLETED');
  assert.equal(res.finalResponse.objectiveValidation.status, 'PASSED');
  assert.equal(res.finalResponse.verifiedSourceCount, 3);
});

test('M15.1-Rel-2 & 3: Rejects irrelevant pages with reasons and distinguishes NO_SEARCH_RESULTS', async () => {
  const ctx = buildResearchContext({ command: 'Find three smartphones under ₹30,000 and recommend the best for gaming.' });
  const searchOut = await performWebSearch(
    { query: 'smartphones under 30000 gaming performance', maxResults: 3 },
    {
      researchContext: ctx,
      searchProvider: async () => [
        { title: '1980s Vinyl Record Phone-In Gaming', url: 'https://retro.example/vinyl', snippet: 'Retro phone-in game' },
        { title: 'iQOO Z9 5G Gaming Smartphone', url: 'https://gsm.example/iqoo-z9', snippet: '₹19,999 Dimensity 7200 5G smartphone' },
      ],
    }
  );
  assert.equal(searchOut.results.length, 1);
  assert.equal(searchOut.rejectedResults.length, 1);

  await assert.rejects(
    () =>
      performWebSearch(
        { query: 'smartphones under 30000 gaming performance', maxResults: 3 },
        { researchContext: ctx, searchProvider: async () => [] }
      ),
    (err) => err.code === 'NO_SEARCH_RESULTS'
  );
});

test('M15.1-Rel-4,5,6,7,9,10,13: Handles fewer results, 1 failed/restricted/empty page, missing attrs, conflicts -> PARTIALLY_COMPLETED', async () => {
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      allowBoundedRetry: false,
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'iQOO Z9 5G Smartphone', url: 'https://gsm.example/iqoo-z9', snippet: '₹19,999 5G smartphone' },
        { title: 'Restricted Page Smartphone', url: 'https://gsm.example/restricted', snippet: '₹24,999 5G smartphone' },
        { title: 'Empty Page Smartphone', url: 'https://gsm.example/empty', snippet: '₹25,999 5G smartphone' },
      ],
      pageFetcher: async (url) => {
        if (url.includes('restricted')) {
          const e = new Error('HTTP 403 Forbidden');
          e.code = 'ACCESS_RESTRICTED';
          throw e;
        }
        if (url.includes('empty')) {
          return { finalUrl: url, title: 'Empty', domain: 'gsm.example', extractedContent: '   ' };
        }
        return { finalUrl: url, title: 'iQOO Z9 5G', domain: 'gsm.example', extractedContent: 'iQOO Z9 5G smartphone ₹19,999' };
      },
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: 'iQOO Z9 5G',
          productDetails: { productName: 'iQOO Z9 5G', model: 'iQOO Z9 5G', priceValue: 19999, currency: 'INR', priceStatus: 'verified' },
          attributes: [
            { criterion: 'Price', value: '₹19,999', status: 'found' },
            { criterion: 'Gaming Benchmarks', value: null, status: 'not_mentioned' },
          ],
          summary: 'iQOO Z9 5G smartphone.',
        })),
      comparator: async ({ table }) => ({
        answer: 'Only 1 of 3 requested smartphones could be verified due to restricted and empty pages.',
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: [],
        conflicts: ['Price listed as ₹19,999 on store vs ₹21,999 in older listing.'],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'PARTIAL');
  assert.equal(res.execution.goalStatus, 'PARTIALLY_COMPLETED');
  assert.equal(res.finalResponse.conflicts.length, 1);
  const restrictedSrc = res.finalResponse.sources.find((s) => s.url.includes('restricted'));
  const emptySrc = res.finalResponse.sources.find((s) => s.url.includes('empty'));
  assert.equal(restrictedSrc.extractionStatus, 'restricted');
  assert.equal(emptySrc.extractionStatus, 'failed');
});

test('M15.1-Rel-8,11,12: Rejects empty/non-grounded final answers and unrelated entities instead of marking COMPLETED', async () => {
  // Technical tool runs return empty/admitting-no-relevant-sources -> OBJECTIVE_VALIDATION_FAILED
  const res = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent(),
      searchProvider: async () => [
        { title: 'Phone 1 Smartphone', url: 'https://gsm.example/p1', snippet: '5G smartphone ₹25,000' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: 'Phone 1', domain: 'gsm.example', extractedContent: '5G smartphone ₹25,000' }),
      extractor: async () => [
        {
          sourceId: 'SRC-1',
          sourceUrl: 'https://gsm.example/p1',
          sourceTitle: 'Coffee Maker',
          domain: 'gsm.example',
          subjectName: 'Espresso Coffee Maker',
          attributes: [],
          summary: 'Brews coffee.',
        },
      ],
    }
  );
  assert.equal(res.execution.executionStatus, 'FAILED');
  assert.equal(res.execution.goalStatus, 'EXECUTION_FAILED');
  assert.equal(res.finalResponse, null);

  // Empty answer from comparator triggers INVALID_COMPARISON_OUTPUT -> FAILED
  const emptyCmpRes = await processIntentCommand(
    'Find three smartphones under ₹30,000 and recommend the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeSearchIntent({ comparisonTargets: 1 }),
      searchProvider: async () => [
        { title: 'iQOO Z9 5G Smartphone', url: 'https://gsm.example/p1', snippet: '5G smartphone ₹19,999' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: 'iQOO Z9 5G', domain: 'gsm.example', extractedContent: '5G smartphone ₹19,999' }),
      extractor: async ({ pages }) => [
        {
          sourceId: pages[0].sourceId,
          sourceUrl: pages[0].url,
          sourceTitle: 'iQOO Z9 5G',
          domain: 'gsm.example',
          subjectName: 'iQOO Z9 5G',
          productDetails: { productName: 'iQOO Z9 5G', model: 'iQOO Z9 5G', priceValue: 19999, currency: 'INR', priceStatus: 'verified' },
          attributes: [{ criterion: 'Price', value: '₹19,999', status: 'found' }],
          summary: 'Smartphone.',
        },
      ],
      comparator: async ({ table }) => ({
        answer: '   ',
        criteria: ['Price'],
        table,
        differences: [],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );
  assert.equal(emptyCmpRes.execution.executionStatus, 'FAILED');
  assert.equal(emptyCmpRes.execution.goalStatus, 'EXECUTION_FAILED');
});

test('M15.1-Rel-15,16,17: Preserves backend data, report workflows, and RBAC/approval checks', async () => {
  // 15: Backend data workflow
  const dbRes = await processIntentCommand('Show all failed payments.', ANALYST, makeStores());
  assert.equal(dbRes.workflow.workflowStatus, 'READY');
  assert.equal(dbRes.workflow.nodes[0].toolId, 'data.fetch');

  // 16: Report generation workflow (requires approval for ANALYST -> BLOCKED pending approval)
  const repRes = await processIntentCommand('Generate a CSV report of failed payments.', ANALYST, makeStores());
  assert.equal(repRes.workflow.workflowStatus, 'BLOCKED');
  assert.equal(repRes.approval.approvalStatus, 'PENDING');
  assert.ok(repRes.workflow.nodes.some((n) => n.toolId === 'report.generate'));

  // 17: Permission check for VIEWER requesting top customers
  const deniedRes = await processIntentCommand('Show top 5 customers by spending.', VIEWER, makeStores());
  assert.equal(deniedRes.authorization.authorized, false);
});
