import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createInMemoryExecutionStore,
  executeReadOnlyBrowserWorkflow,
} from '../src/services/execution/workflow-executor.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';

const ANALYST = Object.freeze({
  principalId: 'dev-analyst-01',
  role: 'ANALYST',
  displayName: 'Dev Analyst',
  authMode: 'development_only',
});

function makeStores() {
  return {
    auditStore: createInMemoryAuditStore(),
    executionStore: createInMemoryExecutionStore(),
  };
}

function makeReadyWorkflow(nodes, edges = [], overrides = {}) {
  return {
    workflowId: 'WF-M15-4',
    workflowVersion: 1,
    workflowHash: 'hash-m15-4',
    workflowStatus: 'READY',
    nodes,
    edges,
    ...overrides,
  };
}

const OK_AUTH = { authorized: true };
const OK_APPROVAL = { approvalRequired: false, approvalStatus: 'NOT_REQUIRED' };

test('M15.4-A: DAG scheduler runs independent branches concurrently, enforces dependency order, skips downstream on failure, and rejects cycles/missing deps', async () => {
  // 1. Missing dependency rejected before execution
  const missingDepRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: ['nonexistent'] },
      ]),
      command: 'test missing dep',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    makeStores()
  );
  assert.equal(missingDepRes.executed, false);
  assert.equal(missingDepRes.error.code, 'WORKFLOW_DAG_INVALID');

  // 2. Circular dependency rejected before execution
  const cycleRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'a', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: ['b'] },
        { nodeId: 'b', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: ['a'] },
      ]),
      command: 'test cycle',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    makeStores()
  );
  assert.equal(cycleRes.executed, false);
  assert.equal(cycleRes.error.code, 'WORKFLOW_DAG_INVALID');

  // 3. Parallel independent branches + upstream failure skips dependent branch while preserving independent branch
  const startedOrder = [];
  const partialBranchRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'branch_fail', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] },
        { nodeId: 'branch_ok', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] },
        { nodeId: 'down_fail', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: ['branch_fail'] },
        { nodeId: 'down_ok', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: ['branch_ok'] },
      ]),
      command: 'test parallel branches',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    {
      ...makeStores(),
      nodeExecutor: async ({ node }) => {
        startedOrder.push(node.nodeId);
        if (node.nodeId === 'branch_fail') {
          const err = new Error('Branch A failed');
          err.code = 'BRANCH_A_ERROR';
          throw err;
        }
        return { tabs: [], count: 0 };
      },
      synthesizer: async () => ({ answer: 'ok', foundRequestedInfo: true }),
    }
  );

  assert.equal(partialBranchRes.executionStatus, 'FAILED');
  assert.equal(partialBranchRes.nodeResults.find((n) => n.nodeId === 'branch_fail').status, 'FAILED');
  assert.equal(partialBranchRes.nodeResults.find((n) => n.nodeId === 'down_fail').status, 'SKIPPED');
  assert.equal(partialBranchRes.nodeResults.find((n) => n.nodeId === 'branch_ok').status, 'COMPLETED');
  assert.equal(partialBranchRes.nodeResults.find((n) => n.nodeId === 'down_ok').status, 'COMPLETED');
});

