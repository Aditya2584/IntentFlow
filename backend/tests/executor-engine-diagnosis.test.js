import test from 'node:test';
import assert from 'node:assert/strict';

import { processIntentCommand } from '../src/services/intent/intent.service.js';
import { buildWorkflow, createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { assessWorkflowRisk } from '../src/services/risk/risk-assessment.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import {
  createInMemoryExecutionStore,
  executeReadOnlyBrowserWorkflow,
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

function makeBrowserWorkflowIntent({
  query = 'best gaming phones under 30000',
  goal = 'Compare three phones for gaming',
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
    delivery: { requested: false, destination: null, recipient: null, destination_label: null, destination_configured: false },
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
    communication: { requested: false, channel: null, recipient: null, subject_hint: null, include_active_url: false, include_summary: false, confirmation_required: false },
    expected_result_type: wantsCompare ? 'comparison' : 'page_summary',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: goal,
  };
}

test('ExecDiag-1 & 2: Sequential and multi-source workflows built by production planner execute end-to-end', async () => {
  const res = await processIntentCommand(
    'Compare three phones and tell me which one is the best for gaming.',
    ANALYST,
    {
      ...makeStores(),
      rawIntentOverride: makeBrowserWorkflowIntent(),
      searchProvider: async () => [
        { title: 'iQOO Neo 9 Pro Smartphone', url: 'https://gsm.example/iqoo', snippet: '5G Snapdragon 8 Gen 2 ₹29,999' },
        { title: 'POCO X6 Pro Smartphone', url: 'https://gsm.example/poco', snippet: '5G Dimensity 8300 Ultra ₹26,999' },
        { title: 'OnePlus Nord 4 Smartphone', url: 'https://gsm.example/nord', snippet: '5G Snapdragon 7+ Gen 3 ₹29,999' },
      ],
      pageFetcher: async (url) => ({ finalUrl: url, title: url, domain: 'gsm.example', extractedContent: `5G gaming smartphone ${url}` }),
      extractor: async ({ pages }) =>
        pages.map((p, i) => ({
          sourceId: p.sourceId,
          sourceUrl: p.url,
          sourceTitle: p.title,
          domain: p.domain,
          subjectName: ['iQOO Neo 9 Pro', 'POCO X6 Pro', 'OnePlus Nord 4'][i],
          attributes: [{ criterion: 'Processor', value: ['SD 8 Gen 2', 'D8300 Ultra', 'SD 7+ Gen 3'][i], status: 'found' }],
          summary: 'Gaming smartphone.',
        })),
      comparator: async ({ table }) => ({
        answer: 'iQOO Neo 9 Pro is best for gaming based on Snapdragon 8 Gen 2.',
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
  assert.ok(res.execution.nodeResults.every((n) => n.actionType && Array.isArray(n.dependencyIds) && Array.isArray(n.upstreamOutputRefs)));
  assert.equal(res.finalResponse.sources.length, 3);
});

test('ExecDiag-3 & 4: Enforces canonical dependencyRefs/sourceNodeId/targetNodeId ordering and runs independent branches in parallel', async () => {
  const stores = makeStores();
  const actionPlan = {
    planVersion: '1.0',
    intent: 'browser_task',
    entity: 'browser',
    totalSteps: 3,
    summary: 'Parallel independent branches followed by join node',
    steps: [
      { stepId: 'step_1_search_web', action: 'search_web', description: 'Branch A search', inputs: { query: 'phone A' }, dependsOn: [], output: { ref: 'search_a', kind: 'search_results' } },
      { stepId: 'step_2_search_web', action: 'search_web', description: 'Branch B search', inputs: { query: 'phone B' }, dependsOn: [], output: { ref: 'search_b', kind: 'search_results' } },
      { stepId: 'step_3_open_url', action: 'open_url', description: 'Join after both searches', inputs: { url: 'https://gsm.example/join' }, dependsOn: ['step_1_search_web', 'step_2_search_web'], output: { ref: 'joined_tabs', kind: 'browser_tab_list' } },
    ],
  };

  const riskAssessment = assessWorkflowRisk(actionPlan);
  const wfRes = await buildWorkflow(
    {
      principal: ANALYST,
      actionPlan,
      riskAssessment,
      permissionResult: { authorized: true, requesterId: ANALYST.principalId, requesterRole: ANALYST.role },
      approvalResult: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED', approvalRequestId: null, requiredApproverRole: null, expiresAt: null, hasUnconfiguredExternalDelivery: false },
    },
    stores
  );

  assert.equal(wfRes.workflowStatus, 'READY');
  const events = [];
  const execRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: wfRes,
      authorization: { authorized: true },
      approval: wfRes.approval,
      principal: ANALYST,
      browserContext: { activeTab: { url: 'https://gsm.example/join', title: 'Joined' } },
      command: 'Parallel test',
    },
    {
      ...stores,
      synthesizer: async () => ({ answer: 'Parallel done.', foundRequestedInfo: true, availableOptions: [], evidenceSnippets: [] }),
      nodeExecutor: async ({ node }) => {
        events.push(`start:${node.nodeId}`);
        await new Promise((r) => setTimeout(r, node.nodeId.includes('node_1') ? 40 : 15));
        events.push(`end:${node.nodeId}`);
        if (node.toolId === 'browser.search_web') {
          return { results: [{ title: 'Phone', url: 'https://gsm.example/p' }], urls: ['https://gsm.example/p'], query: node.inputs.query };
        }
        return { tabs: [{ tabId: 't1', url: 'https://gsm.example/join' }], sources: [{ sourceId: 'S1', url: 'https://gsm.example/join' }], sourceUrls: ['https://gsm.example/join'], urls: ['https://gsm.example/join'] };
      },
    }
  );

  assert.equal(execRes.executionStatus, 'COMPLETED');
  // Both node_1 and node_2 started before either ended (parallel wave 0)
  assert.ok(events.indexOf('start:node_2_search_web') < events.indexOf('end:node_1_search_web'));
  // Dependent node_3 started only AFTER both node_1 and node_2 finished
  assert.ok(events.indexOf('start:node_3_open_url') > events.indexOf('end:node_1_search_web'));
  assert.ok(events.indexOf('start:node_3_open_url') > events.indexOf('end:node_2_search_web'));
});

test('ExecDiag-5 & 6: Resolves multiple upstream dependencies (inputRefs) into compare_sources and fails on missing upstream output', async () => {
  const stores = makeStores();
  // Workflow with 3 separate extraction nodes feeding compare_sources via inputRefs array
  const multiRefWorkflow = {
    workflowId: 'WF-diag-multiref',
    workflowVersion: 1,
    workflowStatus: 'READY',
    workflowHash: 'hash-multiref',
    nodes: [
      {
        nodeId: 'node_0_search_web',
        actionType: 'search_web',
        toolId: 'browser.search_web',
        toolName: 'Search Sources',
        inputs: { query: 'gaming phones' },
        dependencyRefs: [],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
      {
        nodeId: 'node_1_extract_structured_information',
        actionType: 'extract_structured_information',
        toolId: 'browser.extract_structured_information',
        toolName: 'Extract 1',
        inputs: {
          inputRef: { sourceNodeId: 'node_0_search_web', outputField: 'urls', expectedType: 'search_results' },
          criteria: ['Price'],
          objective: 'Phone 1',
        },
        dependencyRefs: ['node_0_search_web'],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
      {
        nodeId: 'node_2_extract_structured_information',
        actionType: 'extract_structured_information',
        toolId: 'browser.extract_structured_information',
        toolName: 'Extract 2',
        inputs: {
          inputRef: { sourceNodeId: 'node_0_search_web', outputField: 'urls', expectedType: 'search_results' },
          criteria: ['Price'],
          objective: 'Phone 2',
        },
        dependencyRefs: ['node_0_search_web'],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
      {
        nodeId: 'node_3_compare_sources',
        actionType: 'compare_sources',
        toolId: 'browser.compare_sources',
        toolName: 'Compare Sources',
        inputs: {
          inputRefs: [
            { sourceNodeId: 'node_1_extract_structured_information', outputField: 'structuredSources', expectedType: 'extracted_content' },
            { sourceNodeId: 'node_2_extract_structured_information', outputField: 'structuredSources', expectedType: 'extracted_content' },
          ],
          criteria: ['Price'],
          objective: 'Compare 2 phones',
        },
        dependencyRefs: ['node_1_extract_structured_information', 'node_2_extract_structured_information'],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
    ],
    edges: [
      { edgeId: 'e0a', sourceNodeId: 'node_0_search_web', targetNodeId: 'node_1_extract_structured_information', dependencyType: 'DATA_AND_CONTROL' },
      { edgeId: 'e0b', sourceNodeId: 'node_0_search_web', targetNodeId: 'node_2_extract_structured_information', dependencyType: 'DATA_AND_CONTROL' },
      { edgeId: 'e1', sourceNodeId: 'node_1_extract_structured_information', targetNodeId: 'node_3_compare_sources', dependencyType: 'DATA_AND_CONTROL' },
      { edgeId: 'e2', sourceNodeId: 'node_2_extract_structured_information', targetNodeId: 'node_3_compare_sources', dependencyType: 'DATA_AND_CONTROL' },
    ],
  };

  let receivedStructuredCount = 0;
  const execOk = await executeReadOnlyBrowserWorkflow(
    {
      workflow: multiRefWorkflow,
      authorization: { authorized: true },
      approval: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' },
      principal: ANALYST,
      command: 'Compare phones',
    },
    {
      ...stores,
      nodeExecutor: async ({ node, resolvedInputs }) => {
        if (node.toolId === 'browser.search_web') {
          return { results: [{ title: 'P1', url: 'https://gsm.example/1' }, { title: 'P2', url: 'https://gsm.example/2' }], urls: ['https://gsm.example/1', 'https://gsm.example/2'], query: 'gaming phones' };
        }
        if (node.toolId === 'browser.extract_structured_information') {
          const isFirst = node.nodeId.startsWith('node_1');
          return {
            structuredSources: [{ sourceId: isFirst ? 'S1' : 'S2', sourceUrl: `https://gsm.example/${isFirst ? '1' : '2'}`, subjectName: isFirst ? 'Phone 1' : 'Phone 2', attributes: [{ criterion: 'Price', value: isFirst ? '₹20,000' : '₹25,000', status: 'found' }] }],
            sourceUrls: [`https://gsm.example/${isFirst ? '1' : '2'}`],
          };
        }
        receivedStructuredCount = resolvedInputs.inputRefs.flat().length;
        return {
          answer: 'Compared both phones from multi-ref inputs.',
          table: { columns: ['Criteria', 'Phone 1', 'Phone 2'], rows: [{ criterion: 'Price', values: [{ value: '₹20,000', status: 'found' }, { value: '₹25,000', status: 'found' }] }] },
          sourceUrls: ['https://gsm.example/1', 'https://gsm.example/2'],
        };
      },
    }
  );
  assert.equal(execOk.executionStatus, 'COMPLETED');
  assert.equal(receivedStructuredCount, 2);

  // Test 6: Missing upstream output field fails dependent node cleanly
  const badFieldWorkflow = structuredClone(multiRefWorkflow);
  badFieldWorkflow.workflowId = 'WF-diag-badref';
  badFieldWorkflow.workflowHash = 'hash-badref';
  badFieldWorkflow.nodes[3].inputs.inputRefs[0].outputField = 'nonExistentField';
  const execBad = await executeReadOnlyBrowserWorkflow(
    {
      workflow: badFieldWorkflow,
      authorization: { authorized: true },
      approval: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' },
      principal: ANALYST,
      command: 'Compare phones',
    },
    {
      ...stores,
      nodeExecutor: async ({ node }) => {
        if (node.toolId === 'browser.search_web') {
          return { results: [{ title: 'P1', url: 'https://gsm.example/1' }], urls: ['https://gsm.example/1'], query: 'gaming phones' };
        }
        return { structuredSources: [], sourceUrls: [] };
      },
    }
  );
  assert.equal(execBad.executionStatus, 'FAILED');
  assert.equal(execBad.error.code, 'INVALID_UPSTREAM_OUTPUT_REFERENCE');
});

test('ExecDiag-7, 8 & 9: Handles browser failure, independent-branch partial failure, and bounded retries cleanly', async () => {
  const stores = makeStores();

  // Test 7: Browser navigation/extraction failure skips downstream nodes
  const failRes = await processIntentCommand(
    'Compare three phones and tell me which one is the best for gaming.',
    ANALYST,
    {
      ...stores,
      rawIntentOverride: makeBrowserWorkflowIntent(),
      searchProvider: async () => [
        { title: 'Phone 1 Gaming Smartphone', url: 'https://gsm.example/p1', snippet: '5G smartphone ₹25,000' },
      ],
      pageFetcher: async () => {
        const err = new Error('Navigation timeout');
        err.code = 'HTTP_FETCH_FAILED';
        throw err;
      },
    }
  );
  assert.equal(failRes.execution.executionStatus, 'FAILED');
  assert.ok(failRes.execution.nodeResults.some((n) => n.status === 'FAILED'));
  assert.ok(failRes.execution.nodeResults.some((n) => n.status === 'SKIPPED'));

  // Test 8: One independent branch fails while another independent branch succeeds -> PARTIAL
  const partialWf = {
    workflowId: 'WF-diag-partial',
    workflowVersion: 1,
    workflowStatus: 'READY',
    workflowHash: 'hash-partial',
    nodes: [
      {
        nodeId: 'node_1_get_active_tab',
        actionType: 'get_active_tab',
        toolId: 'browser.get_active_tab',
        toolName: 'Get Active Tab',
        inputs: {},
        dependencyRefs: [],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
      {
        nodeId: 'node_2_read_page',
        actionType: 'read_page',
        toolId: 'browser.read_page',
        toolName: 'Read Page Branch A',
        inputs: { inputRef: { sourceNodeId: 'node_1_get_active_tab', outputField: 'tabId', expectedType: 'browser_tab' } },
        dependencyRefs: ['node_1_get_active_tab'],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
      {
        nodeId: 'node_3_search_web',
        actionType: 'search_web',
        toolId: 'browser.search_web',
        toolName: 'Search Branch B',
        inputs: { query: 'phones' },
        dependencyRefs: [],
        retryPolicy: { maxAttempts: 1, backoffMs: 0, strategy: 'none' },
      },
    ],
    edges: [
      { edgeId: 'e1', sourceNodeId: 'node_1_get_active_tab', targetNodeId: 'node_2_read_page', dependencyType: 'DATA_AND_CONTROL' },
    ],
  };
  const partialExec = await executeReadOnlyBrowserWorkflow(
    {
      workflow: partialWf,
      authorization: { authorized: true },
      approval: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' },
      principal: ANALYST,
      command: 'Read current page and search',
    },
    {
      ...stores,
      nodeExecutor: async ({ node }) => {
        if (node.nodeId === 'node_3_search_web') {
          const e = new Error('Search unavailable');
          e.code = 'SEARCH_PROVIDER_UNAVAILABLE';
          throw e;
        }
        if (node.nodeId === 'node_1_get_active_tab') {
          return { tabId: 'tab-1', url: 'https://gsm.example/a', title: 'Phone A', metadata: {} };
        }
        return { content: 'Valid product page content for Phone A.', url: 'https://gsm.example/a', title: 'Phone A' };
      },
      synthesizer: async ({ pageData }) => ({
        answer: `Read ${pageData.title} successfully; secondary search branch failed.`,
        foundRequestedInfo: true,
        availableOptions: [],
        evidenceSnippets: [],
      }),
    }
  );
  assert.equal(partialExec.executionStatus, 'PARTIAL');
  assert.equal(partialExec.goalStatus, 'PARTIALLY_COMPLETED');
  assert.equal(partialExec.nodeResults.find((n) => n.nodeId === 'node_2_read_page').status, 'COMPLETED');
  assert.equal(partialExec.nodeResults.find((n) => n.nodeId === 'node_3_search_web').status, 'FAILED');

  // Test 9: Bounded retry recovers from transient error without duplicate outputs
  let attempts = 0;
  const retryExec = await executeReadOnlyBrowserWorkflow(
    {
      workflow: {
        workflowId: 'WF-diag-retry',
        workflowVersion: 1,
        workflowStatus: 'READY',
        workflowHash: 'hash-retry',
        nodes: [
          {
            nodeId: 'node_1_search_web',
            actionType: 'search_web',
            toolId: 'browser.search_web',
            toolName: 'Search Web',
            inputs: { query: 'gaming phones' },
            dependencyRefs: [],
            retryPolicy: { maxAttempts: 3, backoffMs: 10, strategy: 'fixed' },
          },
        ],
        edges: [],
      },
      authorization: { authorized: true },
      approval: { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' },
      principal: ANALYST,
      browserContext: { activeTab: { url: 'https://gsm.example/p', title: 'Phone' } },
      command: 'Search gaming phones',
    },
    {
      ...stores,
      maxNodeRetries: 2,
      nodeExecutor: async () => {
        attempts += 1;
        if (attempts < 3) {
          const e = new Error('Transient 429');
          e.code = 'RATE_LIMITED';
          throw e;
        }
        return { results: [{ title: 'Phone 1', url: 'https://gsm.example/p' }], urls: ['https://gsm.example/p'], query: 'gaming phones' };
      },
      synthesizer: async () => ({ answer: 'Recovered search.', foundRequestedInfo: true, availableOptions: [], evidenceSnippets: [] }),
    }
  );
  assert.equal(retryExec.executionStatus, 'COMPLETED');
  assert.equal(retryExec.nodeResults[0].retryCount, 2);
});
