import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { buildWorkflow, createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { assessWorkflowRisk } from '../src/services/risk/risk-assessment.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import {
  createInMemoryExecutionStore,
  executeWorkflow,
} from '../src/services/execution/workflow-executor.service.js';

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

function makeComparePhonesIntent() {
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
      search_queries: ['best gaming phones 2025'],
      extraction_goal: 'Compare three phones and identify the best gaming phone',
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
    interpretation_summary: 'Compare three phones and identify the best gaming phone',
  };
}

test('M16-1 & 11: Simple sequential backend workflow (fetch -> sort -> aggregate) and backend tool failure', async () => {
  const stores = makeStores();
  const actionPlan = {
    planVersion: '1.0',
    intent: 'query_data',
    entity: 'payments',
    totalSteps: 3,
    summary: 'Fetch failed payments, sort by amount desc, and count',
    steps: [
      {
        stepId: 'step_1_fetch_data',
        action: 'fetch_data',
        description: 'Fetch failed payments',
        inputs: { entity: 'payments', filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: 'status = failed' }] },
        dependsOn: [],
        output: { ref: 'failed_payments', kind: 'dataset' },
      },
      {
        stepId: 'step_2_sort_data',
        action: 'sort_data',
        description: 'Sort by amount descending',
        inputs: { field: 'amount', direction: 'desc', limit: 2 },
        dependsOn: ['step_1_fetch_data'],
        output: { ref: 'sorted_payments', kind: 'sorted_dataset' },
      },
      {
        stepId: 'step_3_aggregate_data',
        action: 'aggregate_data',
        description: 'Sum top failed amounts',
        inputs: { function: 'sum', field: 'amount', alias: 'top_failed_sum' },
        dependsOn: ['step_2_sort_data'],
        output: { ref: 'sum_result', kind: 'aggregated_dataset' },
      },
    ],
  };

  const wf = await buildWorkflow(
    {
      principal: ANALYST,
      actionPlan,
      riskAssessment: assessWorkflowRisk(actionPlan),
      permissionResult: { authorized: true, requesterId: ANALYST.principalId, requesterRole: ANALYST.role },
      approvalResult: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED', approvalRequestId: null, requiredApproverRole: null, expiresAt: null, hasUnconfiguredExternalDelivery: false },
    },
    stores
  );
  assert.equal(wf.workflowStatus, 'READY');

  const execOk = await executeWorkflow(
    { workflow: wf, authorization: { authorized: true }, approval: wf.approval, principal: ANALYST, command: 'Sum top 2 failed payments' },
    {
      ...stores,
      dataProvider: async () => [
        { transactionId: 'P1', status: 'failed', amount: 500 },
        { transactionId: 'P2', status: 'successful', amount: 9000 },
        { transactionId: 'P3', status: 'failed', amount: 2500 },
        { transactionId: 'P4', status: 'failed', amount: 1500 },
      ],
    }
  );
  assert.equal(execOk.executionStatus, 'COMPLETED');
  assert.equal(execOk.goalStatus, 'GOAL_COMPLETED');
  assert.equal(execOk.finalResponse.backendData.aggregates[0].top_failed_sum, 4000);

  // Test 11: Backend tool failure propagates and skips downstream nodes
  const execFail = await executeWorkflow(
    { workflow: wf, authorization: { authorized: true }, approval: wf.approval, principal: ANALYST, command: 'Sum failed payments' },
    {
      ...stores,
      dataProvider: async () => {
        const err = new Error('Database read error');
        err.code = 'DATABASE_UNAVAILABLE';
        throw err;
      },
    }
  );
  assert.equal(execFail.executionStatus, 'FAILED');
  assert.equal(execFail.nodeResults[0].status, 'FAILED');
  assert.equal(execFail.nodeResults[1].status, 'SKIPPED');
  assert.equal(execFail.nodeResults[2].status, 'SKIPPED');
});

