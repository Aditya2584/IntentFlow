import crypto from 'node:crypto';
import ApprovalRequest from '../../models/ApprovalRequest.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { authorizeActionPlan, deriveWorkflowReference } from '../authorization/permission.service.js';
import { validatePrincipal } from '../authorization/permission.validator.js';
import { validateActionPlan } from '../planner/action-plan.validator.js';
import { assessWorkflowRisk } from '../risk/risk-assessment.service.js';
import { validateRiskAssessment } from '../risk/risk.validator.js';
import {
  APPROVAL_POLICY_VERSION,
  DEFAULT_APPROVAL_TTL_MS,
  determineApprovalPolicy,
} from './approval-policy.js';
import { resolveToolForAction } from '../workflow/tool-registry.js';
import {
  validateApprovalEvaluationResult,
  validateApprovalTransition,
  validateDecisionBody,
  validateRequestId,
} from './approval.validator.js';

function createApprovalError(message, statusCode = 400, code = 'APPROVAL_ERROR', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function serializeApprovalSummary(record) {
  return {
    requestId: record.requestId,
    workflowId: record.workflowId,
    requesterId: record.requesterId,
    requesterRole: record.requesterRole,
    approverId: record.approverId ?? null,
    approverRole: record.approverRole ?? null,
    requiredApproverRole: [...record.requiredApproverRole],
    status: record.status,
    reason: record.reason,
    createdAt: new Date(record.createdAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    decidedAt: record.decidedAt ? new Date(record.decidedAt).toISOString() : null,
    decisionComment: record.decisionComment ?? null,
    policyVersion: record.policyVersion,
  };
}

function createMongooseApprovalStore() {
  return {
    async create(doc) {
      const created = await ApprovalRequest.create(doc);
      return created.toObject();
    },
    async findByRequestId(requestId) {
      return ApprovalRequest.findOne({ requestId }).select('-__v').lean();
    },
    async list({ filter, skip, limit }) {
      const [items, total] = await Promise.all([
        ApprovalRequest.find(filter).select('-__v').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        ApprovalRequest.countDocuments(filter),
      ]);
      return { items, total };
    },
    async expirePending(requestId, now) {
      return ApprovalRequest.findOneAndUpdate(
        { requestId, status: 'PENDING', expiresAt: { $lte: now } },
        { $set: { status: 'EXPIRED', decidedAt: now } },
        { new: true }
      )
        .select('-__v')
        .lean();
    },
    async decidePendingAtomically({ requestId, status, approverId, approverRole, decidedAt, decisionComment, now }) {
      return ApprovalRequest.findOneAndUpdate(
        { requestId, status: 'PENDING', expiresAt: { $gt: now } },
        {
          $set: {
            status,
            approverId,
            approverRole,
            decidedAt,
            decisionComment: decisionComment ?? null,
          },
        },
        { new: true }
      )
        .select('-__v')
        .lean();
    },
  };
}

/**
 * In-memory approval store with atomic compare-and-set semantics for isolated tests.
 */
export function createInMemoryApprovalStore() {
  const store = new Map();

  return {
    async create(doc) {
      const now = new Date();
      const record = {
        ...structuredClone(doc),
        createdAt: doc.createdAt || now,
        updatedAt: now,
      };
      store.set(record.requestId, record);
      return structuredClone(record);
    },
    async findByRequestId(requestId) {
      const rec = store.get(requestId);
      return rec ? structuredClone(rec) : null;
    },
    async list({ filter = {}, skip = 0, limit = 10 }) {
      const all = Array.from(store.values())
        .filter((rec) => {
          if (filter.requesterId && rec.requesterId !== filter.requesterId) return false;
          if (filter.status && rec.status !== filter.status) return false;
          return true;
        })
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

      return {
        items: all.slice(skip, skip + limit).map((rec) => structuredClone(rec)),
        total: all.length,
      };
    },
    async expirePending(requestId, now) {
      const rec = store.get(requestId);
      if (!rec || rec.status !== 'PENDING' || new Date(rec.expiresAt) > now) {
        return null;
      }
      rec.status = 'EXPIRED';
      rec.decidedAt = now;
      rec.updatedAt = now;
      return structuredClone(rec);
    },
    async decidePendingAtomically({ requestId, status, approverId, approverRole, decidedAt, decisionComment, now }) {
      const rec = store.get(requestId);
      if (!rec || rec.status !== 'PENDING' || new Date(rec.expiresAt) <= now) {
        return null;
      }
      rec.status = status;
      rec.approverId = approverId;
      rec.approverRole = approverRole;
      rec.decidedAt = decidedAt;
      rec.decisionComment = decisionComment ?? null;
      rec.updatedAt = decidedAt;
      return structuredClone(rec);
    },
  };
}

const defaultApprovalStore = createMongooseApprovalStore();

function getStore(options = {}) {
  return options.approvalStore || defaultApprovalStore;
}

/**
 * Evaluate whether approval is required and persist a PENDING request when required.
 * Never approves automatically and never overrides denied permissions.
 */
export async function evaluateApprovalRequirements(
  { principal, actionPlan, riskAssessment, permissionResult, ttlMs = DEFAULT_APPROVAL_TTL_MS },
  options = {}
) {
  const principalCheck = validatePrincipal(principal);
  if (!principalCheck.valid) {
    throw createApprovalError('Authenticated principal is invalid.', 401, 'INVALID_PRINCIPAL', principalCheck.errors);
  }

  const planCheck = validateActionPlan(actionPlan);
  if (!planCheck.valid) {
    throw createApprovalError('Invalid action plan for approval evaluation.', 422, 'INVALID_ACTION_PLAN', planCheck.errors);
  }

  const riskCheck = validateRiskAssessment(riskAssessment, planCheck.data);
  if (!riskCheck.valid) {
    throw createApprovalError('Invalid risk assessment for approval evaluation.', 422, 'INVALID_RISK_ASSESSMENT', riskCheck.errors);
  }

  if (!permissionResult || permissionResult.authorized !== true) {
    throw createApprovalError(
      'Cannot request or grant approval when permissions are denied.',
      403,
      'PERMISSION_DENIED'
    );
  }

  const validPrincipal = principalCheck.data;
  const validPlan = planCheck.data;
  const validRisk = riskCheck.data;

  const policyDecision = determineApprovalPolicy({
    actionPlan: validPlan,
    riskAssessment: validRisk,
  });

  if (!policyDecision.required) {
    const rawResult = {
      approvalRequired: false,
      approvalStatus: 'NOT_REQUIRED',
      approvalRequests: [],
      requiredApproverRole: null,
      reasons: policyDecision.reasons,
      policyVersion: APPROVAL_POLICY_VERSION,
    };

    const validated = validateApprovalEvaluationResult(rawResult);
    if (!validated.valid) {
      throw createApprovalError('Invalid approval evaluation output.', 500, 'INVALID_APPROVAL_RESULT', validated.errors);
    }

    return {
      ...validated.data,
      hasUnconfiguredExternalDelivery: policyDecision.hasUnconfiguredExternalDelivery,
    };
  }

  const store = getStore(options);
  const now = options.now instanceof Date ? options.now : new Date();
  const requestId = `APR-${crypto.randomUUID()}`;
  const workflowId = deriveWorkflowReference(validPlan, validPrincipal.principalId);
  const expiresAt = new Date(now.getTime() + ttlMs);

  const createdRecord = await store.create({
    requestId,
    workflowId,
    requesterId: validPrincipal.principalId,
    requesterRole: validPrincipal.role,
    approverId: null,
    approverRole: null,
    requiredApproverRole: policyDecision.requiredApproverRoles,
    actionPlan: validPlan,
    riskAssessment: validRisk,
    status: 'PENDING',
    reason: policyDecision.reasons.join(' '),
    expiresAt,
    decidedAt: null,
    decisionComment: null,
    policyVersion: APPROVAL_POLICY_VERSION,
  });

  await recordAuditEvent(
    {
      actorId: validPrincipal.principalId,
      actorRole: validPrincipal.role,
      eventType: 'APPROVAL_REQUESTED',
      targetId: createdRecord.requestId,
      targetType: 'approval_request',
      reason: createdRecord.reason,
      result: 'BLOCKED',
      metadata: {
        workflowId,
        overallRiskLevel: validRisk.overallRiskLevel,
        requiredApproverRole: createdRecord.requiredApproverRole,
      },
    },
    options
  );

  const rawResult = {
    approvalRequired: true,
    approvalStatus: 'PENDING',
    approvalRequests: [serializeApprovalSummary(createdRecord)],
    requiredApproverRole: createdRecord.requiredApproverRole,
    reasons: policyDecision.reasons,
    policyVersion: APPROVAL_POLICY_VERSION,
  };

  const validated = validateApprovalEvaluationResult(rawResult);
  if (!validated.valid) {
    throw createApprovalError('Invalid approval evaluation output.', 500, 'INVALID_APPROVAL_RESULT', validated.errors);
  }

  return {
    ...validated.data,
    hasUnconfiguredExternalDelivery: policyDecision.hasUnconfiguredExternalDelivery,
  };
}

/**
 * Create an approval request via POST /api/approvals using server-side risk and permission checks.
 */
export async function createApprovalRequestFromPlan(
  { principal, actionPlan, expiresInMinutes },
  options = {}
) {
  const planCheck = validateActionPlan(actionPlan);
  if (!planCheck.valid) {
    throw createApprovalError('Invalid action plan.', 422, 'INVALID_ACTION_PLAN', planCheck.errors);
  }

  const riskAssessment = assessWorkflowRisk(planCheck.data);
  const authorization = await authorizeActionPlan(
    { principal, actionPlan: planCheck.data, riskAssessment },
    options
  );

  if (!authorization.authorized) {
    throw createApprovalError(
      'Permission denied for one or more planned actions.',
      403,
      'PERMISSION_DENIED',
      authorization.deniedActions
    );
  }

  const ttlMs = expiresInMinutes ? expiresInMinutes * 60 * 1000 : DEFAULT_APPROVAL_TTL_MS;
  const approval = await evaluateApprovalRequirements(
    {
      principal,
      actionPlan: planCheck.data,
      riskAssessment,
      permissionResult: authorization,
      ttlMs,
    },
    options
  );

  return {
    authorization,
    riskAssessment,
    approval,
  };
}

function canPrincipalViewRequest(request, principal) {
  if (request.requesterId === principal.principalId) {
    return true;
  }
  return request.requiredApproverRole.includes(principal.role);
}

/**
 * Re-evaluate whether a stored approval request satisfies execution eligibility (without executing).
 */
export async function evaluateWorkflowEligibilityForApproval(requestRecord, options = {}) {
  const blockedReasons = [];
  const hasUnconfiguredExternalDelivery = Boolean(
    requestRecord.actionPlan?.steps?.some((s) => {
      if (s.action === 'deliver_report') {
        return s.inputs?.destination !== 'download' && s.inputs?.configurationRequired;
      }
      const tool = resolveToolForAction(s.action);
      return tool && !tool.configured;
    })
  );

  const authz = await authorizeActionPlan(
    {
      principal: {
        principalId: requestRecord.requesterId,
        role: requestRecord.requesterRole,
      },
      actionPlan: requestRecord.actionPlan,
      riskAssessment: requestRecord.riskAssessment,
    },
    options
  );

  if (!authz.authorized) {
    blockedReasons.push(...authz.reasons);
  }

  if (requestRecord.status !== 'APPROVED') {
    blockedReasons.push(`Approval status is "${requestRecord.status}" (must be "APPROVED").`);
  }

  if (hasUnconfiguredExternalDelivery) {
    blockedReasons.push('External delivery destination is unconfigured and cannot proceed.');
  }

  return {
    eligibleForNextStage: blockedReasons.length === 0,
    approvalStatus: requestRecord.status,
    permissionAuthorized: authz.authorized,
    hasUnconfiguredExternalDelivery,
    blockedReasons,
  };
}

export async function listApprovalRequests({ principal, status, skip = 0, limit = 10 }, options = {}) {
  const store = getStore(options);
  const filter = {};

  if (status) {
    filter.status = status;
  }

  if (!['ADMIN', 'MANAGER'].includes(principal.role)) {
    filter.requesterId = principal.principalId;
  }

  const { items, total } = await store.list({ filter, skip, limit });
  const now = options.now instanceof Date ? options.now : new Date();

  const normalized = [];
  for (const item of items) {
    if (item.status === 'PENDING' && new Date(item.expiresAt) <= now) {
      const expired = await store.expirePending(item.requestId, now);
      if (expired) {
        await recordAuditEvent(
          {
            actorId: principal.principalId,
            actorRole: principal.role,
            eventType: 'APPROVAL_EXPIRED',
            targetId: expired.requestId,
            targetType: 'approval_request',
            reason: 'Approval request expired before decision.',
            result: 'BLOCKED',
          },
          options
        );
        normalized.push(serializeApprovalSummary(expired));
        continue;
      }
    }
    normalized.push(serializeApprovalSummary(item));
  }

  return { items: normalized, total };
}

export async function getApprovalRequestById({ requestId, principal }, options = {}) {
  const idCheck = validateRequestId(requestId);
  if (!idCheck.valid) {
    throw createApprovalError('Invalid approval request ID.', 400, 'INVALID_REQUEST_ID', idCheck.errors);
  }

  const store = getStore(options);
  let record = await store.findByRequestId(idCheck.data);

  if (!record) {
    throw createApprovalError('Approval request not found.', 404, 'APPROVAL_NOT_FOUND');
  }

  if (!canPrincipalViewRequest(record, principal)) {
    throw createApprovalError('You are not authorised to view this approval request.', 403, 'FORBIDDEN');
  }

  const now = options.now instanceof Date ? options.now : new Date();
  if (record.status === 'PENDING' && new Date(record.expiresAt) <= now) {
    const expired = await store.expirePending(record.requestId, now);
    if (expired) {
      record = expired;
      await recordAuditEvent(
        {
          actorId: principal.principalId,
          actorRole: principal.role,
          eventType: 'APPROVAL_EXPIRED',
          targetId: record.requestId,
          targetType: 'approval_request',
          reason: 'Approval request expired prior to inspection.',
          result: 'BLOCKED',
        },
        options
      );
    }
  }

  const workflowEligibility = await evaluateWorkflowEligibilityForApproval(record, options);

  return {
    approvalRequest: {
      ...serializeApprovalSummary(record),
      actionPlan: record.actionPlan,
      riskAssessment: record.riskAssessment,
    },
    workflowEligibility,
  };
}

/**
 * Atomically approve or reject a pending approval request with separation-of-duties,
 * role eligibility, expiration, and audit logging.
 */
export async function decideApprovalRequest(
  { requestId, approver, decision, body },
  options = {}
) {
  const idCheck = validateRequestId(requestId);
  if (!idCheck.valid) {
    throw createApprovalError('Invalid approval request ID.', 400, 'INVALID_REQUEST_ID', idCheck.errors);
  }

  const principalCheck = validatePrincipal(approver);
  if (!principalCheck.valid) {
    throw createApprovalError('Authenticated approver is invalid.', 401, 'INVALID_PRINCIPAL', principalCheck.errors);
  }

  const targetStatus = decision === 'approve' ? 'APPROVED' : decision === 'reject' ? 'REJECTED' : null;
  if (!targetStatus) {
    throw createApprovalError('Invalid approval decision.', 400, 'INVALID_DECISION');
  }

  const bodyCheck = validateDecisionBody(body, { requireComment: targetStatus === 'REJECTED' });
  if (!bodyCheck.valid) {
    throw createApprovalError(
      targetStatus === 'REJECTED'
        ? 'Rejection requires a valid comment.'
        : 'Invalid decision payload.',
      400,
      'INVALID_DECISION_PAYLOAD',
      bodyCheck.errors
    );
  }

  const store = getStore(options);
  const now = options.now instanceof Date ? options.now : new Date();
  const validApprover = principalCheck.data;
  const existingRequest = await store.findByRequestId(idCheck.data);

  const transitionCheck = validateApprovalTransition({
    existingRequest,
    approver: validApprover,
    now,
  });

  if (!transitionCheck.valid) {
    if (transitionCheck.expired) {
      await store.expirePending(idCheck.data, now);
      await recordAuditEvent(
        {
          actorId: validApprover.principalId,
          actorRole: validApprover.role,
          eventType: 'APPROVAL_EXPIRED',
          targetId: idCheck.data,
          targetType: 'approval_request',
          reason: transitionCheck.message,
          result: 'BLOCKED',
        },
        options
      );
    } else if (transitionCheck.selfApproval) {
      await recordAuditEvent(
        {
          actorId: validApprover.principalId,
          actorRole: validApprover.role,
          eventType: 'SELF_APPROVAL_ATTEMPT',
          targetId: idCheck.data,
          targetType: 'approval_request',
          reason: transitionCheck.message,
          result: 'DENIED',
        },
        options
      );
    } else if (existingRequest) {
      await recordAuditEvent(
        {
          actorId: validApprover.principalId,
          actorRole: validApprover.role,
          eventType: 'INVALID_APPROVAL_ATTEMPT',
          targetId: idCheck.data,
          targetType: 'approval_request',
          reason: transitionCheck.message,
          result: 'DENIED',
          metadata: { attemptedDecision: targetStatus, currentStatus: existingRequest.status },
        },
        options
      );
    }

    throw createApprovalError(
      transitionCheck.message,
      transitionCheck.statusCode,
      transitionCheck.code
    );
  }

  const updated = await store.decidePendingAtomically({
    requestId: idCheck.data,
    status: targetStatus,
    approverId: validApprover.principalId,
    approverRole: validApprover.role,
    decidedAt: now,
    decisionComment: bodyCheck.data.comment ?? null,
    now,
  });

  if (!updated) {
    await recordAuditEvent(
      {
        actorId: validApprover.principalId,
        actorRole: validApprover.role,
        eventType: 'INVALID_APPROVAL_ATTEMPT',
        targetId: idCheck.data,
        targetType: 'approval_request',
        reason: 'Concurrent or conflicting approval decision prevented.',
        result: 'BLOCKED',
        metadata: { attemptedDecision: targetStatus },
      },
      options
    );
    throw createApprovalError(
      'Approval request was already decided or expired concurrently.',
      409,
      'CONCURRENT_DECISION_CONFLICT'
    );
  }

  await recordAuditEvent(
    {
      actorId: validApprover.principalId,
      actorRole: validApprover.role,
      eventType: targetStatus === 'APPROVED' ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED',
      targetId: updated.requestId,
      targetType: 'approval_request',
      reason: bodyCheck.data.comment || `Request ${targetStatus.toLowerCase()} by ${validApprover.role}.`,
      result: targetStatus === 'APPROVED' ? 'SUCCESS' : 'BLOCKED',
      metadata: {
        workflowId: updated.workflowId,
        requesterId: updated.requesterId,
      },
    },
    options
  );

  const workflowEligibility = await evaluateWorkflowEligibilityForApproval(updated, options);

  return {
    approvalRequest: serializeApprovalSummary(updated),
    workflowEligibility,
  };
}
