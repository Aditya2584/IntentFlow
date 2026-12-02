import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore } from '../src/services/execution/workflow-executor.service.js';
import { buildResearchContext, assessTextAgainstResearchContext } from '../src/services/execution/research-context.service.js';
import { performWebSearch, rankAndFilterSearchResultsWithDiagnostics } from '../src/services/execution/web-search.service.js';
import { validateProductEligibility, extractStructuredForSources, compareExtractedSources } from '../src/services/execution/comparison-engine.service.js';
import { validateBrowserContext } from '../src/services/browser/browser-context.validator.js';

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

function makeCompareSearchIntent({
  query = 'best phones under 30000 gaming performance',
  goal = 'Compare the best three phones under ₹30,000 for gaming performance',
  comparisonTargets = 3,
} = {}) {
  return {
    intent: 'browser_task',
    task_category: 'BROWSER_RESEARCH',
    entity: 'browser',
    filters: [],
    operations: [{ type: 'compare', field: null, direction: null, aggregation: null, format: null }],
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
      requires_multiple_sources: true,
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
    expected_result_type: 'comparison',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: goal,
  };
}

test('QGate-1,2,3: Accepts modern gaming smartphones and rejects retro/outdated articles with reasons', async () => {
  const ctx = buildResearchContext({
    command: 'Compare the best three phones under ₹30,000 and tell me which one is best for gaming.',
  });

  assert.equal(ctx.category, 'smartphones');
  assert.equal(ctx.market, 'India');
  assert.equal(ctx.maxPrice, 30000);
  assert.equal(ctx.currency, 'INR');
  assert.equal(ctx.requiredQuantity, 3);
  assert.equal(ctx.comparisonPurpose, 'gaming performance');

  const rawResults = [
    {
      title: '1980s Vinyl Record Phone-In Gaming History',
      url: 'https://retro.example/vinyl-phone-in',
      snippet: 'Interactive phone-in games played over landline and vinyl records.',
      publishedAt: '2024-01-01T00:00:00Z',
    },
    {
      title: '2015 Commodore Gaming Phone Review',
      url: 'https://archive.example/commodore-2015',
      snippet: 'Commodore PET smartphone launched in 2015 for retro mobile gaming.',
      publishedAt: '2015-07-15T00:00:00Z',
    },
    {
      title: 'ASUS ROG Gaming Phone 2018 Review',
      url: 'https://reviews.example/asus-rog-2018',
      snippet: '2018 flagship gaming smartphone with Snapdragon 845.',
      publishedAt: '2018-10-10T00:00:00Z',
    },
    {
      title: 'iQOO Neo 9 Pro 5G Gaming Review India',
      url: 'https://tech.example/iqoo-neo-9-pro',
      snippet: 'Snapdragon 8 Gen 2, 144Hz AMOLED, ₹29,999 in India.',
      publishedAt: '2025-05-10T00:00:00Z',
    },
    {
      title: 'POCO X6 Pro 5G Gaming Benchmark India',
      url: 'https://tech.example/poco-x6-pro',
      snippet: 'Dimensity 8300 Ultra, 120Hz AMOLED, ₹26,999 in India.',
      publishedAt: '2025-04-12T00:00:00Z',
    },
    {
      title: 'OnePlus Nord 4 5G Gaming Test',
      url: 'https://tech.example/oneplus-nord-4',
      snippet: 'Snapdragon 7+ Gen 3, 5500mAh battery, ₹29,999 in India.',
      publishedAt: '2025-06-01T00:00:00Z',
    },
  ];

  const { results, rejected } = rankAndFilterSearchResultsWithDiagnostics(rawResults, {
    query: 'best phones under 30000 gaming performance',
    maxResults: 5,
    needsFreshInfo: true,
    researchContext: ctx,
  });

  assert.equal(results.length, 3);
  assert.equal(rejected.length, 3);
  assert.ok(rejected.every((r) => typeof r.reason === 'string' && r.reason.length > 0));
  assert.ok(results.every((r) => !r.url.includes('retro') && !r.url.includes('2015') && !r.url.includes('2018')));
});