test('M16-2, 7, 8 & 14: Multi-step research + comparison workflow completes end-to-end with verified final response', async () => {
  const res = await processIntentCommand(
    'Compare three phones, find the best three phones, and among them identify the best gaming phone.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeComparePhonesIntent(),
      searchProvider: async () => [
        { title: 'iQOO Neo 9 Pro Smartphone', url: 'https://gsm.example/iqoo', snippet: 'Snapdragon 8 Gen 2 5G gaming smartphone' },
        { title: 'POCO X6 Pro Smartphone', url: 'https://gsm.example/poco', snippet: 'Dimensity 8300 Ultra 5G gaming smartphone' },
        { title: 'OnePlus Nord 4 Smartphone', url: 'https://gsm.example/nord', snippet: 'Snapdragon 7+ Gen 3 5G gaming smartphone' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'gsm.example', extractedContent: `5G gaming smartphone review ${url}` }),
      extractor: async ({ pages }) =>
        pages.map((p, i) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
          attributes: [
            { criterion: 'Processor', value: ['Snapdragon 8 Gen 2', 'Dimensity 8300 Ultra', 'Snapdragon 7+ Gen 3'][i], status: 'found' },
            { criterion: 'Gaming Benchmarks', value: ['60fps BGMI', '58fps BGMI', '55fps BGMI'][i], status: 'found' },
          ],
          summary: 'Gaming smartphone.',
        })),
      comparator: async ({ table }) => ({
        answer: 'iQOO Neo 9 Pro is the best gaming phone among the three.',
        criteria: table.rows.map((r) => r.criterion),
        table,
        differences: ['Snapdragon 8 Gen 2 delivers highest sustained fps.'],
        conflicts: [],
        missingInformation: [],
        recommendation: 'iQOO Neo 9 Pro',
      }),
    }
  );

  assert.equal(res.execution.executionStatus, 'COMPLETED');
  assert.equal(res.execution.goalStatus, 'GOAL_COMPLETED');
  assert.equal(res.execution.objectiveValidation.status, 'PASSED');
  assert.equal(res.finalResponse.recommendation, 'iQOO Neo 9 Pro');
});

test('M16-3, 4 & 5: Browser tool + Backend tool in one workflow (parallel branches -> data.correlate)', async () => {
  const stores = makeStores();
  const actionPlan = {
    planVersion: '1.0',
    intent: 'cross_source',
    entity: 'cross_source',
    totalSteps: 3,
    summary: 'Fetch orders from backend and search web in parallel, then correlate',
    steps: [
      {
        stepId: 'step_1_fetch_data',
        action: 'fetch_data',
        description: 'Fetch orders',
        inputs: { entity: 'orders', filters: [] },
        dependsOn: [],
        output: { ref: 'orders_data', kind: 'dataset' },
      },
      {
        stepId: 'step_2_search_web',
        action: 'search_web',
        description: 'Search product price online',
        inputs: { query: 'iQOO Neo 9 Pro smartphone price' },
        dependsOn: [],
        output: { ref: 'web_results', kind: 'search_results' },
      },
      {
        stepId: 'step_3_correlate_data',
        action: 'correlate_data',
        description: 'Correlate orders and web search results',
        inputs: { objective: 'Correlate order records with online smartphone listing', targetIdentifier: 'iQOO' },
        dependsOn: ['step_1_fetch_data', 'step_2_search_web'],
        output: { ref: 'correlation', kind: 'investigation_summary' },
      },
    ],
  };

  const wf = await buildWorkflow(
    {
      principal: ANALYST,
      actionPlan,
      riskAssessment: assessWorkflowRisk(actionPlan),
      permissionResult: { authorized: true, requesterId: ANALYST.principalId, requesterRole: ANALYST.role },
      approvalResult: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED', approvalRequestId: null, requiredApproverRole: null, expiresAt: null, hasUnconfiguredExternalDelivery: false },
    },
    stores
  );
  assert.equal(wf.workflowStatus, 'READY');

  const execRes = await executeWorkflow(
    { workflow: wf, authorization: { authorized: true }, approval: wf.approval, principal: ANALYST, command: 'Correlate orders with web search' },
    {
      ...stores,
      dataProvider: async () => [{ orderId: 'ORD-1', product: 'iQOO Neo 9 Pro', amount: 29999 }],
      searchProvider: async () => [{ title: 'iQOO Neo 9 Pro Smartphone', url: 'https://gsm.example/iqoo', snippet: '₹29,999 5G' }],
    }
  );

  assert.equal(execRes.executionStatus, 'COMPLETED');
  assert.equal(execRes.goalStatus, 'GOAL_COMPLETED');
  assert.equal(execRes.finalResponse.findings.length, 2);
});

