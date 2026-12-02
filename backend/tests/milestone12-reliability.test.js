import test from 'node:test';
import assert from 'node:assert/strict';

import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import Payment from '../src/models/Payment.js';
import {
  SCHEMA_REGISTRY,
  getEntityFieldMap,
  getRelationshipPath,
  resolveDerivedMetric,
} from '../src/services/schema/schema-registry.js';
import { extractIntent, processIntentCommand } from '../src/services/intent/intent.service.js';
import { TOOL_REGISTRY } from '../src/services/workflow/tool-registry.js';
import { createInMemoryWorkflowStore } from '../src/services/workflow/workflow-builder.service.js';
import { createInMemoryApprovalStore } from '../src/services/approval/approval.service.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';

const ANALYST = Object.freeze({
  principalId: 'dev-analyst-01',
  role: 'ANALYST',
  displayName: 'Dev Analyst',
  authMode: 'development_only',
});

const MANAGER = Object.freeze({
  principalId: 'dev-manager-01',
  role: 'MANAGER',
  displayName: 'Dev Manager One',
  authMode: 'development_only',
});

function createIsolatedStores() {
  return {
    workflowStore: createInMemoryWorkflowStore(),
    approvalStore: createInMemoryApprovalStore(),
    auditStore: createInMemoryAuditStore(),
  };
}

function makeIntent(overrides = {}) {
  return {
    intent: 'query_data',
    task_category: 'BACKEND_DATA_QUERY',
    entity: 'payments',
    filters: [],
    operations: [],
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
      requires_new_tab: false,
      requires_web_search: false,
      requires_backend_data: true,
      requires_multiple_sources: false,
    },
    browser_plan_hints: {
      target_urls: [],
      search_queries: [],
      extraction_goal: null,
      interaction_actions: [],
      comparison_targets: null,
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
    expected_result_type: 'data_records',
    missing_information: [],
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    query_objective: null,
    interpretation_summary: 'Test intent',
    ...overrides,
  };
}

test('Schema Registry derives entities, fields, enums, and ref relationships directly from Mongoose models', () => {
  assert.ok(SCHEMA_REGISTRY.entities.has('customers'));
  assert.ok(SCHEMA_REGISTRY.entities.has('orders'));
  assert.ok(SCHEMA_REGISTRY.entities.has('payments'));

  const orderFields = getEntityFieldMap('orders');
  for (const modelPath of Object.keys(Order.schema.paths)) {
    if (modelPath === '__v') continue;
    assert.ok(orderFields.has(modelPath), `Missing Order path "${modelPath}"`);
  }
  assert.ok(orderFields.has('items.productName'));
  assert.ok(orderFields.has('items.quantity'));
  assert.ok(orderFields.has('items.unitPrice'));
  assert.deepEqual(
    [...orderFields.get('status').enums],
    Order.schema.paths.status.enumValues
  );

  const paymentFields = getEntityFieldMap('payments');
  assert.deepEqual(
    [...paymentFields.get('status').enums],
    Payment.schema.paths.status.enumValues
  );

  const customerFields = getEntityFieldMap('customers');
  assert.deepEqual(
    [...customerFields.get('accountStatus').enums],
    Customer.schema.paths.accountStatus.enumValues
  );

  const rel = getRelationshipPath('orders', 'customers');
  assert.equal(rel?.foreignKey, 'customer');
  assert.equal(rel?.localKey, '_id');
  assert.equal(rel?.cardinality, 'many_to_one');

  const metric = resolveDerivedMetric('purchase_value', 'customers');
  assert.equal(metric?.id, 'customer_total_spending');
  assert.equal(metric?.sourceEntity, 'orders');
  assert.equal(metric?.sourceField, 'totalAmount');
});

test('Unified Tool Registry defines schemas, supportedOperations, permissions, and risk metadata for every tool', () => {
  for (const [key, tool] of Object.entries(TOOL_REGISTRY)) {
    assert.ok(tool.toolId, `Missing toolId on ${key}`);
    assert.ok(tool.inputSchema, `Missing inputSchema on ${key}`);
    assert.ok(tool.outputSchema, `Missing outputSchema on ${key}`);
    assert.ok(Array.isArray(tool.supportedOperations) && tool.supportedOperations.length > 0, `Missing supportedOperations on ${key}`);
    assert.ok(Array.isArray(tool.requiredPermissions) && tool.requiredPermissions.length > 0, `Missing requiredPermissions on ${key}`);
    assert.ok(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(tool.riskClassification), `Invalid risk on ${key}`);
  }

  assert.ok(TOOL_REGISTRY.compose_email.acceptedInputTypes.includes('dataset'));
  assert.ok(TOOL_REGISTRY.compose_email.acceptedInputTypes.includes('aggregated_dataset'));
  assert.equal(TOOL_REGISTRY.send_email.configured, false);
});

