import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../src/app.js';
import { resolveDevPrincipal } from '../src/config/dev-auth.js';
import { authenticatePrincipal } from '../src/middleware/auth.middleware.js';
import { createInMemoryAuditStore } from '../src/services/audit/audit.service.js';
import { authorizeActionPlan } from '../src/services/authorization/permission.service.js';
import {
  createInMemoryApprovalStore,
  decideApprovalRequest,
  evaluateApprovalRequirements,
  getApprovalRequestById,
} from '../src/services/approval/approval.service.js';
import { validateCreateApprovalBody } from '../src/services/approval/approval.validator.js';
import { planActions } from '../src/services/planner/action-planner.service.js';
import { assessWorkflowRisk } from '../src/services/risk/risk-assessment.service.js';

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
    interpretation_summary: 'Test intent.',
    ...overrides,
  };
}

function buildPlanAndRisk(intentOverrides = {}) {
  const actionPlan = planActions(makeValidatedIntent(intentOverrides));
  const riskAssessment = assessWorkflowRisk(actionPlan);
  return { actionPlan, riskAssessment };
}

async function withTestServer(fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Permission & Approval Management (Milestone 8)', () => {
  it('TEST A: Viewer requesting payment report allows read-only fetch_data and denies generate_report', async () => {
    const viewer = resolveDevPrincipal('dev-viewer-01');
    const auditStore = createInMemoryAuditStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: viewer, actionPlan, riskAssessment }, { auditStore });
    assert.equal(authz.authorized, false);
    assert.equal(authz.actionPermissions[0].action, 'fetch_data');
    assert.equal(authz.actionPermissions[0].allowed, true);
    assert.equal(authz.actionPermissions[1].action, 'generate_report');
    assert.equal(authz.actionPermissions[1].allowed, false);
    assert.equal(authz.deniedActions.length, 1);

    await assert.rejects(
      () => evaluateApprovalRequirements({ principal: viewer, actionPlan, riskAssessment, permissionResult: authz }),
      /cannot request or grant approval when permissions are denied/i
    );

    const auditEvents = auditStore.getRecords();
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].eventType, 'PERMISSION_DENIED');
  });

  it('TEST B: Analyst requesting grouped/aggregated CSV report is authorised and approval evaluated separately', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
        { type: 'aggregate', field: 'amount', direction: null, aggregation: 'sum', alias: 'total_amount', format: null, formatting: null },
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, { auditStore });
    assert.equal(authz.authorized, true);

    const approval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    assert.equal(approval.approvalStatus, 'NOT_REQUIRED');
    assert.equal(approval.approvalRequired, false);

    // Unaggregated CONFIDENTIAL payment CSV report (HIGH risk) still authorises Analyst, but requires approval
    const highRisk = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });
    const highAuthz = await authorizeActionPlan(
      { principal: analyst, actionPlan: highRisk.actionPlan, riskAssessment: highRisk.riskAssessment },
      { auditStore }
    );
    assert.equal(highAuthz.authorized, true);
    const highApproval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan: highRisk.actionPlan, riskAssessment: highRisk.riskAssessment, permissionResult: highAuthz },
      { auditStore, approvalStore }
    );
    assert.equal(highApproval.approvalStatus, 'PENDING');
    assert.equal(highApproval.approvalRequired, true);
  });

  it('TEST C: Manager requesting confidential external email delivery requires approval and remains blocked while pending', async () => {
    const manager1 = resolveDevPrincipal('dev-manager-01');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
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
    });

    const authz = await authorizeActionPlan({ principal: manager1, actionPlan, riskAssessment }, { auditStore });
    assert.equal(authz.authorized, true);
    assert.equal(authz.actionPermissions.length, 3);

    const approval = await evaluateApprovalRequirements(
      { principal: manager1, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    assert.equal(approval.approvalRequired, true);
    assert.equal(approval.approvalStatus, 'PENDING');
    assert.equal(approval.approvalRequests.length, 1);

    const requestId = approval.approvalRequests[0].requestId;
    const statusView = await getApprovalRequestById(
      { requestId, principal: manager1 },
      { auditStore, approvalStore }
    );
    assert.equal(statusView.workflowEligibility.eligibleForNextStage, false);
  });

  it('TEST D: Self-approval attempt is rejected and audited', async () => {
    const manager1 = resolveDevPrincipal('dev-manager-01');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: manager1, actionPlan, riskAssessment }, { auditStore });
    const approval = await evaluateApprovalRequirements(
      { principal: manager1, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    const requestId = approval.approvalRequests[0].requestId;

    await assert.rejects(
      () =>
        decideApprovalRequest(
          { requestId, approver: manager1, decision: 'approve', body: { comment: 'Self approving' } },
          { auditStore, approvalStore }
        ),
      (err) => err.code === 'SELF_APPROVAL_FORBIDDEN' && err.statusCode === 403
    );

    const selfAudit = auditStore.getRecords().find((e) => e.eventType === 'SELF_APPROVAL_ATTEMPT');
    assert.ok(selfAudit);
    assert.equal(selfAudit.actorId, 'dev-manager-01');
  });

  it('TEST E: Eligible approver approves pending request, persists APPROVED status, and records audit event', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const manager2 = resolveDevPrincipal('dev-manager-02');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, { auditStore });
    const approval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    const requestId = approval.approvalRequests[0].requestId;

    const decision = await decideApprovalRequest(
      { requestId, approver: manager2, decision: 'approve', body: { comment: 'Verified business need.' } },
      { auditStore, approvalStore }
    );

    assert.equal(decision.approvalRequest.status, 'APPROVED');
    assert.equal(decision.approvalRequest.approverId, 'dev-manager-02');
    assert.equal(decision.workflowEligibility.eligibleForNextStage, true);

    const approvedAudit = auditStore.getRecords().find((e) => e.eventType === 'APPROVAL_APPROVED');
    assert.ok(approvedAudit);
    assert.equal(approvedAudit.actorId, 'dev-manager-02');
  });

  it('TEST F: Approval rejection transitions to REJECTED and keeps workflow blocked', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const admin = resolveDevPrincipal('dev-admin-01');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, { auditStore });
    const approval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    const requestId = approval.approvalRequests[0].requestId;

    const rejected = await decideApprovalRequest(
      { requestId, approver: admin, decision: 'reject', body: { comment: 'Unnecessary PII export.' } },
      { auditStore, approvalStore }
    );

    assert.equal(rejected.approvalRequest.status, 'REJECTED');
    assert.equal(rejected.workflowEligibility.eligibleForNextStage, false);

    // Rejected request cannot subsequently be approved
    await assert.rejects(
      () =>
        decideApprovalRequest(
          { requestId, approver: admin, decision: 'approve', body: {} },
          { auditStore, approvalStore }
        ),
      (err) => err.code === 'INVALID_APPROVAL_STATE' && err.statusCode === 409
    );
  });

  it('TEST G: Expired approval request cannot be approved, transitions to EXPIRED, and blocks workflow', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const manager1 = resolveDevPrincipal('dev-manager-01');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, { auditStore });
    const approval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz, ttlMs: 60 * 1000 },
      { auditStore, approvalStore, now: createdAt }
    );
    const requestId = approval.approvalRequests[0].requestId;

    const afterExpiry = new Date('2026-12-01T10:05:00.000Z');
    await assert.rejects(
      () =>
        decideApprovalRequest(
          { requestId, approver: manager1, decision: 'approve', body: {} },
          { auditStore, approvalStore, now: afterExpiry }
        ),
      (err) => err.code === 'APPROVAL_EXPIRED' && err.statusCode === 409
    );

    const inspected = await getApprovalRequestById(
      { requestId, principal: manager1 },
      { auditStore, approvalStore, now: afterExpiry }
    );
    assert.equal(inspected.approvalRequest.status, 'EXPIRED');
    assert.equal(inspected.workflowEligibility.eligibleForNextStage, false);
  });

  it('TEST H: Unauthenticated requests are denied and body identity/role fields are never trusted', async () => {
    await withTestServer(async (baseUrl) => {
      const intentRes = await fetch(`${baseUrl}/api/intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: 'Find all failed payments.',
          userId: 'spoofed-admin',
          role: 'ADMIN',
        }),
      });
      assert.equal(intentRes.status, 401);
      const intentBody = await intentRes.json();
      assert.equal(intentBody.code, 'AUTHENTICATION_REQUIRED');

      const approvalRes = await fetch(`${baseUrl}/api/approvals`, {
        method: 'GET',
      });
      assert.equal(approvalRes.status, 401);
    });
  });

  it('TEST I: Supplying ADMIN in request body or invalid status does not grant privileges', async () => {
    const viewer = resolveDevPrincipal('dev-viewer-01');
    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    // Strict approval schema rejects spoofed status/role/requesterId fields
    const spoofedApprovalBody = validateCreateApprovalBody({
      actionPlan,
      riskAssessment,
      status: 'APPROVED',
      role: 'ADMIN',
      requesterId: 'dev-admin-01',
    });
    assert.equal(spoofedApprovalBody.valid, false);

    // HTTP POST /api/approvals rejects client-supplied status: APPROVED / role: ADMIN
    await withTestServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/approvals`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dev-principal-id': 'dev-viewer-01',
        },
        body: JSON.stringify({
          actionPlan,
          riskAssessment,
          status: 'APPROVED',
          role: 'ADMIN',
        }),
      });
      assert.equal(res.status, 400);
    });

    // Even when req.body contains role: 'ADMIN', req.principal remains VIEWER from server-side lookup
    const req = {
      headers: { 'x-dev-principal-id': 'dev-viewer-01' },
      body: { role: 'ADMIN', principalId: 'dev-admin-01' },
    };
    let capturedErr = null;
    authenticatePrincipal(req, {}, (err) => {
      capturedErr = err || null;
    });
    assert.equal(capturedErr, null);
    assert.equal(req.principal.role, 'VIEWER');
    assert.equal(req.principal.principalId, viewer.principalId);
  });

  it('TEST J: Concurrent approval decisions allow only one valid decision and reject conflicting duplicate', async () => {
    const analyst = resolveDevPrincipal('dev-analyst-01');
    const manager1 = resolveDevPrincipal('dev-manager-01');
    const manager2 = resolveDevPrincipal('dev-manager-02');
    const auditStore = createInMemoryAuditStore();
    const approvalStore = createInMemoryApprovalStore();

    const { actionPlan, riskAssessment } = buildPlanAndRisk({
      intent: 'generate_report',
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
    });

    const authz = await authorizeActionPlan({ principal: analyst, actionPlan, riskAssessment }, { auditStore });
    const approval = await evaluateApprovalRequirements(
      { principal: analyst, actionPlan, riskAssessment, permissionResult: authz },
      { auditStore, approvalStore }
    );
    const requestId = approval.approvalRequests[0].requestId;

    const settled = await Promise.allSettled([
      decideApprovalRequest(
        { requestId, approver: manager1, decision: 'approve', body: { comment: 'Approved by M1' } },
        { auditStore, approvalStore }
      ),
      decideApprovalRequest(
        { requestId, approver: manager2, decision: 'reject', body: { comment: 'Rejected by M2' } },
        { auditStore, approvalStore }
      ),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.statusCode, 409);
  });
});
