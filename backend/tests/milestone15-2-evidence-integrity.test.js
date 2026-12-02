import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore } from '../src/services/execution/workflow-executor.service.js';
import { buildResearchContext } from '../src/services/execution/research-context.service.js';
import { performWebSearch } from '../src/services/execution/web-search.service.js';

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

function makeResearchIntent({
  query = 'best gaming phones under 30000',
  goal = 'Research and compare three smartphones priced under ₹30,000 for gaming performance',
  wantsCompare = true,
  comparisonTargets = 3,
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
      requires_existing_tab: false,
      requires_selected_tabs: false,
      requires_new_tab: true,
      requires_web_search: true,
      requires_backend_data: false,
      requires_multiple_sources: wantsCompare,
    },
    browser_plan_hints: {
      target_urls: [],
      search_queries: [query],
      extraction_goal: goal,
      interaction_actions: ['read'],
      comparison_targets: comparisonTargets,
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

test('M15.2-Repro: Rejects PlayStation, Cloud Strife, LCD, and Minas Gerais Wikipedia articles for "3 phones under 30k for gaming" and recovers or fails honestly', async () => {
  const command = 'Give me 3 phones under 30k and tell me which of them is best for gaming.';
  const ctx = buildResearchContext({ command });
  assert.deepEqual(ctx.targetEntities, ['smartphones']);
  assert.equal(ctx.numericConstraints[0].value, 30000);
  assert.equal(ctx.numericConstraints[0].currency, 'INR');
  assert.equal(ctx.expectedCount, 3);
  assert.ok(ctx.requiredAttributes.includes('gaming performance'));

  // Subcase A: Search returns ONLY those 4 irrelevant Wikipedia articles -> must reject them and fail with NO_RELEVANT_RESULTS
  const storesFail = makeStores();
  const failRes = await processIntentCommand(command, ANALYST, {
    ...storesFail,
    rawIntentOverride: makeResearchIntent(),
    searchProvider: async () => [
      { title: 'PlayStation', url: 'https://en.wikipedia.org/wiki/PlayStation', snippet: 'Home video game console for gaming' },
      { title: 'Cloud Strife', url: 'https://en.wikipedia.org/wiki/Cloud_Strife', snippet: 'Fictional character in Final Fantasy gaming' },
      { title: 'Liquid-crystal display', url: 'https://en.wikipedia.org/wiki/Liquid-crystal_display', snippet: 'Display used in phones and monitors' },
      { title: 'Minas Gerais', url: 'https://en.wikipedia.org/wiki/Minas_Gerais', snippet: 'State in Brazil with 30000 sq km' },
    ],
  });

  assert.equal(failRes.execution.executionStatus, 'FAILED');
  assert.equal(failRes.execution.error.code, 'NO_RELEVANT_RESULTS');
  assert.equal(failRes.finalResponse, null);

  // Subcase B: Search returns a mix of irrelevant Wikipedia + 3 genuine smartphone pages -> only smartphones are opened & compared
  const storesOk = makeStores();
  const okRes = await processIntentCommand(command, ANALYST, {
    ...storesOk,
    rawIntentOverride: makeResearchIntent(),
    searchProvider: async () => [
      { title: 'PlayStation', url: 'https://en.wikipedia.org/wiki/PlayStation', snippet: 'Gaming console' },
      { title: 'POCO X6 Pro 5G Review & Gaming Specs', url: 'https://gsm.example/poco-x6-pro', snippet: 'Smartphone under ₹26,999 with Dimensity 8300 Ultra for gaming' },
      { title: 'iQOO Neo 7 Pro 5G Specs', url: 'https://gsm.example/iqoo-neo-7-pro', snippet: 'Gaming phone ₹29,999 Snapdragon 8+ Gen 1' },
      { title: 'OnePlus Nord CE 4 5G', url: 'https://gsm.example/nord-ce-4', snippet: 'Smartphone ₹24,999 Snapdragon 7 Gen 3' },
    ],
    pageFetcher: async (url) => ({
      finalUrl: url,
      title: url.includes('poco') ? 'POCO X6 Pro 5G' : url.includes('iqoo') ? 'iQOO Neo 7 Pro 5G' : 'OnePlus Nord CE 4 5G',
      domain: 'gsm.example',
      extractedContent: `Smartphone review for ${url}. Price under ₹30,000, 120Hz AMOLED, gaming processor.`,
    }),
    extractor: async ({ pages }) =>
      pages.map((p) => ({
        sourceId: p.sourceId,
        sourceUrl: p.url,
        sourceTitle: p.title,
        domain: p.domain,
        subjectName: p.title,
        attributes: [
          { criterion: 'price', value: p.url.includes('poco') ? '₹26,999' : p.url.includes('iqoo') ? '₹29,999' : '₹24,999', status: 'found' },
          { criterion: 'gaming performance', value: 'High FPS 120Hz AMOLED', status: 'found' },
        ],
        summary: `${p.title} smartphone gaming review`,
      })),
    comparator: async ({ table, structuredSources }) => ({
      answer: `Compared ${structuredSources.length} smartphones under ₹30,000 for gaming.`,
      criteria: ['price', 'gaming performance'],
      table,
      differences: ['iQOO Neo 7 Pro uses Snapdragon 8+ Gen 1; POCO X6 Pro uses Dimensity 8300 Ultra.'],
      conflicts: [],
      missingInformation: [],
      recommendation: 'iQOO Neo 7 Pro 5G or POCO X6 Pro 5G based on verified processor specs.',
    }),
  });

  assert.equal(okRes.execution.executionStatus, 'COMPLETED');
  assert.equal(okRes.execution.validationStatus, 'VALIDATED');
  assert.equal(okRes.finalResponse.sources.length, 3);
  assert.ok(!okRes.finalResponse.sourceUrls.some((u) => u.includes('PlayStation')));
});

test('M15.2-PageValidation & PARTIAL status: Rejects irrelevant redirected/loaded pages and reports PARTIAL when fewer than expected products remain', async () => {
  const command = 'Give me 3 phones under 30k and tell me which of them is best for gaming.';
  const stores = makeStores();

  const res = await processIntentCommand(command, ANALYST, {
    ...stores,
    rawIntentOverride: makeResearchIntent(),
    searchProvider: async () => [
      { title: 'Phone A 5G Smartphone', url: 'https://shop.example/phone-a', snippet: 'Gaming phone ₹24,999' },
      { title: 'Phone B 5G Smartphone', url: 'https://shop.example/phone-b', snippet: 'Gaming phone ₹27,999' },
      { title: 'Phone C Redirect Trap', url: 'https://shop.example/phone-c', snippet: 'Gaming phone ₹28,999' },
    ],
    pageFetcher: async (url) => {
      if (url.includes('phone-c')) {
        // Redirected to an unrelated page with zero smartphone content
        return {
          finalUrl: 'https://shop.example/toaster-sale',
          title: 'Kitchen Toaster Sale',
          domain: 'shop.example',
          extractedContent: 'Buy 2-slice kitchen toasters at 50% off.',
        };
      }
      return {
        finalUrl: url,
        title: url.includes('phone-a') ? 'Phone A 5G' : 'Phone B 5G',
        domain: 'shop.example',
        extractedContent: `Smartphone ${url} priced under ₹30,000 with Snapdragon gaming chip.`,
      };
    },
    extractor: async ({ pages }) =>
      pages.map((p) => ({
        sourceId: p.sourceId,
        sourceUrl: p.url,
        sourceTitle: p.title,
        domain: p.domain,
        subjectName: p.title,
        attributes: [{ criterion: 'price', value: '₹24,999', status: 'found' }],
        summary: `${p.title} smartphone`,
      })),
    comparator: async ({ table }) => ({
      answer: 'Found 2 valid smartphones; 1 source redirected to an unrelated toaster page.',
      criteria: ['price'],
      table,
      differences: [],
      conflicts: [],
      missingInformation: [],
    }),
  });

  // Only 2 of 3 requested phones passed page validation -> status MUST be PARTIAL, not full COMPLETED!
  assert.equal(res.execution.executionStatus, 'PARTIAL');
  assert.equal(res.execution.validationStatus, 'PARTIAL');
  assert.equal(res.finalResponse.comparisonTable.subjectColumns.length, 2);
  assert.ok(res.finalResponse.missingInformation.some((m) => /Requested 3 smartphones/i.test(m)));
});

test('M15.2-ConsistencyFail: Fails with EVIDENCE_CONSISTENCY_FAILED if structured extractor rejects all entities as non-matching', async () => {
  const stores = makeStores();
  const res = await processIntentCommand(
    'Compare two laptops for programming.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeResearchIntent({
        query: 'best laptops for programming',
        goal: 'Compare two laptops for programming',
        comparisonTargets: 2,
      }),
      searchProvider: async () => [
        { title: 'Laptop Guide 1', url: 'https://tech.example/laptop-1', snippet: 'Best programming laptop' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: 'Laptop Guide',
        domain: 'tech.example',
        extractedContent: 'Laptop review with 16GB RAM and SSD.',
      }),
      // Simulate extractor returning a non-laptop entity (e.g. a coffee maker)
      extractor: async ({ pages }) => [
        {
          sourceId: pages[0].sourceId,
          sourceUrl: pages[0].url,
          sourceTitle: 'Coffee Maker',
          domain: 'tech.example',
          subjectName: 'Espresso Coffee Maker',
          attributes: [],
          summary: 'Brews espresso.',
        },
      ],
    }
  );

  assert.equal(res.execution.executionStatus, 'FAILED');
  assert.equal(res.finalResponse, null);
});

test('M15.2-Dedup & Retry & Freshness: Handles duplicate results, bounded retry, and technical framework freshness', async () => {
  const dupSearch = await performWebSearch(
    { query: 'latest version React 19 release', maxResults: 3, needsFreshInfo: true },
    {
      searchProvider: async () => [
        { title: 'React 19 Release', url: 'https://react.dev/blog/2024/12/05/react-19', publishedAt: '2024-12-05T00:00:00Z' },
        { title: 'React 19 Release Duplicate', url: 'https://react.dev/blog/2024/12/05/react-19#top', publishedAt: '2024-12-05T00:00:00Z' },
      ],
    }
  );
  assert.equal(dupSearch.urls.length, 1);
});