test('QGate-4 & 5: Rejects unverified/over-budget prices and deduplicates identical product models across articles', async () => {
  const ctx = buildResearchContext({
    command: 'Compare the best three phones under ₹30,000 and tell me which one is best for gaming.',
  });

  // Unverified price (even if article title says "under 30000")
  const unverified = validateProductEligibility(
    {
      subjectName: 'RedMagic 9 Series',
      sourceUrl: 'https://tech.example/phones-under-30000-redmagic',
      sourceTitle: 'Best Gaming Phones Under 30000',
      summary: 'RedMagic 9 smartphone gaming flagship with Snapdragon 8 Gen 3.',
      productDetails: {
        productName: 'RedMagic 9 Pro',
        model: 'RedMagic 9 Pro',
        priceValue: null,
        priceStatus: 'missing',
      },
      attributes: [{ criterion: 'Processor', value: 'Snapdragon 8 Gen 3', status: 'found' }],
    },
    ctx
  );
  assert.equal(unverified.eligible, false);
  assert.equal(unverified.priceVerified, false);

  // Over-budget verified price
  const overBudget = validateProductEligibility(
    {
      subjectName: 'RedMagic 9 Pro',
      sourceUrl: 'https://tech.example/redmagic-9-pro',
      summary: 'RedMagic 9 Pro gaming smartphone.',
      productDetails: {
        productName: 'RedMagic 9 Pro',
        model: 'RedMagic 9 Pro',
        priceValue: 62999,
        currency: 'INR',
        priceStatus: 'verified',
      },
      attributes: [{ criterion: 'Price', value: '₹62,999', status: 'found' }],
    },
    ctx
  );
  assert.equal(overBudget.eligible, false);
  assert.match(overBudget.reason, /exceeds budget/i);

  // Duplicate product across two different URLs is counted once
  const extracted = await extractStructuredForSources(
    {
      pages: [
        { sourceId: 'S1', url: 'https://a.example/poco-x6-pro', title: 'POCO X6 Pro Review', domain: 'a.example', extractionStatus: 'extracted', extractedContent: 'POCO X6 Pro ₹26,999' },
        { sourceId: 'S2', url: 'https://b.example/poco-x6-pro-gaming', title: 'POCO X6 Pro Gaming', domain: 'b.example', extractionStatus: 'extracted', extractedContent: 'POCO X6 Pro 5G ₹26,999' },
      ],
      researchContext: ctx,
    },
    {
      strictProductValidation: true,
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.sourceId === 'S1' ? 'POCO X6 Pro' : 'POCO X6 Pro 5G',
          productDetails: {
            productName: 'POCO X6 Pro 5G',
            model: 'POCO X6 Pro 5G',
            priceValue: 26999,
            currency: 'INR',
            priceStatus: 'verified',
          },
          attributes: [{ criterion: 'Price', value: '₹26,999', status: 'found' }],
          summary: 'Dimensity 8300 Ultra gaming smartphone at ₹26,999.',
        })),
    }
  );

  assert.equal(extracted.structuredSources.length, 1);
  assert.equal(extracted.duplicateProductCount, 1);
});