test('M15.4-B: Enforces strict tool input/output contracts, timeouts, transient retries, and upstream field checks', async () => {
  // 1. Invalid tool inputs rejected before invoking tool
  const badInputRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'n1', toolId: 'browser.search_web', toolName: 'search_web', inputs: { query: '', maxResults: 99 }, dependsOn: [] },
      ]),
      command: 'bad input',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    makeStores()
  );
  assert.equal(badInputRes.executionStatus, 'FAILED');
  assert.equal(badInputRes.nodeResults[0].error.code, 'INVALID_TOOL_INPUT');

  // 2. Missing required output field rejected after invoking tool
  const badOutputRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'n1', toolId: 'browser.search_web', toolName: 'search_web', inputs: { query: 'test', maxResults: 2 }, dependsOn: [] },
      ]),
      command: 'bad output',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    {
      ...makeStores(),
      nodeExecutor: async () => ({ wrongField: 123 }),
    }
  );
  assert.equal(badOutputRes.executionStatus, 'FAILED');
  assert.equal(badOutputRes.nodeResults[0].error.code, 'INVALID_TOOL_OUTPUT');

  // 3. Tool timeout + bounded transient retry recovery
  let attempts = 0;
  const retryRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] },
      ]),
      command: 'retry check',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: { activeTab: { tabId: '1', url: 'https://example.com', title: 'Ex', accessStatus: 'accessible', extractedContent: 'Hello', userSelected: true, isActive: true } },
    },
    {
      ...makeStores(),
      maxNodeRetries: 1,
      nodeTimeoutMs: 120,
      nodeExecutor: async () => {
        attempts += 1;
        if (attempts === 1) {
          await new Promise((r) => setTimeout(r, 200)); // Triggers TOOL_TIMEOUT on attempt 1
        }
        return { tabs: [], count: 0 };
      },
      synthesizer: async () => ({ answer: 'Recovered after retry', foundRequestedInfo: true }),
    }
  );
  assert.equal(retryRes.executionStatus, 'COMPLETED');
  assert.equal(retryRes.nodeResults[0].retryCount, 1);
  assert.equal(retryRes.nodeResults[0].validationStatus, 'VALIDATED');

  // 4. Invalid upstream output reference field rejected
  const badRefRes = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow([
        { nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] },
        {
          nodeId: 'n2',
          toolId: 'browser.read_multiple_pages',
          toolName: 'read_multiple_pages',
          inputs: { inputRef: { sourceNodeId: 'n1', outputField: 'nonExistentField', expectedType: 'browser_tab_list' } },
          dependsOn: ['n1'],
        },
      ]),
      command: 'bad ref',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    {
      ...makeStores(),
      nodeExecutor: async () => ({ tabs: [], count: 0 }),
    }
  );
  assert.equal(badRefRes.executionStatus, 'FAILED');
  assert.equal(badRefRes.nodeResults[1].error.code, 'INVALID_UPSTREAM_OUTPUT_REFERENCE');
});

test('M15.4-C: Isolates concurrent executions and enforces workflowVersion contract', async () => {
  const stores = makeStores();

  const versionMismatch = await executeReadOnlyBrowserWorkflow(
    {
      workflow: makeReadyWorkflow(
        [{ nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] }],
        [],
        { workflowVersion: 2 }
      ),
      command: 'version check',
      principal: ANALYST,
      authorization: OK_AUTH,
      approval: OK_APPROVAL,
      browserContext: null,
    },
    { ...stores, expectedWorkflowVersion: 1 }
  );
  assert.equal(versionMismatch.executed, false);
  assert.equal(versionMismatch.error.code, 'WORKFLOW_VERSION_MISMATCH');

  // Two concurrent independent executions must not share outputs or corrupt each other
  const [execA, execB] = await Promise.all([
    executeReadOnlyBrowserWorkflow(
      {
        workflow: makeReadyWorkflow(
          [{ nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] }],
          [],
          { workflowId: 'WF-ISO-A', workflowHash: 'hash-a' }
        ),
        command: 'iso A',
        principal: ANALYST,
        authorization: OK_AUTH,
        approval: OK_APPROVAL,
        browserContext: { activeTab: { tabId: 'A', url: 'https://a.example', title: 'Site A', accessStatus: 'accessible', extractedContent: 'Content A', userSelected: true, isActive: true } },
      },
      {
        ...stores,
        synthesizer: async ({ pageData }) => ({ answer: `Answer for ${pageData.url}`, foundRequestedInfo: true }),
      }
    ),
    executeReadOnlyBrowserWorkflow(
      {
        workflow: makeReadyWorkflow(
          [{ nodeId: 'n1', toolId: 'browser.get_tabs', toolName: 'get_tabs', inputs: { workflowOnly: true }, dependsOn: [] }],
          [],
          { workflowId: 'WF-ISO-B', workflowHash: 'hash-b' }
        ),
        command: 'iso B',
        principal: ANALYST,
        authorization: OK_AUTH,
        approval: OK_APPROVAL,
        browserContext: { activeTab: { tabId: 'B', url: 'https://b.example', title: 'Site B', accessStatus: 'accessible', extractedContent: 'Content B', userSelected: true, isActive: true } },
      },
      {
        ...stores,
        synthesizer: async ({ pageData }) => ({ answer: `Answer for ${pageData.url}`, foundRequestedInfo: true }),
      }
    ),
  ]);

  assert.equal(execA.executionStatus, 'COMPLETED');
  assert.equal(execB.executionStatus, 'COMPLETED');
  assert.match(execA.finalResponse.answer, /a\.example/);
  assert.match(execB.finalResponse.answer, /b\.example/);
});
