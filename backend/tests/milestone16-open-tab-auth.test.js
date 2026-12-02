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

function makeFlipkartContext({ allowNewTabs = true, origins = ['https://www.flipkart.com/*'] } = {}) {
  const check = validateBrowserContext({
    sessionId: 'm16-flipkart',
    source: 'chrome_extension',
    timestamp: '2026-12-02T15:00:00.000Z',
    availability: { status: 'accessible', reason: null },
    grantedPermissions: {
      origins,
      allowActiveTab: true,
      allowSelectedTabs: false,
      allowNewTabs,
      extractionPermitted: true,
    },
    activeTab: {
      tabId: '101',
      url: 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123',
      title: 'Samsung Galaxy S25 5G (128 GB, 12 GB RAM)',
      accessStatus: 'accessible',
      metadata: {
        domain: 'www.flipkart.com',
        extractionStatus: 'extracted',
        structuredData: { name: 'Samsung Galaxy S25 5G', price: 80999, currency: 'INR' },
      },
      extractedContent: 'Samsung Galaxy S25 5G (128 GB, 12 GB RAM). Price: ₹80,999. Snapdragon 8 Elite, 120Hz AMOLED.',
      userSelected: true,
      isActive: true,
    },
    selectedTabs: [],
  });
  assert.equal(check.valid, true);
  return check;
}

function makeCompareWithIphoneIntent({ explicitUrl = null, operations = [], interactionActions = ['read', 'navigate'] } = {}) {
  return {
    intent: 'browser_task',
    task_category: 'BROWSER_RESEARCH',
    entity: 'browser',
    filters: [],
    operations,
    delivery: { requested: false, destination: null, recipient: null, destination_label: null, destination_configured: false },
    source_requirements: {
      requires_existing_tab: true,
      requires_selected_tabs: false,
      requires_new_tab: true,
      requires_web_search: !explicitUrl,
      requires_backend_data: false,
      requires_multiple_sources: false,
    },
    browser_plan_hints: {
      target_urls: explicitUrl ? [explicitUrl] : [],
      search_queries: explicitUrl ? [] : ['latest iPhone Pro specifications price India'],
      extraction_goal: 'Compare Samsung Galaxy S25 5G with the latest iPhone Pro',
      interaction_actions: interactionActions,
      comparison_targets: 2,
    },
    communication: { requested: false, channel: null, recipient: null, subject_hint: null, include_active_url: false, include_summary: false, confirmation_required: false },
    expected_result_type: 'comparison',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: 'Compare active Flipkart Samsung Galaxy S25 5G with the latest iPhone Pro',
  };
}

test('M16-Auth-1,5,6,9 & E2E: Flipkart Samsung S25 vs latest iPhone Pro opens research tab, extracts, and compares', async () => {
  const ctx = makeFlipkartContext({ allowNewTabs: true });
  const openedTabs = [];

  const res = await processIntentCommand(
    'Compare this product with the latest iPhone Pro.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeCompareWithIphoneIntent({
        operations: [{ type: 'compare', field: null, direction: null, aggregation: null, format: null }],
        interactionActions: ['read'],
      }),
      searchProvider: async () => [
        {
          title: 'Apple iPhone 16 Pro Smartphone Specs & Price',
          url: 'https://www.apple.com/in/iphone-16-pro/',
          snippet: 'iPhone 16 Pro A18 Pro 5G smartphone ₹1,19,900',
        },
      ],
      tabNavigator: async (url, opts) => {
        openedTabs.push({ url, opts });
        return { tabId: 'tab-iphone', finalUrl: url, title: 'Apple iPhone 16 Pro', status: 'loaded' };
      },
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: 'Apple iPhone 16 Pro',
        domain: 'www.apple.com',
        extractedContent: 'iPhone 16 Pro smartphone. Price: ₹1,19,900. A18 Pro chip, 120Hz ProMotion OLED.',
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.url.includes('flipkart') ? 'Samsung Galaxy S25 5G' : 'Apple iPhone 16 Pro',
          attributes: [{ criterion: 'Price', value: p.url.includes('flipkart') ? '₹80,999' : '₹1,19,900', status: 'found' }],
          summary: p.extractedContent,
        })),
      comparator: async ({ table, structuredSources }) => ({
        answer: `Compared ${structuredSources.length} smartphones: Samsung Galaxy S25 5G (₹80,999) vs Apple iPhone 16 Pro (₹1,19,900).`,
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: ['Samsung Galaxy S25 5G is ₹38,901 lower in price; iPhone 16 Pro uses A18 Pro.'],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.equal(res.authorization.authorized, true);
  assert.equal(res.workflow.workflowStatus, 'READY');
  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.goalStatus, 'GOAL_COMPLETED');
  assert.ok(openedTabs.some((t) => t.url.includes('apple.com')));
  assert.ok(res.finalResponse.answer.includes('Samsung Galaxy S25'));
  assert.ok(res.finalResponse.answer.includes('iPhone 16 Pro'));
});

