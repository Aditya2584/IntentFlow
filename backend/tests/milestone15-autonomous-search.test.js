import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { validateBrowserContext } from '../src/services/browser/browser-context.validator.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import {
  cancelWorkflowExecution,
  createInMemoryExecutionStore,
  executeReadOnlyBrowserWorkflow,
} from '../src/services/execution/workflow-executor.service.js';
import { createWorkflowTabTracker } from '../src/services/execution/tab-manager.service.js';
import { rankAndSelectSearchResults } from '../src/services/execution/web-search.service.js';
import { executeReadOnlyBrowserNode } from '../src/services/execution/browser-tools.executor.js';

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

function makeAutonomousIntent({
  query = 'smartwatches under 10000 with built-in GPS',
  goal = 'Find three smartwatches under ₹10,000 with built-in GPS and compare their features',
  requiresExistingTab = false,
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
      requires_existing_tab: requiresExistingTab,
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

test('M15-A: Autonomous smartwatch research without user URLs searches, opens tabs, extracts, and compares', async () => {
  const stores = makeStores();
  const discovered = [
    { title: 'Amazfit Bip 5', url: 'https://shop.example/amazfit-bip-5', snippet: '₹7,499 with built-in GPS' },
    { title: 'Noise ColorFit Pro 5 Max', url: 'https://shop.example/noise-pro-5', snippet: '₹4,999 with GPS' },
    { title: 'Realme Watch 3 Pro', url: 'https://shop.example/realme-watch-3', snippet: '₹4,499 with GPS' },
  ];

  const res = await processIntentCommand(
    'Find three smartwatches under ₹10,000 with built-in GPS and compare their features.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeAutonomousIntent(),
      searchProvider: async () => discovered,
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: discovered.find((d) => d.url === url)?.title || url,
        domain: 'shop.example',
        extractedContent: `Verified spec page for ${url}. Price under ₹10,000, built-in GPS, 7-10 day battery.`,
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.title,
          attributes: [{ criterion: 'GPS', value: 'Built-in GPS', status: 'found' }],
          summary: p.title,
        })),
      comparator: async ({ table, structuredSources }) => ({
        answer: `Compared ${structuredSources.length} GPS smartwatches under ₹10,000.`,
        criteria: ['GPS'],
        table,
        differences: ['Prices range from ₹4,499 to ₹7,499.'],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.workflow.workflowStatus, 'READY');
  assert.deepEqual(
    res.workflow.nodes.map((n) => n.actionType),
    ['search_web', 'open_url', 'read_multiple_pages', 'extract_structured_information', 'compare_sources']
  );
  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.searchSummary.searchPerformed, true);
  assert.equal(res.execution.workflowTabs.length, 3);
  assert.equal(res.finalResponse.sources.length, 3);
});

test('M15-B & M15-D: Prioritizes official documentation and preserves publication dates for fresh topics', () => {
  const rankedDocs = rankAndSelectSearchResults(
    [
      { title: 'Random Blog on RSC', url: 'https://blog.example/rsc', snippet: 'Blog post' },
      { title: 'React Server Components – React', url: 'https://react.dev/reference/rsc/server-components', snippet: 'Official docs' },
    ],
    { query: 'React Server Components', maxResults: 2, preferOfficialDocs: true }
  );
  assert.equal(rankedDocs[0].domain, 'react.dev');
  assert.equal(rankedDocs[0].sourceType, 'official');

  const recentIso = new Date().toISOString();
  const rankedFresh = rankAndSelectSearchResults(
    [
      { title: 'Old 2020 Post', url: 'https://news.example/old', publishedAt: '2020-01-01T00:00:00Z' },
      { title: 'Recent AI Agents Update', url: 'https://news.example/new', publishedAt: recentIso },
    ],
    { query: 'recent developments in AI agents', maxResults: 2, needsFreshInfo: true }
  );
  assert.equal(rankedFresh[0].url, 'https://news.example/new');
  assert.equal(rankedFresh[0].publishedAt, recentIso);
});

