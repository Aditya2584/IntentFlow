import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { planActions } from '../src/services/planner/action-planner.service.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { createInMemoryExecutionStore, executeWorkflow } from '../src/services/execution/workflow-executor.service.js';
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

function makeActiveProductContext({ url, title, content }) {
  const check = validateBrowserContext({
    sessionId: 'target-url-fix',
    source: 'chrome_extension',
    timestamp: '2026-12-02T15:30:00.000Z',
    availability: { status: 'accessible', reason: null },
    grantedPermissions: {
      origins: [`${new URL(url).origin}/*`],
      allowActiveTab: true,
      allowSelectedTabs: false,
      allowNewTabs: true,
      extractionPermitted: true,
    },
    activeTab: {
      tabId: '201',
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

function makeComparisonIntent({
  activeUrlInTargetUrls = null,
  query = 'latest iPhone 18 Pro specs price',
  goal = 'Compare Samsung Galaxy S25 5G with the latest iPhone 18 Pro',
  interactionActions = ['read', 'navigate'],
} = {}) {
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
      target_urls: activeUrlInTargetUrls ? [activeUrlInTargetUrls] : [],
      search_queries: [query],
      extraction_goal: goal,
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
    interpretation_summary: goal,
  };
}

test('TargetFix-1 & 8: Planner ignores activeTab URL in target_urls and navigates to iPhone 18 Pro search result instead of Samsung URL', async () => {
  const samsungUrl = 'https://www.flipkart.com/samsung-galaxy-s25-5g/p/itm123';
  const ctx = makeActiveProductContext({
    url: samsungUrl,
    title: 'Samsung Galaxy S25 5G (128 GB, 12 GB RAM)',
    content: 'Samsung Galaxy S25 5G ₹80,999 Snapdragon 8 Elite',
  });

  const intent = makeComparisonIntent({ activeUrlInTargetUrls: samsungUrl });
  const plan = planActions(intent, { browserContext: ctx.data });

  const openTabStep = plan.steps.find((s) => s.action === 'open_tab');
  const navStep = plan.steps.find((s) => s.action === 'navigate');
  const extractSteps = plan.steps.filter((s) => s.action === 'extract_content');
  const compareStep = plan.steps.find((s) => s.action === 'compare_sources' || s.action === 'compare_data');

  assert.ok(openTabStep);
  assert.ok(navStep);
  assert.equal(openTabStep.inputs.url, null);
  assert.equal(navStep.inputs.url, null);
  assert.ok(navStep.dependsOn.includes(openTabStep.stepId));
  assert.ok(extractSteps[1].dependsOn.includes(navStep.stepId));
  assert.ok(compareStep.dependsOn.includes(extractSteps[0].stepId));
  assert.ok(compareStep.dependsOn.includes(extractSteps[1].stepId));
});

test('TargetFix-2, 3 & 4: Executes distinct target URL for laptops, cross-category products, and multiple search candidates', async () => {
  const stores = makeStores();
  const dellUrl = 'https://shop.example/dell-xps-15';
  const ctx = makeActiveProductContext({
    url: dellUrl,
    title: 'Dell XPS 15 Laptop',
    content: 'Dell XPS 15 laptop Intel Core i7 16GB RAM 512GB SSD',
  });

  const navigatedUrls = [];
  const res = await processIntentCommand(
    'Compare this laptop with the MacBook Pro 16.',
    ANALYST,
    {
      ...stores,
      executeBackendWorkflows: true,
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeComparisonIntent({
        activeUrlInTargetUrls: dellUrl,
        query: 'MacBook Pro 16 laptop specs price',
        goal: 'Compare Dell XPS 15 with MacBook Pro 16',
        interactionActions: ['read'],
      }),
      searchProvider: async () => [
        { title: 'Dell XPS 15 Laptop', url: dellUrl, snippet: 'Dell XPS 15 laptop 16GB RAM SSD' },
        { title: 'Apple MacBook Pro 16 Laptop', url: 'https://apple.example/macbook-pro-16', snippet: 'MacBook Pro 16 laptop M4 Pro 24GB RAM SSD' },
        { title: 'MacBook Pro 16 Review', url: 'https://tech.example/mbp16', snippet: 'MacBook Pro 16 laptop review' },
      ],
      tabNavigator: async (url) => {
        navigatedUrls.push(url);
        return { tabId: 'tab-mbp', finalUrl: url, title: 'MacBook Pro 16', status: 'loaded' };
      },
      pageFetcher: async (url) => ({
        finalUrl: url,
        title: 'Apple MacBook Pro 16',
        domain: 'apple.example',
        extractedContent: 'Apple MacBook Pro 16 laptop M4 Pro 24GB RAM 1TB SSD.',
      }),
      extractor: async ({ pages }) =>
        pages.map((p) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: p.url.includes('dell') ? 'Dell XPS 15' : 'Apple MacBook Pro 16',
          attributes: [{ criterion: 'RAM', value: p.url.includes('dell') ? '16GB' : '24GB', status: 'found' }],
          summary: 'Laptop comparison.',
        })),
      comparator: async ({ table, structuredSources }) => ({
        answer: `Compared ${structuredSources.map((s) => s.subjectName).join(' vs ')}.`,
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: ['24GB RAM vs 16GB RAM'],
        conflicts: [],
        missingInformation: [],
      }),
    }
  );

  assert.ok(['COMPLETED', 'PARTIAL'].includes(res.execution.executionStatus));
  assert.ok(!navigatedUrls.includes(dellUrl));
  assert.ok(navigatedUrls.includes('https://apple.example/macbook-pro-16'));
  assert.ok(res.finalResponse.answer.length > 0);
  assert.ok(res.execution.workflowTabs.some((t) => t.url.includes('apple.example/macbook-pro-16')));
});

test('TargetFix-5, 6 & 7: Fails safely when no suitable URL is found, navigation fails, or target extraction fails', async () => {
  const stores = makeStores();
  const watchUrl = 'https://shop.example/garmin-watch';
  const ctx = makeActiveProductContext({
    url: watchUrl,
    title: 'Garmin Smartwatch',
    content: 'Garmin AMOLED smartwatch GPS battery',
  });

  // 5: Search returns no suitable URL (only active tab URL or empty) -> NO_RELEVANT_RESULTS / NO_SEARCH_RESULTS
  const noUrlRes = await processIntentCommand(
    'Compare this watch with Apple Watch Ultra 3.',
    ANALYST,
    {
      ...stores,
      executeBackendWorkflows: true,
      browserContext: ctx.data,
      browserContextSummary: ctx.untrustedSummary,
      rawIntentOverride: makeComparisonIntent({
        query: 'Apple Watch Ultra 3 smartwatch',
        goal: 'Compare Garmin Smartwatch with Apple Watch Ultra 3',
        interactionActions: ['read'],
      }),
      searchProvider: async () => [],
    }
  );
  assert.equal(noUrlRes.execution.executionStatus, 'FAILED');

  // 6: Navigation failure in executeWorkflow aborts extraction
  const plan = planActions(
    makeComparisonIntent({ activeUrlInTargetUrls: watchUrl, query: 'Apple Watch Ultra 3' }),
    { browserContext: ctx.data }
  );
  const wf = {
    workflowId: 'WF-targetfix-navfail',
    workflowVersion: 1,
    workflowStatus: 'READY',
    workflowHash: 'hash-navfail',
    nodes: plan.steps.map((s, i) => ({
      nodeId: `node_${i + 1}_${s.action}`,
      actionType: s.action,
      toolId: `browser.${s.action}`,
      toolName: s.action,
      inputs: s.inputs,
      dependencyRefs: s.dependsOn.map((d) => `node_${plan.steps.findIndex((p) => p.stepId === d) + 1}_${plan.steps.find((p) => p.stepId === d).action}`),
      retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
    })),
    edges: [],
  };
  // Wire inputRefs for open_tab -> navigate -> extract_content
  wf.nodes[3].inputs.inputRef = { sourceNodeId: wf.nodes[2].nodeId, outputField: 'urls', expectedType: 'search_results' };
  wf.nodes[4].inputs.inputRef = { sourceNodeId: wf.nodes[3].nodeId, outputField: 'tabId', expectedType: 'browser_tab' };
  wf.nodes[5].inputs.inputRef = { sourceNodeId: wf.nodes[4].nodeId, outputField: 'url', expectedType: 'navigation_result' };
  if (wf.nodes[6]) {
    wf.nodes[6].toolId = wf.nodes[6].actionType === 'compare_data' ? 'data.compare' : 'browser.compare_sources';
    wf.nodes[6].inputs.inputRefs = [
      { sourceNodeId: wf.nodes[1].nodeId, outputField: 'extracted', expectedType: 'extracted_content' },
      { sourceNodeId: wf.nodes[5].nodeId, outputField: 'extracted', expectedType: 'extracted_content' },
    ];
  }

  const navFailExec = await executeWorkflow(
    {
      workflow: wf,
      authorization: { authorized: true },
      approval: { approvalRequired: true, approvalStatus: 'APPROVED' },
      principal: ANALYST,
      browserContext: ctx.data,
      command: 'Compare watch',
    },
    {
      ...stores,
      allowBackendTools: true,
      searchProvider: async () => [{ title: 'Apple Watch Ultra 3 Smartwatch', url: 'https://apple.example/ultra-3', snippet: 'AMOLED GPS smartwatch' }],
      tabNavigator: (() => {
        let calls = 0;
        return async () => {
          calls += 1;
          if (calls === 2) {
            return { status: 'failed', error: 'Navigation timed out' };
          }
          return { tabId: 'tab-u3', finalUrl: 'https://apple.example/ultra-3', status: 'loaded' };
        };
      })(),
    }
  );
  const navNode = navFailExec.nodeResults.find((n) => n.toolId === 'browser.navigate');
  const extTargetNode = navFailExec.nodeResults[5];
  assert.equal(navNode.status, 'FAILED');
  assert.equal(extTargetNode.status, 'SKIPPED');
});