test('M16-Auth-2: VIEWER role is denied open_tab with explicit role denial reason', async () => {
  const ctx = makeFlipkartContext({ allowNewTabs: true });
  const res = await processIntentCommand(
    'Compare this product with the latest iPhone Pro.',
    VIEWER,
    {
      ...makeStores(),
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeCompareWithIphoneIntent(),
    }
  );

  assert.equal(res.authorization.authorized, false);
  assert.ok(res.authorization.deniedActions.some((d) => d.action === 'open_tab'));
  assert.ok(res.authorization.reasons.some((r) => /not permitted to perform action "open_tab"/i.test(r)));
});

test('M16-Auth-3 & 7: allowNewTabs=false denies open_tab with actionable new-tab permission reason', async () => {
  const ctx = makeFlipkartContext({ allowNewTabs: false });
  const res = await processIntentCommand(
    'Compare this product with the latest iPhone Pro.',
    ANALYST,
    {
      ...makeStores(),
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeCompareWithIphoneIntent(),
    }
  );

  assert.equal(res.authorization.authorized, false);
  assert.ok(res.authorization.reasons.some((r) => /do not permit opening new tabs/i.test(r)));
});

test('M16-Auth-4: Explicit target origin outside allowed origins list is denied with origin reason', async () => {
  const ctx = makeFlipkartContext({
    allowNewTabs: true,
    origins: ['https://www.flipkart.com/*'],
  });
  const res = await processIntentCommand(
    'Compare this product with https://www.apple.com/in/iphone-16-pro/',
    ANALYST,
    {
      ...makeStores(),
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeCompareWithIphoneIntent({
        explicitUrl: 'https://www.apple.com/in/iphone-16-pro/',
      }),
    }
  );

  assert.equal(res.authorization.authorized, false);
  assert.ok(res.authorization.reasons.some((r) => /do not grant access to URL origin/i.test(r)));
});

test('M16-Auth-8: Tab creation failure aborts downstream navigate/extract/compare nodes', async () => {
  const stores = makeStores();
  const ctx = makeFlipkartContext({ allowNewTabs: true });
  const planRes = await processIntentCommand(
    'Compare this product with the latest iPhone Pro.',
    ANALYST,
    {
      ...stores,
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeCompareWithIphoneIntent(),
    }
  );

  // Simulate approval granted for the MEDIUM-risk navigate step so execution runs
  const approvedWorkflow = {
    ...planRes.workflow,
    workflowStatus: 'READY',
    approval: { ...planRes.workflow.approval, approvalStatus: 'APPROVED' },
  };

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
        {
          title: 'Apple iPhone 16 Pro Smartphone',
          url: 'https://www.apple.com/in/iphone-16-pro/',
          snippet: 'iPhone 16 Pro 5G smartphone ₹1,19,900',
        },
      ],
      tabNavigator: async () => ({
        status: 'failed',
        error: 'Chrome refused to open tab: tabs permission missing.',
      }),
    }
  );

  assert.ok(['FAILED', 'PARTIAL'].includes(execRes.executionStatus));
  const openTabRes = execRes.nodeResults.find((n) => n.toolId === 'browser.open_tab');
  const navRes = execRes.nodeResults.find((n) => n.toolId === 'browser.navigate');
  const extractNewRes = execRes.nodeResults.filter((n) => n.toolId === 'browser.extract_content').pop();
  assert.equal(openTabRes.status, 'FAILED');
  assert.equal(navRes.status, 'SKIPPED');
  assert.equal(extractNewRes.status, 'SKIPPED');
});