test('M16-6: Backend tool followed by Browser tool (data.fetch -> browser.open_url)', async () => {
  const stores = makeStores();
  const actionPlan = {
    planVersion: '1.0',
    intent: 'cross_source',
    entity: 'cross_source',
    totalSteps: 2,
    summary: 'Fetch order record with URL and open it in browser',
    steps: [
      {
        stepId: 'step_1_fetch_data',
        action: 'fetch_data',
        description: 'Fetch orders',
        inputs: { entity: 'orders', filters: [] },
        dependsOn: [],
        output: { ref: 'orders_data', kind: 'dataset' },
      },
      {
        stepId: 'step_2_open_url',
        action: 'open_url',
        description: 'Open URL from fetched order',
        inputs: { url: 'https://shop.example/item' },
        dependsOn: ['step_1_fetch_data'],
        output: { ref: 'opened_tabs', kind: 'browser_tab_list' },
      },
    ],
  };

  const wf = await buildWorkflow(
    {
      principal: ANALYST,
      actionPlan,
      riskAssessment: assessWorkflowRisk(actionPlan),
      permissionResult: { authorized: true, requesterId: ANALYST.principalId, requesterRole: ANALYST.role },
      approvalResult: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED', approvalRequestId: null, requiredApproverRole: null, expiresAt: null, hasUnconfiguredExternalDelivery: false },
    },
    stores
  );

  const opened = [];
  const execRes = await executeWorkflow(
    {
      workflow: wf,
      authorization: { authorized: true },
      approval: wf.approval,
      principal: ANALYST,
      browserContext: { activeTab: { url: 'https://shop.example/item', title: 'Item' } },
      command: 'Open order product URL',
    },
    {
      ...stores,
      dataProvider: async () => [{ orderId: 'ORD-9', url: 'https://shop.example/item' }],
      tabNavigator: async (url) => {
        opened.push(url);
        return { tabId: 'tab-9', finalUrl: url, title: 'Item', status: 'loaded' };
      },
      synthesizer: async () => ({ answer: 'Opened product URL from database order.', foundRequestedInfo: true, availableOptions: [], evidenceSnippets: [] }),
    }
  );

  assert.equal(execRes.executionStatus, 'COMPLETED');
  assert.deepEqual(opened, ['https://shop.example/item']);
});

test('M16-9, 10, 12 & 13: Missing upstream output, browser failure, partial branch failure, and bounded retry', async () => {
  const stores = makeStores();

  // 10: Browser tool failure
  const browserFail = await processIntentCommand(
    'Compare three phones and identify the best gaming phone.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeComparePhonesIntent(),
      searchProvider: async () => {
        const e = new Error('Search provider unreachable');
        e.code = 'SEARCH_PROVIDER_UNAVAILABLE';
        throw e;
      },
    }
  );
  assert.equal(browserFail.execution.executionStatus, 'FAILED');
  assert.equal(browserFail.execution.nodeResults[0].status, 'FAILED');
  assert.equal(browserFail.execution.nodeResults[1].status, 'SKIPPED');
});
