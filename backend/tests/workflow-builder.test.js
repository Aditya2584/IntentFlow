import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDevPrincipal } from '../src/config/dev-auth.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { authorizeActionPlan } from '../src/services/authorization/permission.service.js';
import {
  createInMemoryApprovalStore,
  decideApprovalRequest,
  evaluateApprovalRequirements,
} from '../src/services/approval/approval.service.js';
import { planActions } from '../src/services/planner/action-planner.service.js';
import { assessWorkflowRisk } from '../src/services/risk/risk-assessment.service.js';
import {
  buildWorkflow,
  constructWorkflowFromApproval,
  createInMemoryWorkflowStore,
} from '../src/services/workflow/workflow-builder.service.js';
import { validateWorkflowDefinition } from '../src/services/workflow/workflow.validator.js';

function makeValidatedIntent(overrides = {}) {
  return {
    intent: 'query_data',
    entity: 'payments',
    filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
    operations: [],
    delivery: {
      requested: false,
      destination: null,
      recipient: null,
      destination_label: null,
      destination_configured: false,
    },
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    interpretation_summary: 'Workflow builder test intent.',
    ...overrides,
  };
}

async function runUpToWorkflow({ principal, intentOverrides = {}, ttlMs }, stores) {
  const actionPlan = planActions(makeValidatedIntent(intentOverrides));
  const riskAssessment = assessWorkflowRisk(actionPlan);
  const authorization = await authorizeActionPlan({ principal, actionPlan, riskAssessment }, stores);

  if (!authorization.authorized) {
    return buildWorkflow({ principal, actionPlan, riskAssessment, permissionResult: authorization }, stores);
  }

  const approval = await evaluateApprovalRequirements(
    { principal, actionPlan, riskAssessment, permissionResult: authorization, ttlMs },
    stores
  );

  const requestId = approval.approvalRequests?.[0]?.requestId || null;
  const approvalRequestRecord = requestId ? await stores.approvalStore.findByRequestId(requestId) : null;

  const workflow = await buildWorkflow(
    {
      principal,
      actionPlan,
      riskAssessment,
      permissionResult: authorization,
      approvalResult: approval,
      approvalRequestRecord,
    },
    stores
  );

  return { actionPlan, riskAssessment, authorization, approval, approvalRequestRecord, workflow };
}

function makeStores() {
  return {
    auditStore: createInMemoryAuditStore(),
    approvalStore: createInMemoryApprovalStore(),
    workflowStore: createInMemoryWorkflowStore(),
  };
}