test('QGate-6,7,8,9: Fewer than 3 eligible phones yields PARTIALLY_COMPLETED, keeps missing benchmarks explicit, and cleans criteria', async () => {
  const res = await processIntentCommand(
    'Compare the best three phones under ₹30,000 and tell me which one is best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      allowBoundedRetry: false,
      rawIntentOverride: makeCompareSearchIntent(),
      searchProvider: async () => [
        { title: 'iQOO Z9 5G Gaming Review', url: 'https://tech.example/iqoo-z9', snippet: 'iQOO Z9 ₹19,999 Dimensity 7200 smartphone' },
        { title: 'POCO X6 Pro 5G Review', url: 'https://tech.example/poco-x6-pro', snippet: 'POCO X6 Pro ₹26,999 Dimensity 8300 Ultra smartphone' },
        { title: 'RedMagic 9 Pro Flagship', url: 'https://tech.example/redmagic-9', snippet: 'RedMagic 9 Pro Snapdragon 8 Gen 3 smartphone' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: url,
        domain: 'tech.example',
        extractedContent: `Smartphone review for ${url}. 5G AMOLED gaming specs.`,
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => {
          if (p.url.includes('iqoo-z9')) {
            return {
              sourceId: p.sourceId,
              sourceUrl: p.url,
              sourceTitle: p.title,
              domain: p.domain,
              subjectName: 'iQOO Z9 5G',
              productDetails: { productName: 'iQOO Z9 5G', model: 'iQOO Z9 5G', priceValue: 19999, currency: 'INR', priceStatus: 'verified' },
              attributes: [
                { criterion: 'Price', value: '₹19,999', status: 'found' },
                { criterion: 'Processor', value: 'Dimensity 7200', status: 'found' },
                { criterion: 'Gaming Benchmarks', value: null, status: 'not_mentioned' },
              ],
              summary: 'iQOO Z9 5G smartphone at ₹19,999.',
            };
          }
          if (p.url.includes('poco-x6-pro')) {
            return {
              sourceId: p.sourceId,
              sourceUrl: p.url,
              sourceTitle: p.title,
              domain: p.domain,
              subjectName: 'POCO X6 Pro 5G',
              productDetails: { productName: 'POCO X6 Pro 5G', model: 'POCO X6 Pro 5G', priceValue: 26999, currency: 'INR', priceStatus: 'verified' },
              attributes: [
                { criterion: 'Price', value: '₹26,999', status: 'found' },
                { criterion: 'Processor', value: 'Dimensity 8300 Ultra', status: 'found' },
                { criterion: 'Gaming Benchmarks', value: '60fps BGMI', status: 'found' },
              ],
              summary: 'POCO X6 Pro 5G smartphone at ₹26,999.',
            };
          }
          // RedMagic 9 has no verified price -> rejected by eligibility gate
          return {
            sourceId: p.sourceId,
            sourceUrl: p.url,
            sourceTitle: p.title,
            domain: p.domain,
            subjectName: 'RedMagic 9 Pro',
            productDetails: { productName: 'RedMagic 9 Pro', model: 'RedMagic 9 Pro', priceValue: null, priceStatus: 'missing' },
            attributes: [{ criterion: 'Processor', value: 'Snapdragon 8 Gen 3', status: 'found' }],
            summary: 'RedMagic 9 Pro gaming smartphone.',
          };
        }),
      comparator: async ({ table, structuredSources }) => ({
        answer: `Verified ${structuredSources.length} of 3 requested smartphones under ₹30,000.`,
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: ['POCO X6 Pro 5G has Dimensity 8300 Ultra vs Dimensity 7200 on iQOO Z9 5G.'],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'PARTIAL');
  assert.equal(res.execution.goalStatus, 'PARTIALLY_COMPLETED');
  assert.equal(res.execution.nodeResults[0].nodeStatus, 'NODE_COMPLETED');
  assert.equal(res.execution.nodeResults[0].outputValidationStatus, 'OUTPUT_VALIDATED');

  const tableRows = res.finalResponse.comparisonTable.rows;
  assert.ok(!tableRows.some((r) => /top three phones|determine which/i.test(r.criterion)));
  const benchRow = tableRows.find((r) => r.criterion === 'Gaming Benchmarks');
  assert.ok(benchRow);
  const iqooBenchCell = benchRow.values.find((v) => v.sourceLabel.includes('iQOO'));
  assert.equal(iqooBenchCell.value, 'Not found in sources');
});

test('QGate-9b: Goal completion succeeds (GOAL_COMPLETED) only when 3 distinct eligible phones are verified', async () => {
  const res = await processIntentCommand(
    'Compare the best three phones under ₹30,000 and tell me which one is best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeCompareSearchIntent(),
      searchProvider: async () => [
        { title: 'iQOO Neo 9 Pro Gaming', url: 'https://tech.example/iqoo', snippet: 'Smartphone ₹29,999 Snapdragon 8 Gen 2' },
        { title: 'POCO X6 Pro Gaming', url: 'https://tech.example/poco', snippet: 'Smartphone ₹26,999 Dimensity 8300 Ultra' },
        { title: 'OnePlus Nord 4 Gaming', url: 'https://tech.example/nord', snippet: 'Smartphone ₹29,999 Snapdragon 7+ Gen 3' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'tech.example', extractedContent: '5G gaming smartphone review' }),
      extractor: async ({ pages }) =>
        pages.map((p, i) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
          productDetails: {
            productName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
            model: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
            priceValue: [29999, 26999, 29999][i],
            currency: 'INR',
            priceStatus: 'verified',
          },
          attributes: [
            { criterion: 'Price', value: ['₹29,999', '₹26,999', '₹29,999'][i], status: 'found' },
            { criterion: 'Processor', value: ['Snapdragon 8 Gen 2', 'Dimensity 8300 Ultra', 'Snapdragon 7+ Gen 3'][i], status: 'found' },
          ],
          summary: 'Gaming smartphone.',
        })),
      comparator: async ({ table }) => ({
        answer: 'Compared 3 verified smartphones under ₹30,000; iQOO Neo 9 Pro leads with Snapdragon 8 Gen 2.',
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: [],
        conflicts: [],
        missingInformation: [],
        recommendation: 'iQOO Neo 9 Pro',
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.goalStatus, 'GOAL_COMPLETED');
});

test('QGate-10 & Multi-Domain (5 scenarios): Laptops, Smartwatches, SaaS Pricing, Official React Docs, and Restricted Active Tab', async () => {
  // Scenario A: Restricted active tab does not block independent laptop comparison
  const restrictedCtx = validateBrowserContext({
    sessionId: 'qgate-restricted',
    source: 'chrome_extension',
    timestamp: '2026-12-02T12:00:00.000Z',
    availability: { status: 'restricted', reason: 'Chrome settings page cannot be inspected.' },
    grantedPermissions: { origins: [], allowActiveTab: false, allowSelectedTabs: false, allowNewTabs: false, extractionPermitted: false },
    activeTab: null,
    selectedTabs: [],
  });
  assert.equal(restrictedCtx.valid, true);

  const laptopRes = await processIntentCommand(
    'Compare two laptops for programming.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: restrictedCtx.data,
      browserContextSummary: restrictedCtx.untrustedSummary,
      rawIntentOverride: makeCompareSearchIntent({ query: 'best laptops for programming', goal: 'Compare two laptops for programming', comparisonTargets: 2 }),
      searchProvider: async () => [
        { title: 'ThinkPad X1 Carbon Review', url: 'https://tech.example/thinkpad', snippet: 'Laptop with Ryzen/Intel, 16GB RAM, SSD' },
        { title: 'MacBook Pro 14 Review', url: 'https://tech.example/mbp14', snippet: 'MacBook Pro laptop with 16GB RAM, SSD' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'tech.example', extractedContent: 'Laptop programming review 16GB RAM SSD.' }),
      extractor: async ({ pages }) =>
        pages.map((p, i) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: i === 0 ? 'ThinkPad X1 Carbon' : 'MacBook Pro 14',
          attributes: [{ criterion: 'RAM', value: '16GB', status: 'found' }],
          summary: 'Programming laptop.',
        })),
      comparator: async ({ table }) => ({ answer: 'Compared 2 laptops.', criteria: ['RAM'], table, differences: [], conflicts: [], missingInformation: [] }),
    }
  );
  assert.equal(laptopRes.execution.goalStatus, 'GOAL_COMPLETED');

  // Scenario B: Smartwatch entity check
  const watchCtx = buildResearchContext({ command: 'Compare 2 smartwatches for battery life.' });
  assert.equal(watchCtx.category, 'smartwatches');
  assert.equal(assessTextAgainstResearchContext({ title: 'Garmin Forerunner 265', url: 'https://watch.example/265', text: 'AMOLED smartwatch with 13-day battery and GPS.' }, watchCtx).relevant, true);

  // Scenario C: SaaS pricing comparison
  const saasCtx = buildResearchContext({ command: 'Compare pricing plans of Notion and Linear.' });
  assert.equal(saasCtx.category, 'saas');
  assert.equal(assessTextAgainstResearchContext({ title: 'Notion Pricing Plans', url: 'https://notion.so/pricing', text: 'Free, Plus, Business, Enterprise plans per user per month.' }, saasCtx).relevant, true);

  // Scenario D: Official React docs preference
  const reactCtx = buildResearchContext({ command: 'Find official React documentation about Server Components.' });
  assert.equal(reactCtx.preferOfficialDocs, true);

  // Scenario E (Test 11): Existing business-data workflow still plans and stays READY
  const dbRes = await processIntentCommand('Show all failed payments.', ANALYST, makeStores());
  assert.equal(dbRes.workflow.workflowStatus, 'READY');
  assert.equal(dbRes.workflow.nodes[0].toolId, 'data.fetch');
});