test('Controlled recovery repairs cross-entity customer aggregation without guessing unknown fields', async () => {
  // Exact Defect 1 legacy Gemini output: aggregate(totalAmount) + sort(total_spending) on entity "customers"
  const result = await processIntentCommand(
    'Find the top five customers by total spending.',
    ANALYST,
    {
      ...createIsolatedStores(),
      rawIntentOverride: makeIntent({
        task_category: 'DATA_ANALYSIS',
        entity: 'customers',
        operations: [
          {
            type: 'aggregate',
            field: 'totalAmount',
            aggregation: 'sum',
            alias: 'total_spending',
          },
          {
            type: 'sort',
            field: 'total_spending',
            direction: 'desc',
          },
        ],
        interpretation_summary: 'Find top 5 customers ranked by total spending.',
      }),
    }
  );

  assert.equal(result.outcome, 'valid');
  assert.equal(result.workflow.workflowStatus, 'READY');
  assert.equal(result.eligibleForExecution, true);
  assert.deepEqual(
    result.workflow.nodes.map((n) => n.actionType),
    ['fetch_data', 'group_data', 'aggregate_data', 'sort_data']
  );
  assert.equal(result.workflow.nodes[0].inputs.entity, 'orders');
  assert.equal(result.workflow.nodes[1].inputs.field, 'customer');
  assert.equal(result.workflow.nodes[2].inputs.field, 'totalAmount');
  assert.equal(result.workflow.nodes[3].inputs.limit, 5);

  // Truly unknown field MUST NOT be guessed/recovered
  await assert.rejects(
    () =>
      processIntentCommand('Find customers sorted by loyaltyScore.', ANALYST, {
        ...createIsolatedStores(),
        rawIntentOverride: makeIntent({
          task_category: 'DATA_ANALYSIS',
          entity: 'customers',
          operations: [{ type: 'sort', field: 'loyaltyScore', direction: 'desc' }],
          interpretation_summary: 'Sort customers by loyaltyScore.',
        }),
      }),
    (err) => err.statusCode === 422 && err.code === 'SEMANTIC_VALIDATION_ERROR'
  );
});

test('Direct database-to-email workflow passes DAG validation while keeping send_email blocked', async () => {
  const result = await processIntentCommand(
    'Email finance@company.com with a summary of payment PAY1024.',
    MANAGER,
    {
      ...createIsolatedStores(),
      rawIntentOverride: makeIntent({
        intent: 'external_communication',
        task_category: 'EXTERNAL_COMMUNICATION',
        entity: 'payments',
        filters: [
          { field: 'transactionId', operator: 'equals', value: 'PAY1024', raw_expression: null },
        ],
        communication: {
          requested: true,
          channel: 'email',
          recipient: 'finance@company.com',
          subject_hint: 'Payment PAY1024 summary',
          include_active_url: false,
          include_summary: true,
          confirmation_required: true,
        },
        expected_result_type: 'communication_draft',
        interpretation_summary: 'Send a summary of payment PAY1024 to finance@company.com.',
      }),
    }
  );

  assert.equal(result.outcome, 'valid');
  assert.equal(result.workflow.workflowStatus, 'BLOCKED');
  assert.equal(result.approval.approvalStatus, 'PENDING');
  assert.equal(result.eligibleForExecution, false);
  assert.deepEqual(
    result.workflow.nodes.map((n) => n.actionType),
    ['fetch_data', 'compose_email', 'send_email']
  );
  assert.equal(result.workflow.nodes[1].inputs.inputRef.expectedType, 'dataset');
});

test('Gemini bounded retry handles transient 503/network errors, rejects 4xx immediately, and prevents duplicate workflows', async () => {
  let transientCalls = 0;
  const mockSuccessPayload = makeIntent({
    filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
    interpretation_summary: 'Fetch failed payments.',
  });

  const recoveredIntent = await extractIntent('Find all failed payments.', null, {
    maxRetries: 2,
    baseDelayMs: 1,
    maxDelayMs: 2,
    sleepFn: async () => {},
    client: {
      models: {
        async generateContent() {
          transientCalls += 1;
          if (transientCalls < 3) {
            const err = new Error('Service Unavailable');
            err.status = 503;
            throw err;
          }
          return { text: JSON.stringify(mockSuccessPayload) };
        },
      },
    },
  });

  assert.equal(transientCalls, 3);
  assert.equal(recoveredIntent.entity, 'payments');

  // Exhausted 503 throws clean 503 UPSTREAM_PROVIDER_UNAVAILABLE without creating any workflow
  let exhaustedCalls = 0;
  const stores = createIsolatedStores();
  await assert.rejects(
    () =>
      processIntentCommand('Find all failed payments.', ANALYST, {
        ...stores,
        maxRetries: 1,
        sleepFn: async () => {},
        client: {
          models: {
            async generateContent() {
              exhaustedCalls += 1;
              const err = new Error('Model overloaded');
              err.status = 503;
              throw err;
            },
          },
        },
      }),
    (err) => err.statusCode === 503 && err.code === 'UPSTREAM_PROVIDER_UNAVAILABLE'
  );
  assert.equal(exhaustedCalls, 2);
  const storedWorkflows = await stores.workflowStore.list({});
  assert.equal(storedWorkflows.total, 0);

  // Non-transient 400 error MUST NOT be retried
  let badRequestCalls = 0;
  await assert.rejects(
    () =>
      extractIntent('Test bad request', null, {
        maxRetries: 3,
        sleepFn: async () => {},
        client: {
          models: {
            async generateContent() {
              badRequestCalls += 1;
              const err = new Error('Invalid API schema argument');
              err.status = 400;
              throw err;
            },
          },
        },
      }),
    (err) => err.statusCode === 502
  );
  assert.equal(badRequestCalls, 1);
});