describe('Workflow Construction Engine (Milestone 9)', () => {
  it('A: constructs a single-node READY workflow for simple failed payments fetch', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { workflow } = await runUpToWorkflow({ principal: analyst }, stores);
    assert.equal(workflow.workflowStatus, 'READY');
    assert.equal(workflow.immutable, true);
    assert.equal(workflow.nodes.length, 1);
    assert.equal(workflow.edges.length, 0);
    assert.equal(workflow.nodes[0].actionType, 'fetch_data');
    assert.equal(workflow.nodes[0].toolId, 'data.fetch');
    assert.equal(workflow.nodes[0].expectedOutput.outputType, 'dataset');
  });

  it('B: constructs multi-step fetch -> group -> aggregate -> generate_report DAG with data references', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { workflow } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
            { type: 'aggregate', field: 'amount', direction: null, aggregation: 'sum', alias: 'total_amount', format: null, formatting: null },
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );

    assert.equal(workflow.workflowStatus, 'READY');
    assert.equal(workflow.nodes.length, 4);
    assert.equal(workflow.edges.length, 3);
    assert.deepEqual(
      workflow.nodes.map((n) => n.toolId),
      ['data.fetch', 'data.group', 'data.aggregate', 'report.generate']
    );
    assert.equal(workflow.nodes[1].inputs.inputDataRef.sourceNodeId, workflow.nodes[0].nodeId);
    assert.equal(workflow.nodes[2].inputs.inputDataRef.sourceNodeId, workflow.nodes[1].nodeId);
    assert.equal(workflow.nodes[3].inputs.inputDataRef.sourceNodeId, workflow.nodes[2].nodeId);
    assert.equal(workflow.nodes[3].inputs.inputDataRef.expectedType, 'aggregated_dataset');
  });

  it('C: rejects unknown action type / missing tool mapping', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();
    const { workflow } = await runUpToWorkflow({ principal: analyst }, stores);

    const invalidWorkflow = structuredClone(workflow);
    invalidWorkflow.nodes[0].actionType = 'drop_database';
    invalidWorkflow.nodes[0].toolId = 'db.drop';

    const validation = validateWorkflowDefinition(invalidWorkflow);
    assert.equal(validation.valid, false);
  });

  it('D: rejects invalid output reference to nonexistent field or node', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { workflow } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
          ],
        },
      },
      stores
    );

    const badFieldRef = structuredClone(workflow);
    badFieldRef.nodes[1].inputs.inputDataRef.outputField = 'nonexistentOutputField';
    const res1 = validateWorkflowDefinition(badFieldRef);
    assert.equal(res1.valid, false);
    assert.ok(res1.errors.some((e) => e.code === 'invalid_output_field'));

    const badNodeRef = structuredClone(workflow);
    badNodeRef.nodes[1].inputs.inputDataRef.sourceNodeId = 'node_99_missing';
    const res2 = validateWorkflowDefinition(badNodeRef);
    assert.equal(res2.valid, false);
    assert.ok(res2.errors.some((e) => e.code === 'invalid_output_reference'));
  });

  it('E: rejects incompatible input/output type mismatch', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { workflow } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
            { type: 'aggregate', field: 'amount', direction: null, aggregation: 'sum', alias: 'total_amount', format: null, formatting: null },
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );

    const typeMismatch = structuredClone(workflow);
    // group_data only accepts dataset/sorted_dataset; point expectedType wrongly or wire deliver_report to dataset
    typeMismatch.nodes[1].inputs.inputDataRef.expectedType = 'report_artifact';
    const res = validateWorkflowDefinition(typeMismatch);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.code === 'output_type_mismatch'));
  });

  it('F: rejects circular dependency in workflow graph', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { workflow } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
          ],
        },
      },
      stores
    );

    const circular = structuredClone(workflow);
    circular.nodes[0].dependencyRefs = [circular.nodes[1].nodeId];
    circular.edges.push({
      edgeId: 'edge_cycle',
      sourceNodeId: circular.nodes[1].nodeId,
      targetNodeId: circular.nodes[0].nodeId,
      dependencyType: 'CONTROL',
    });

    const res = validateWorkflowDefinition(circular);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.code === 'circular_dependency'));
  });

  it('G: rejects missing dependency reference', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();
    const { workflow } = await runUpToWorkflow({ principal: analyst }, stores);

    const missingDep = structuredClone(workflow);
    missingDep.nodes[0].dependencyRefs = ['node_99_nonexistent'];

    const res = validateWorkflowDefinition(missingDep);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.code === 'missing_dependency'));
  });

  it('H: keeps workflow BLOCKED when required approval is PENDING', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();

    const { approval, workflow } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );

    assert.equal(approval.approvalStatus, 'PENDING');
    assert.equal(workflow.workflowStatus, 'BLOCKED');
    assert.equal(workflow.immutable, false);
    assert.ok(workflow.blockedReasons.some((r) => /PENDING/i.test(r)));
  });

  it('I: prevents READY status when approval is REJECTED or EXPIRED', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const admin = resolveDevPrincipal('dev-admin-01');
    const stores = makeStores();

    // 1. Rejected approval
    const { approval } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );
    const requestId = approval.approvalRequests[0].requestId;
    await decideApprovalRequest(
      { requestId, approver: admin, decision: 'reject', body: { comment: 'Denied by policy.' } },
      stores
    );

    const rejectedWf = await constructWorkflowFromApproval({ requestId, principal: analyst }, stores);
    assert.equal(rejectedWf.workflowStatus, 'BLOCKED');
    assert.equal(rejectedWf.approval.approvalStatus, 'REJECTED');

    // 2. Expired approval
    const stores2 = makeStores();
    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    const actionPlan = planActions(
      makeValidatedIntent({
        intent: 'generate_report',
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
        ],
      })
    );
    const riskAssessment = assessWorkflowRisk(actionPlan);
    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, stores2);
    const expApproval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz, ttlMs: 1000 },
      { ...stores2, now: createdAt }
    );
    const expiredWf = await constructWorkflowFromApproval(
      { requestId: expApproval.approvalRequests[0].requestId, principal: analyst },
      { ...stores2, now: new Date('2026-12-01T10:05:00.000Z') }
    );
    assert.equal(expiredWf.workflowStatus, 'BLOCKED');
    assert.equal(expiredWf.approval.approvalStatus, 'EXPIRED');
  });

  it('J: fails safely when permission is denied', async () => {
    const viewer = resolveDevPrincipal('dev-viewer-01');
    const stores = makeStores();

    await assert.rejects(
      () =>
        runUpToWorkflow(
          {
            principal: viewer,
            intentOverrides: {
              intent: 'generate_report',
              operations: [
                { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
              ],
            },
          },
          stores
        ),
      (err) => err.code === 'PERMISSION_DENIED' && err.statusCode === 403
    );

    assert.ok(stores.auditStore.getRecords().some((e) => e.eventType === 'WORKFLOW_BLOCKED'));
  });

  it('K: keeps workflow BLOCKED for unconfigured external destination even after approval', async () => {
    const manager1 = resolveDevPrincipal('dev-manager-01');
    const manager2 = resolveDevPrincipal('dev-manager-02');
    const stores = makeStores();

    const { approval } = await runUpToWorkflow(
      {
        principal: manager1,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
          delivery: {
            requested: true,
            destination: 'email',
            recipient: 'manager@example.com',
            destination_label: null,
            destination_configured: false,
          },
        },
      },
      stores
    );

    const requestId = approval.approvalRequests[0].requestId;
    await decideApprovalRequest(
      { requestId, approver: manager2, decision: 'approve', body: { comment: 'Approved' } },
      stores
    );

    const wf = await constructWorkflowFromApproval({ requestId, principal: manager1 }, stores);
    assert.equal(wf.approval.approvalStatus, 'APPROVED');
    assert.equal(wf.workflowStatus, 'BLOCKED');
    assert.ok(wf.blockedReasons.some((r) => /unconfigured/i.test(r)));
  });

  it('L: marks workflow READY and immutable when permissions and approval are valid', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const manager2 = resolveDevPrincipal('dev-manager-02');
    const stores = makeStores();

    const { approval, workflow: initialWf } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );

    assert.equal(initialWf.workflowStatus, 'BLOCKED');
    assert.equal(initialWf.workflowVersion, 1);

    const requestId = approval.approvalRequests[0].requestId;
    await decideApprovalRequest(
      { requestId, approver: manager2, decision: 'approve', body: { comment: 'Approved for CSV download' } },
      stores
    );

    const readyWf = await constructWorkflowFromApproval({ requestId, principal: analyst }, stores);
    assert.equal(readyWf.workflowStatus, 'READY');
    assert.equal(readyWf.immutable, true);
    assert.equal(readyWf.workflowVersion, 2);
    assert.equal(readyWf.approval.approvalStatus, 'APPROVED');
    assert.ok(readyWf.nodes.every((n) => n.status === 'READY'));
  });

  it('M: invalidates readiness and increments version if workflow/actionPlan is tampered after approval', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const manager2 = resolveDevPrincipal('dev-manager-02');
    const stores = makeStores();

    const { approval } = await runUpToWorkflow(
      {
        principal: analyst,
        intentOverrides: {
          intent: 'generate_report',
          operations: [
            { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
          ],
        },
      },
      stores
    );
    const requestId = approval.approvalRequests[0].requestId;
    await decideApprovalRequest(
      { requestId, approver: manager2, decision: 'approve', body: { comment: 'Approved original plan' } },
      stores
    );

    const readyV2 = await constructWorkflowFromApproval({ requestId, principal: analyst }, stores);
    assert.equal(readyV2.workflowStatus, 'READY');

    // Tamper with actionPlan (change filter from failed -> successful or add extra filter) after approval
    const tamperedPlan = planActions(
      makeValidatedIntent({
        intent: 'generate_report',
        filters: [{ field: 'status', operator: 'equals', value: 'successful', raw_expression: null }],
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
        ],
      })
    );
    const tamperedRisk = assessWorkflowRisk(tamperedPlan);
    const approvalRecord = await stores.approvalStore.findByRequestId(requestId);

    const tamperedWf = await buildWorkflow(
      {
        principal: analyst,
        actionPlan: tamperedPlan,
        riskAssessment: tamperedRisk,
        approvalRequestRecord: approvalRecord,
      },
      stores
    );

    assert.equal(tamperedWf.workflowStatus, 'BLOCKED');
    assert.equal(tamperedWf.immutable, false);
    assert.ok(tamperedWf.blockedReasons.some((r) => /modified after approval/i.test(r)));

    // Verify original READY workflow version remained immutable in store
    const storedReady = await stores.workflowStore.findByWorkflowId(readyV2.workflowId, readyV2.workflowVersion);
    assert.equal(storedReady.workflowStatus, 'READY');
    assert.equal(storedReady.immutable, true);
  });

  it('N: rejects unknown or malformed tool inputs via tool contract validator', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const stores = makeStores();
    const { workflow } = await runUpToWorkflow({ principal: analyst }, stores);

    const malformedInputs = structuredClone(workflow);
    malformedInputs.nodes[0].inputs = {
      entity: 'payments',
      filters: [],
      arbitraryScript: 'process.exit(1)',
    };

    const res = validateWorkflowDefinition(malformedInputs);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.code === 'invalid_tool_input'));
  });
});
