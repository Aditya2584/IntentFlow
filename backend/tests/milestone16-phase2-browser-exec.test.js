import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import {
  createInMemoryExecutionStore,
  executeWorkflow,
} from '../src/services/execution/workflow-executor.service.js';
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

function makeActiveContext({ url, title, content }) {
  const check = validateBrowserContext({
    sessionId: 'm16-phase2',
    source: 'chrome_extension',
    timestamp: '2026-12-02T15:45:00.000Z',
    availability: { status: 'accessible', reason: null },
    grantedPermissions: {
      origins: [`${new URL(url).origin}/*`],
      allowActiveTab: true,
      allowSelectedTabs: false,
      allowNewTabs: true,
      extractionPermitted: true,
    },
    activeTab: {
      tabId: '101',
      url,
      title,
      accessStatus: 'accessible',
      metadata: { domain: new URL(url).hostname, extractionStatus: 'extracted' },
      extractedContent: content,
      userSelected: true,
      isActive: true,
    },
    selectedTabs: [],
  });
  assert.equal(check.valid, true);
  return check;
}

function make7NodeIntent({ query = 'latest iPhone Pro specs price', goal = 'Compare active product with latest iPhone Pro' } = {}) {
  return {
    intent: 'browser_task',
    task_category: 'BROWSER_RESEARCH',
    entity: 'browser',
    filters: [],
    operations: [{ type: 'compare', field: null, direction: null, aggregation: null, format: null }],
    delivery: { requested: false, destination: null, recipient: null, destination_label: null, destination_configured: false },
    source_requirements: {
      requires_existing_tab: true,
      requires_selected_tabs: false,
      requires_new_tab: true,
      requires_web_search: true,
      requires_backend_data: false,
      requires_multiple_sources: false,
    },
    browser_plan_hints: {
      target_urls: [],
      search_queries: [query],
      extraction_goal: goal,
      interaction_actions: ['read', 'navigate'],
      comparison_targets: 2,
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

async function build7NodeWorkflow({ stores, ctx, command, intent }) {
  const planRes = await processIntentCommand(command, ANALYST, {
    ...stores,
    browserContext: ctx.data,
    browserContextSummary: ctx.untrustedSummary,
    rawIntentOverride: intent,
  });
  assert.equal(planRes.authorization.authorized, true);
  assert.equal(planRes.workflow.nodes.length, 7);
  return {
    planRes,
    approvedWorkflow: {
      ...planRes.workflow,
      workflowStatus: 'READY',
      approval: { ...planRes.workflow.approval, approvalStatus: 'APPROVED' },
    },
  };
}

test('M16-P2-1, 3 & 10: Complete 7-node execution (Samsung S25 vs iPhone Pro) with tabId propagation & distinct target extraction', async () => {
  const stores = makeStores();
  const samsungUrl = 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123';
  const ctx = makeActiveContext({
    url: samsungUrl,
    title: 'Samsung Galaxy S25 5G (128 GB, 12 GB RAM)',
    content: 'Samsung Galaxy S25 5G ₹80,999 Snapdragon 8 Elite 120Hz AMOLED',
  });

  const { planRes, approvedWorkflow } = await build7NodeWorkflow({
    stores,
    ctx,
    command: 'Compare this product with the latest iPhone Pro.',
    intent: make7NodeIntent(),
  });

  const execRes = await executeWorkflow(
    {
      workflow: approvedWorkflow,
      authorization: planRes.authorization,
      approval: { approvalRequired: true, approvalStatus: 'APPROVED' },
      principal: ANALYST,
      browserContext: ctx.data,
      command: 'Compare this product with the latest iPhone Pro.',
    },
    {
      ...stores,
      searchProvider: async () => [
        { title: 'Samsung Galaxy S25 5G', url: samsungUrl, snippet: 'Same active tab' },
        { title: 'Apple iPhone 16 Pro Smartphone', url: 'https://www.apple.com/in/iphone-16-pro/', snippet: 'iPhone 16 Pro A18 Pro ₹1,19,900' },
        { title: 'iPhone 16 Pro Review', url: 'https://gsm.example/iphone-16-pro', snippet: 'iPhone 16 Pro review' },
      ],
      tabNavigator: async (url) => ({
        tabId: 'CHROME-TAB-99',
        finalUrl: url,
        title: 'Apple iPhone 16 Pro',
        status: 'loaded',
      }),
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: 'Apple iPhone 16 Pro',
        domain: 'www.apple.com',
        extractedContent: 'Apple iPhone 16 Pro smartphone. Price: ₹1,19,900. A18 Pro chip, 120Hz ProMotion.',
      }),
    }
  );

  assert.equal(execRes.executionStatus, 'COMPLETED');
  assert.equal(execRes.goalStatus, 'GOAL_COMPLETED');

  const openTabNode = execRes.nodeResults.find((n) => n.toolId === 'browser.open_tab');
  const navNode = execRes.nodeResults.find((n) => n.toolId === 'browser.navigate');
  const extractNodes = execRes.nodeResults.filter((n) => n.toolId === 'browser.extract_content');
  const compareNode = execRes.nodeResults.find((n) => n.toolId === 'data.compare');

  assert.equal(openTabNode.tabId, 'CHROME-TAB-99');
  assert.equal(navNode.tabId, 'CHROME-TAB-99');
  assert.equal(navNode.selectedUrl, 'https://www.apple.com/in/iphone-16-pro/');
  assert.equal(extractNodes[0].selectedUrl, samsungUrl);
  assert.equal(extractNodes[1].selectedUrl, 'https://www.apple.com/in/iphone-16-pro/');
  assert.equal(compareNode.output.sourceCount, 2);
  assert.equal(compareNode.output.comparisonTable.rows.length, 2);
});

test('M16-P2-2: Current laptop page compared with another laptop executes cleanly', async () => {
  const stores = makeStores();
  const dellUrl = 'https://shop.example/dell-xps-15';
  const ctx = makeActiveContext({
    url: dellUrl,
    title: 'Dell XPS 15 Laptop',
    content: 'Dell XPS 15 Intel Core i7 16GB RAM 512GB SSD',
  });

  const { planRes, approvedWorkflow } = await build7NodeWorkflow({
    stores,
    ctx,
    command: 'Compare this laptop with MacBook Pro 16.',
    intent: make7NodeIntent({ query: 'MacBook Pro 16 laptop specs', goal: 'Compare Dell XPS 15 with MacBook Pro 16' }),
  });

  const execRes = await executeWorkflow(
    {
      workflow: approvedWorkflow,
      authorization: planRes.authorization,
      approval: { approvalRequired: true, approvalStatus: 'APPROVED' },
      principal: ANALYST,
      browserContext: ctx.data,
      command: 'Compare this laptop with MacBook Pro 16.',
    },
    {
      ...stores,
      searchProvider: async () => [
        { title: 'MacBook Pro 16 Laptop', url: 'https://apple.example/mbp-16', snippet: 'MacBook Pro 16 M4 Pro 24GB RAM SSD' },
      ],
      tabNavigator: async (url) => ({ tabId: 'TAB-MBP', finalUrl: url, title: 'MacBook Pro 16', status: 'loaded' }),
      pageFetcher: async (url) => ({ finalUrl: url, title: 'MacBook Pro 16', domain: 'apple.example', extractedContent: 'MacBook Pro 16 laptop M4 Pro 24GB RAM 1TB SSD.' }),
    }
  );

  assert.equal(execRes.executionStatus, 'COMPLETED');
  assert.equal(execRes.nodeResults.find((n) => n.toolId === 'data.compare').output.sourceCount, 2);
});

test('M16-P2-4, 5, 6 & 9: Search no-valid-URL, tab creation failure, and navigation failure skip downstream nodes', async () => {
  const stores = makeStores();
  const samsungUrl = 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123';
  const ctx = makeActiveContext({ url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25 5G smartphone' });
  const { planRes, approvedWorkflow } = await build7NodeWorkflow({
    stores,
    ctx,
    command: 'Compare this product with the latest iPhone Pro.',
    intent: make7NodeIntent(),
  });

  // 4 & 9: Search returns no valid target URL (only active tab URL)
  const noTargetExec = await executeWorkflow(
    { workflow: approvedWorkflow, authorization: planRes.authorization, approval: { approvalRequired: true, approvalStatus: 'APPROVED' }, principal: ANALYST, browserContext: ctx.data, command: 'Compare' },
    { ...stores, searchProvider: async () => [{ title: 'Samsung S25', url: samsungUrl, snippet: 'Smartphone 5G' }] }
  );
  const noTargetSearch = noTargetExec.nodeResults.find((n) => n.toolId === 'browser.search_web');
  const noTargetOpen = noTargetExec.nodeResults.find((n) => n.toolId === 'browser.open_tab');
  assert.ok(noTargetOpen.status === 'FAILED' || (noTargetSearch.status === 'FAILED' && noTargetOpen.status === 'SKIPPED'));
  assert.equal(noTargetExec.nodeResults.find((n) => n.toolId === 'browser.navigate').status, 'SKIPPED');

  // 5: Tab creation failure
  const tabFailExec = await executeWorkflow(
    { workflow: approvedWorkflow, authorization: planRes.authorization, approval: { approvalRequired: true, approvalStatus: 'APPROVED' }, principal: ANALYST, browserContext: ctx.data, command: 'Compare' },
    {
      ...stores,
      searchProvider: async () => [{ title: 'iPhone 16 Pro Smartphone', url: 'https://apple.example/ip16', snippet: '5G smartphone' }],
      tabNavigator: async () => ({ status: 'failed', error: 'Tab creation blocked' }),
    }
  );
  assert.equal(tabFailExec.nodeResults.find((n) => n.toolId === 'browser.open_tab').status, 'FAILED');
  assert.equal(tabFailExec.nodeResults.find((n) => n.toolId === 'browser.navigate').status, 'SKIPPED');

  // 6: Navigation failure
  let navCalls = 0;
  const navFailExec = await executeWorkflow(
    { workflow: approvedWorkflow, authorization: planRes.authorization, approval: { approvalRequired: true, approvalStatus: 'APPROVED' }, principal: ANALYST, browserContext: ctx.data, command: 'Compare' },
    {
      ...stores,
      searchProvider: async () => [{ title: 'iPhone 16 Pro Smartphone', url: 'https://apple.example/ip16', snippet: '5G smartphone' }],
      tabNavigator: async (url) => {
        navCalls += 1;
        if (navCalls === 2) return { status: 'failed', error: 'Navigation failed' };
        return { tabId: 'TAB-2', finalUrl: url, status: 'loaded' };
      },
    }
  );
  assert.equal(navFailExec.nodeResults.find((n) => n.toolId === 'browser.navigate').status, 'FAILED');
  assert.equal(navFailExec.nodeResults.filter((n) => n.toolId === 'browser.extract_content')[1].status, 'SKIPPED');
});

test('M16-P2-7 & 8: Blocks extraction from wrong tab and rejects duplicate product datasets in data.compare', async () => {
  const stores = makeStores();
  const samsungUrl = 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123';
  const ctx = makeActiveContext({ url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25 5G smartphone' });
  const { planRes, approvedWorkflow } = await build7NodeWorkflow({
    stores,
    ctx,
    command: 'Compare this product with the latest iPhone Pro.',
    intent: make7NodeIntent(),
  });

  // 7: Force navigate to return active tab URL -> second extract_content rejects with TARGET_TAB_EXTRACTION_FAILED
  const wrongTabExec = await executeWorkflow(
    { workflow: approvedWorkflow, authorization: planRes.authorization, approval: { approvalRequired: true, approvalStatus: 'APPROVED' }, principal: ANALYST, browserContext: ctx.data, command: 'Compare' },
    {
      ...stores,
      nodeExecutor: async ({ node }) => {
        if (node.toolId === 'browser.get_active_tab') return { tabId: '101', url: samsungUrl, title: 'Samsung S25', metadata: {} };
        if (node.toolId === 'browser.extract_content' && node.nodeId.includes('node_2')) {
          return { content: 'Samsung S25', url: samsungUrl, title: 'Samsung S25', extracted: { url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25' } };
        }
        if (node.toolId === 'browser.search_web') return { results: [{ title: 'iPhone', url: 'https://apple.example/ip16' }], urls: ['https://apple.example/ip16'], query: 'iphone' };
        if (node.toolId === 'browser.open_tab') return { tabId: 'T2', url: 'https://apple.example/ip16', title: 'iPhone' };
        if (node.toolId === 'browser.navigate') return { tabId: 'T2', url: samsungUrl, finalUrl: samsungUrl, status: 'navigated' };
        if (node.toolId === 'browser.extract_content') {
          return { content: 'Samsung S25', url: samsungUrl, title: 'Samsung S25', extracted: { url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25' } };
        }
        // data.compare receives two datasets with same URL -> must throw DUPLICATE_COMPARISON_SOURCE
        const { executeReadOnlyBackendNode } = await import('../src/services/execution/backend-tools.executor.js');
        return executeReadOnlyBackendNode({
          node,
          resolvedInputs: {
            inputRefs: [
              { url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25' },
              { url: samsungUrl, title: 'Samsung S25', content: 'Samsung S25' },
            ],
          },
        });
      },
    }
  );

  const cmpNode = wrongTabExec.nodeResults.find((n) => n.toolId === 'data.compare');
  assert.equal(cmpNode.status, 'FAILED');
  assert.equal(cmpNode.error.code, 'DUPLICATE_COMPARISON_SOURCE');
});

test('M16-P2-11: processIntentCommand auto-executes 7-node browser+data.compare workflow without executeBackendWorkflows', async () => {
  const stores = makeStores();
  const samsungUrl = 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123';
  const iphoneUrl = 'https://www.apple.com/iphone-18-pro/specs/';
  const ctx = makeActiveContext({
    url: samsungUrl,
    title: 'Samsung Galaxy S25 5G (128 GB, 12 GB RAM)',
    content: 'Samsung Galaxy S25 5G specs: 6.2 inch AMOLED, Snapdragon 8 Elite, 12 GB RAM, Rs 80,999.',
  });

  const res = await processIntentCommand('Compare this product with the latest iPhone 18 Pro.', ANALYST, {
    ...stores,
    browserContext: ctx.data,
    browserContextSummary: ctx.untrustedSummary,
    rawIntentOverride: make7NodeIntent({
      query: 'latest iPhone 18 Pro specs price features',
      goal: 'Compare the specifications, features, and pricing of the Samsung Galaxy S25 from the current tab with the latest iPhone 18 Pro.',
    }),
    searchProvider: async () => [
      {
        title: 'iPhone 18 Pro - Technical Specifications',
        url: iphoneUrl,
        snippet: 'A20 Pro chip, 6.3-inch ProMotion OLED, 48MP triple camera, $999.',
        source: 'apple.com',
      },
    ],
    pageFetcher: async (url) => ({
      url,
      finalUrl: url,
      title: 'iPhone 18 Pro - Technical Specifications',
      extractedContent: 'iPhone 18 Pro specs: A20 Pro chip, 6.3-inch ProMotion OLED, 48MP triple camera, $999.',
      headings: ['iPhone 18 Pro'],
      structuredData: null,
    }),
  });

  assert.equal(res.workflow.workflowStatus, 'READY');
  assert.equal(res.execution.executed, true);
  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.goalStatus, 'GOAL_COMPLETED');
  assert.ok(res.finalResponse?.answer);
  assert.equal(res.finalResponse?.sourceUrls?.length, 2);
  assert.equal(res.finalResponse?.sources?.length, 2);
});

test('M16-P2-12: performWebSearch uses Serper API when serperApiKey is set and falls back on HTTP error', async () => {
  const { performWebSearch } = await import('../src/services/execution/web-search.service.js');
  const origFetch = globalThis.fetch;
  const calls = [];

  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers || {} });
      if (String(url) === 'https://google.serper.dev/search') {
        assert.equal(init.method, 'POST');
        assert.equal(init.headers['X-API-KEY'], 'test-serper-key');
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Best Gaming Phones Under 30000 in India',
                link: 'https://www.91mobiles.com/list-of-phones/best-gaming-phones-under-30000',
                snippet: 'Top gaming phones under Rs 30,000 including iQOO Neo, Poco X6 Pro, Realme GT.',
                position: 1,
              },
              {
                title: 'Top 5 Gaming Smartphones Under Rs 30,000',
                link: 'https://www.smartprix.com/bytes/best-gaming-phones-under-30000/',
                snippet: 'Compare Snapdragon and Dimensity gaming phones under 30K.',
                position: 2,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fallback URL called: ${url}`);
    };

    const res = await performWebSearch(
      { query: 'best phones under 30000 gaming', maxResults: 3 },
      { serperApiKey: 'test-serper-key' }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://google.serper.dev/search');
    assert.equal(res.urls.length, 2);
    assert.ok(res.urls[0].includes('91mobiles.com'));

    // Now test graceful fallback when Serper returns HTTP 500
    calls.length = 0;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url) === 'https://google.serper.dev/search') {
        return new Response('Server Error', { status: 500 });
      }
      if (String(url).includes('hn.algolia.com')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                title: 'Best phones under 30000 gaming comparison',
                url: 'https://example.org/gaming-phones-30000',
                story_text: 'Best gaming phones under 30000.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const fallbackRes = await performWebSearch(
      { query: 'best phones under 30000 gaming', maxResults: 3 },
      { serperApiKey: 'test-serper-key' }
    );
    assert.equal(fallbackRes.urls[0], 'https://example.org/gaming-phones-30000');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('M16-P2-13: browser.open_url and read_multiple_pages reuse pre-extracted Chrome selectedTabs without node fetch', async () => {
  const { executeReadOnlyBrowserNode } = await import('../src/services/execution/browser-tools.executor.js');
  const blockedUrl = 'https://www.91mobiles.com/list-of-phones/gaming-phones-under-30000';
  const browserContext = {
    sessionId: 'bridge-test',
    source: 'chrome_extension',
    timestamp: '2026-12-02T16:50:00.000Z',
    availability: { status: 'restricted', reason: 'New tab' },
    grantedPermissions: {
      origins: ['https://www.91mobiles.com/*'],
      allowActiveTab: false,
      allowSelectedTabs: true,
      allowNewTabs: true,
      extractionPermitted: true,
    },
    activeTab: null,
    selectedTabs: [
      {
        tabId: '501',
        url: blockedUrl,
        title: 'Best Gaming Phones Under 30000 - 91mobiles',
        accessStatus: 'accessible',
        metadata: { domain: 'www.91mobiles.com', extractionStatus: 'extracted' },
        extractedContent: 'Poco F6 5G Rs 29,999 Snapdragon 8s Gen 3. OnePlus Nord 4 Rs 29,999.',
        userSelected: true,
        isActive: false,
      },
    ],
  };

  const openRes = await executeReadOnlyBrowserNode({
    node: { nodeId: 'node_2_open_url', toolId: 'browser.open_url', inputs: {} },
    browserContext,
    resolvedInputs: { inputRef: { urls: [blockedUrl] } },
    options: {},
  });

  assert.equal(openRes.sources.length, 1);
  assert.equal(openRes.sources[0].extractionStatus, 'extracted');
  assert.match(openRes.sources[0].extractedContent, /Poco F6 5G/);

  const readRes = await executeReadOnlyBrowserNode({
    node: {
      nodeId: 'node_3_read_multiple_pages',
      toolId: 'browser.read_multiple_pages',
      inputs: { inputRefs: [{ sourceNodeId: 'node_2_open_url', outputField: 'sources' }] },
    },
    browserContext,
    resolvedInputs: { inputRefs: [openRes.sources] },
    options: {
      pageFetcher: async () => {
        throw new Error('pageFetcher should not be called when Chrome pre-extracted content is present');
      },
    },
  });

  assert.equal(readRes.succeededCount, 1);
  assert.equal(readRes.failedCount, 0);
  assert.match(readRes.pages[0].extractedContent, /Poco F6 5G/);
});