test('M15-E: Includes active user tab automatically alongside discovered alternative URLs', async () => {
  const stores = makeStores();
  const activeUrl = 'https://www.amazon.in/dp/B0USERACTIVE';
  const ctxCheck = validateBrowserContext({
    sessionId: 'm15-e',
    source: 'chrome_extension',
    timestamp: '2026-12-02T10:30:00.000Z',
    availability: { status: 'accessible', reason: null },
    grantedPermissions: {
      origins: ['https://www.amazon.in/*'],
      allowActiveTab: true,
      allowSelectedTabs: false,
      allowNewTabs: false,
      extractionPermitted: true,
    },
    activeTab: {
      tabId: '777',
      url: activeUrl,
      title: 'User Active Watch',
      accessStatus: 'accessible',
      metadata: { domain: 'www.amazon.in', extractionStatus: 'extracted' },
      extractedContent: 'User Active Watch. Price: ₹1,499.',
      userSelected: true,
      isActive: true,
    },
    selectedTabs: [],
  });

  const res = await processIntentCommand(
    'Find two alternatives to this product and compare them.',
    ANALYST,
    {
      ...stores,
      browserContext: ctxCheck.data,
      browserContextSummary: ctxCheck.untrustedSummary,
      rawIntentOverride: makeAutonomousIntent({
        query: 'smartwatch alternatives',
        goal: 'Find two alternatives to this product and compare them',
        requiresExistingTab: true,
        wantsCompare: true,
        comparisonTargets: 2,
      }),
      searchProvider: async () => [
        { title: 'Alt Smartwatch 1', url: 'https://alt.example/smartwatch-1' },
        { title: 'Alt Smartwatch 2', url: 'https://alt.example/smartwatch-2' },
      ],
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: url,
        domain: 'alt.example',
        extractedContent: `Price ₹2,499 for ${url}`,
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.title,
          attributes: [{ criterion: 'Price', value: p.url === activeUrl ? '₹1,499' : '₹2,499', status: 'found' }],
          summary: p.title,
        })),
      comparator: async ({ table }) => ({
        answer: 'Compared active watch with 2 discovered alternatives.',
        criteria: ['Price'],
        table,
        differences: ['Active watch is ₹1,499 vs ₹2,499.'],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.ok(res.finalResponse.sourceUrls.includes(activeUrl));
  assert.equal(res.finalResponse.sources.length, 3);
});

test('M15-F: Reports search failure honestly without fabricating search results', async () => {
  const stores = makeStores();
  const res = await processIntentCommand(
    'Find three popular project management tools and compare their free plans.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeAutonomousIntent({
        query: 'project management tools free plans',
        goal: 'Compare three project management tools',
      }),
      searchProvider: async () => {
        const err = new Error('Search provider offline.');
        err.code = 'SEARCH_PROVIDER_UNAVAILABLE';
        throw err;
      },
    }
  );

  assert.equal(res.execution.executionStatus, 'FAILED');
  assert.equal(res.execution.error.code, 'SEARCH_PROVIDER_UNAVAILABLE');
  assert.equal(res.finalResponse, null);
  assert.equal(res.execution.nodeResults[0].status, 'FAILED');
  assert.equal(res.execution.nodeResults[1].status, 'SKIPPED');
});

test('M15-H & M15-I & M15-J: Protects user tabs, supports cancellation, and blocks unsafe URLs/tools', async () => {
  const tracker = createWorkflowTabTracker({
    maxTabs: 3,
    userOwnedTabIds: ['USER-TAB-1'],
    originalActiveTab: { tabId: 'USER-TAB-1' },
  });

  const t1 = tracker.registerOpenedTab({ url: 'https://example.com/a' });
  const t1Dup = tracker.registerOpenedTab({ url: 'https://example.com/a/' });
  assert.equal(t1Dup.reused, true);
  assert.equal(t1Dup.tabId, t1.tabId);

  // User-owned tab cannot be closed
  assert.throws(
    () =>
      executeReadOnlyBrowserNode({
        node: { nodeId: 'n_close', toolId: 'browser.close_tab', inputs: { tabId: 'USER-TAB-1' } },
        options: { tabTracker: tracker },
      }),
    (err) => err.code === 'USER_TAB_PROTECTION_VIOLATION'
  );

  // Malicious URL rejected
  assert.throws(
    () => tracker.registerOpenedTab({ url: 'javascript:alert(1)' }),
    (err) => err.code === 'UNSUPPORTED_URL'
  );

  // Cancellation stops further node execution and cleans up workflow tabs
  const stores = makeStores();
  const executionId = 'EXE-CANCEL-TEST';
  const res = await executeReadOnlyBrowserWorkflow(
    {
      workflow: {
        workflowId: 'WF-CANCEL',
        workflowVersion: 1,
        workflowStatus: 'READY',
        nodes: [
          { nodeId: 'n1', toolId: 'browser.search_web', toolName: 'search_web', inputs: { query: 'test', maxResults: 2 }, dependsOn: [] },
          { nodeId: 'n2', toolId: 'browser.open_url', toolName: 'open_url', inputs: { url: null, purpose: 'test', active: false, inputRef: { sourceNodeId: 'n1', outputField: 'urls', expectedType: 'search_results' } }, dependsOn: ['n1'] },
        ],
        edges: [{ fromNodeId: 'n1', toNodeId: 'n2' }],
      },
      command: 'test cancel',
      principal: ANALYST,
      authorization: { authorized: true },
      approval: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' },
      browserContext: null,
    },
    {
      ...stores,
      executionId,
      searchProvider: async () => {
        // Trigger cancellation right after search completes, before n2 runs
        cancelWorkflowExecution(executionId);
        return [{ title: 'Example', url: 'https://example.com' }];
      },
    }
  );

  assert.equal(res.executionStatus, 'CANCELLED');
  assert.equal(res.error.code, 'WORKFLOW_CANCELLED');
  assert.equal(res.nodeResults[1].status, 'SKIPPED');
});
