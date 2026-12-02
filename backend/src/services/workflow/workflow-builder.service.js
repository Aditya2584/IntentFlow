import crypto from 'node:crypto';
import Workflow from '../../models/Workflow.js';
import ApprovalRequest from '../../models/ApprovalRequest.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { authorizeActionPlan, deriveWorkflowReference } from '../authorization/permission.service.js';
import { validatePrincipal } from '../authorization/permission.validator.js';
import { validateActionPlan } from '../planner/action-plan.validator.js';
import { assessWorkflowRisk } from '../risk/risk-assessment.service.js';
import { validateRiskAssessment } from '../risk/risk.validator.js';
import { determineApprovalPolicy } from '../approval/approval-policy.js';
import { resolveToolForAction } from './tool-registry.js';
import { WORKFLOW_POLICY_VERSION } from './workflow.schema.js';
import { validateWorkflowDefinition } from './workflow.validator.js';

function createWorkflowError(message, statusCode = 422, code = 'WORKFLOW_ERROR', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = canonicalize(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalHash(value) {
  const canonicalJson = JSON.stringify(canonicalize(value));
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}

function createMongooseWorkflowStore() {
  return {
    async findLatestByWorkflowId(workflowId) {
      return Workflow.findOne({ workflowId }).sort({ workflowVersion: -1 }).select('-__v').lean();
    },
    async findByWorkflowId(workflowId, version = null) {
      const query = version ? { workflowId, workflowVersion: version } : { workflowId };
      return Workflow.findOne(query).sort({ workflowVersion: -1 }).select('-__v').lean();
    },
    async list({ filter, skip, limit }) {
      const [items, total] = await Promise.all([
        Workflow.find(filter).select('-__v').sort({ createdAt: -1, workflowVersion: -1 }).skip(skip).limit(limit).lean(),
        Workflow.countDocuments(filter),
      ]);
      return { items, total };
    },
    async create(doc) {
      const created = await Workflow.create(doc);
      return created.toObject();
    },
  };
}

/**
 * In-memory workflow store preserving version immutability for isolated tests.
 */
export function createInMemoryWorkflowStore() {
  const versionsByWorkflowId = new Map();

  return {
    async findLatestByWorkflowId(workflowId) {
      const list = versionsByWorkflowId.get(workflowId) || [];
      return list.length > 0 ? structuredClone(list[list.length - 1]) : null;
    },
    async findByWorkflowId(workflowId, version = null) {
      const list = versionsByWorkflowId.get(workflowId) || [];
      if (list.length === 0) return null;
      if (version !== null) {
        const match = list.find((w) => w.workflowVersion === version);
        return match ? structuredClone(match) : null;
      }
      return structuredClone(list[list.length - 1]);
    },
    async list({ filter = {}, skip = 0, limit = 10 }) {
      const all = Array.from(versionsByWorkflowId.values())
        .flat()
        .filter((w) => {
          if (filter.requesterId && w.requesterId !== filter.requesterId) return false;
          if (filter.workflowStatus && w.workflowStatus !== filter.workflowStatus) return false;
          return true;
        })
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

      return {
        items: all.slice(skip, skip + limit).map((w) => structuredClone(w)),
        total: all.length,
      };
    },
    async create(doc) {
      const list = versionsByWorkflowId.get(doc.workflowId) || [];
      const duplicate = list.some((w) => w.workflowVersion === doc.workflowVersion);
      if (duplicate) {
        throw createWorkflowError(
          `Workflow "${doc.workflowId}" version ${doc.workflowVersion} already exists and is immutable.`,
          409,
          'WORKFLOW_VERSION_CONFLICT'
        );
      }
      const record = structuredClone(doc);
      list.push(record);
      versionsByWorkflowId.set(doc.workflowId, list);
      return structuredClone(record);
    },
  };
}

const defaultWorkflowStore = createMongooseWorkflowStore();

function getStore(options = {}) {
  return options.workflowStore || defaultWorkflowStore;
}

function buildNodeId(stepIndex, actionType) {
  return `node_${stepIndex}_${actionType}`;
}

const PREFERRED_OUTPUT_FIELDS = [
  'records',
  'artifact',
  'draft',
  'tabId',
  'tabs',
  'urls',
  'url',
  'content',
  'summary',
  'comparisonTable',
  'findings',
];

function resolveOutputFieldForProducer(tool, producerNode) {
  const fields = producerNode.expectedOutput.outputFields;
  if (tool.defaultSourceField && fields.includes(tool.defaultSourceField)) {
    return tool.defaultSourceField;
  }
  const matched = PREFERRED_OUTPUT_FIELDS.find((f) => fields.includes(f));
  return matched || fields[0];
}

function mapActionStepsToDag(actionPlan) {
  const stepToNodeMap = new Map();
  const nodes = [];
  const edges = [];

  actionPlan.steps.forEach((step, idx) => {
    const stepNumber = idx + 1;
    const tool = resolveToolForAction(step.action);
    if (!tool) {
      throw createWorkflowError(
        `No registered backend tool exists for action "${step.action}".`,
        422,
        'UNKNOWN_TOOL_MAPPING'
      );
    }

    const nodeId = buildNodeId(stepNumber, step.action);
    const dependencyRefs = step.dependsOn.map((depStepId) => {
      const depNode = stepToNodeMap.get(depStepId);
      if (!depNode) {
        throw createWorkflowError(
          `Action step "${step.stepId}" depends on missing or out-of-order step "${depStepId}".`,
          422,
          'MISSING_DEPENDENCY'
        );
      }
      return depNode.nodeId;
    });

    const nodeInputs = { ...step.inputs };
    if (tool.isMultiInput && tool.requiredRefKey) {
      const depNodes = step.dependsOn.map((depId) => stepToNodeMap.get(depId)).filter(Boolean);
      if (depNodes.length === 0) {
        throw createWorkflowError(
          `Action "${step.action}" requires upstream producer nodes.`,
          422,
          'MISSING_INPUT_PRODUCER'
        );
      }
      nodeInputs[tool.requiredRefKey] = depNodes.map((depNode) => ({
        sourceNodeId: depNode.nodeId,
        outputField: resolveOutputFieldForProducer(tool, depNode),
        expectedType: depNode.expectedOutput.outputType,
      }));
    } else if (tool.requiredRefKey) {
      const primaryDepNode = dependencyRefs.length > 0 ? stepToNodeMap.get(step.dependsOn[0]) : null;
      if (!primaryDepNode) {
        throw createWorkflowError(
          `Action "${step.action}" requires an upstream producer node.`,
          422,
          'MISSING_INPUT_PRODUCER'
        );
      }
      nodeInputs[tool.requiredRefKey] = {
        sourceNodeId: primaryDepNode.nodeId,
        outputField: resolveOutputFieldForProducer(tool, primaryDepNode),
        expectedType: primaryDepNode.expectedOutput.outputType,
      };
    } else if (tool.optionalRefKey && step.dependsOn.length > 0) {
      const primaryDepNode = stepToNodeMap.get(step.dependsOn[0]);
      if (primaryDepNode) {
        nodeInputs[tool.optionalRefKey] = {
          sourceNodeId: primaryDepNode.nodeId,
          outputField: resolveOutputFieldForProducer(tool, primaryDepNode),
          expectedType: primaryDepNode.expectedOutput.outputType,
        };
      }
    }

    const node = {
      nodeId,
      sourceActionStepId: step.stepId,
      actionType: step.action,
      toolId: tool.toolId,
      toolCategory: tool.category,
      sideEffectType: tool.sideEffectType,
      description: step.description,
      inputs: nodeInputs,
      expectedOutput: {
        outputType: tool.outputType,
        outputFields: [...tool.outputFields],
      },
      dependencyRefs,
      timeoutMs: tool.timeoutMs,
      retryPolicy: { ...tool.retryPolicy },
      failureHandling: { ...tool.failureHandling },
      status: 'PENDING',
    };

    stepToNodeMap.set(step.stepId, node);
    nodes.push(node);

    dependencyRefs.forEach((sourceNodeId, depIdx) => {
      edges.push({
        edgeId: `edge_${sourceNodeId}_to_${nodeId}_${depIdx + 1}`,
        sourceNodeId,
        targetNodeId: nodeId,
        dependencyType: 'DATA_AND_CONTROL',
      });
    });
  });

  return { nodes, edges };
}

function evaluateGatingStatus({
  principal,
  actionPlan,
  riskAssessment,
  approvalResult,
  approvalRequestRecord,
  planHash,
  workflowId,
  now,
}) {
  const blockedReasons = [];
  const policyDecision = determineApprovalPolicy({ actionPlan, riskAssessment });

  const hasUnconfiguredExternalDelivery = actionPlan.steps.some(
    (s) => s.action === 'deliver_report' && s.inputs.destination !== 'download' && s.inputs.configurationRequired
  );

  if (hasUnconfiguredExternalDelivery) {
    blockedReasons.push('External delivery destination is unconfigured and cannot proceed.');
  }

  const unconfiguredCommTools = actionPlan.steps
    .map((s) => resolveToolForAction(s.action))
    .filter((tool) => tool && tool.category === 'COMMUNICATION' && !tool.configured);

  for (const unconfiguredTool of unconfiguredCommTools) {
    blockedReasons.push(
      `External communication tool "${unconfiguredTool.toolId}" is not configured and cannot proceed.`
    );
  }

  // Case 1: Policy does not require approval
  if (!policyDecision.required && approvalResult?.approvalStatus === 'NOT_REQUIRED') {
    return {
      workflowStatus: blockedReasons.length > 0 ? 'BLOCKED' : 'READY',
      blockedReasons,
      approvalSnapshot: {
        approvalStatus: 'NOT_REQUIRED',
        approvalRequestId: null,
        requiredApproverRole: null,
        expiresAt: null,
      },
    };
  }

  // Case 2: Approval is required — verify concrete persistent record & context match
  const record = approvalRequestRecord || null;
  if (!record) {
    const summaryStatus = approvalResult?.approvalStatus || 'PENDING';
    blockedReasons.push(
      summaryStatus === 'PENDING'
        ? 'Workflow is blocked awaiting required approval.'
        : `Required approval is missing or in "${summaryStatus}" state.`
    );

    const summaryItem = approvalResult?.approvalRequests?.[0] || null;
    return {
      workflowStatus: 'BLOCKED',
      blockedReasons,
      approvalSnapshot: {
        approvalStatus: summaryStatus,
        approvalRequestId: summaryItem?.requestId ?? null,
        requiredApproverRole: summaryItem?.requiredApproverRole ?? policyDecision.requiredApproverRoles,
        expiresAt: summaryItem?.expiresAt ? new Date(summaryItem.expiresAt).toISOString() : null,
      },
    };
  }

  // Context & tamper verification against stored approval record
  if (record.requesterId !== principal.principalId) {
    blockedReasons.push('Approval request belongs to a different requester.');
  }

  if (record.workflowId !== workflowId) {
    blockedReasons.push('Approval request does not match this workflow context.');
  }

  const approvedPlanHash = computeCanonicalHash(record.actionPlan);
  if (approvedPlanHash !== planHash) {
    blockedReasons.push(
      'Action plan was modified after approval; revalidation and a new approval are required.'
    );
  }

  const isExpired =
    record.status === 'EXPIRED' ||
    (record.status === 'PENDING' && new Date(record.expiresAt) <= now);

  const effectiveStatus = isExpired ? 'EXPIRED' : record.status;

  if (effectiveStatus === 'PENDING') {
    blockedReasons.push('Approval request is still PENDING review.');
  } else if (effectiveStatus === 'REJECTED') {
    blockedReasons.push('Approval request was REJECTED.');
  } else if (effectiveStatus === 'EXPIRED') {
    blockedReasons.push('Approval request has EXPIRED.');
  } else if (effectiveStatus !== 'APPROVED') {
    blockedReasons.push(`Approval status "${effectiveStatus}" does not permit execution.`);
  }

  return {
    workflowStatus: blockedReasons.length > 0 ? 'BLOCKED' : 'READY',
    blockedReasons,
    approvalSnapshot: {
      approvalStatus: effectiveStatus,
      approvalRequestId: record.requestId,
      requiredApproverRole: [...record.requiredApproverRole],
      expiresAt: new Date(record.expiresAt).toISOString(),
    },
  };
}

function buildExecutionConfig() {
  return {
    mode: 'DEPENDENCY_BASED',
    maxRetryAttempts: 2,
    retryBackoff: {
      strategy: 'exponential',
      initialDelayMs: 500,
      maxDelayMs: 5000,
    },
    defaultNodeTimeoutMs: 15000,
    failurePolicy: 'STOP_AND_SKIP_DOWNSTREAM',
    skipDownstreamOnFailure: true,
  };
}

/**
 * Deterministically construct, validate, gate, and persist an execution-ready workflow definition
 * without executing any workflow nodes.
 */
export async function buildWorkflow(
  {
    principal,
    actionPlan,
    riskAssessment,
    permissionResult = null,
    approvalResult = null,
    approvalRequestRecord = null,
    browserContext = null,
  },
  options = {}
) {
  const now = options.now instanceof Date ? options.now : new Date();
  const principalCheck = validatePrincipal(principal);
  if (!principalCheck.valid) {
    throw createWorkflowError(
      'Workflow construction failed: authenticated principal is invalid.',
      401,
      'INVALID_PRINCIPAL',
      principalCheck.errors
    );
  }
  const validPrincipal = principalCheck.data;

  const planCheck = validateActionPlan(actionPlan);
  if (!planCheck.valid) {
    throw createWorkflowError(
      'Workflow construction failed: invalid action plan.',
      422,
      'INVALID_ACTION_PLAN',
      planCheck.errors
    );
  }
  const validPlan = planCheck.data;

  const workflowId = deriveWorkflowReference(validPlan, validPrincipal.principalId);
  const sourceActionPlanId = `AP-${computeCanonicalHash(validPlan).slice(0, 12)}`;
  const planHash = computeCanonicalHash(validPlan);

  await recordAuditEvent(
    {
      actorId: validPrincipal.principalId,
      actorRole: validPrincipal.role,
      eventType: 'WORKFLOW_CONSTRUCTION_REQUESTED',
      targetId: workflowId,
      targetType: 'workflow',
      reason: `Workflow construction requested for "${validPlan.entity}" (${validPlan.totalSteps} step(s)).`,
      result: 'SUCCESS',
      metadata: { sourceActionPlanId },
    },
    options
  );

  const riskCheck = validateRiskAssessment(riskAssessment, validPlan);
  if (!riskCheck.valid) {
    await recordAuditEvent(
      {
        actorId: validPrincipal.principalId,
        actorRole: validPrincipal.role,
        eventType: 'WORKFLOW_VALIDATION_FAILED',
        targetId: workflowId,
        targetType: 'workflow',
        reason: 'Workflow construction rejected due to invalid risk assessment.',
        result: 'ERROR',
      },
      options
    );
    throw createWorkflowError(
      'Workflow construction failed: invalid risk assessment.',
      422,
      'INVALID_RISK_ASSESSMENT',
      riskCheck.errors
    );
  }
  const validRisk = riskCheck.data;

  // Always re-verify authorization against server-side policy
  const authz = await authorizeActionPlan(
    { principal: validPrincipal, actionPlan: validPlan, riskAssessment: validRisk, browserContext },
    options
  );

  if (!authz.authorized) {
    await recordAuditEvent(
      {
        actorId: validPrincipal.principalId,
        actorRole: validPrincipal.role,
        eventType: 'WORKFLOW_BLOCKED',
        targetId: workflowId,
        targetType: 'workflow',
        reason: `Workflow construction denied: ${authz.reasons.join(' ')}`,
        result: 'DENIED',
      },
      options
    );
    throw createWorkflowError(
      'Permission denied for one or more workflow actions.',
      403,
      'PERMISSION_DENIED',
      authz.deniedActions
    );
  }

  const { nodes, edges } = mapActionStepsToDag(validPlan);
  const executionConfig = buildExecutionConfig();

  const gating = evaluateGatingStatus({
    principal: validPrincipal,
    actionPlan: validPlan,
    riskAssessment: validRisk,
    approvalResult,
    approvalRequestRecord,
    planHash,
    workflowId,
    now,
  });

  const nodeStatus = gating.workflowStatus === 'READY' ? 'READY' : 'BLOCKED';
  const gatedNodes = nodes.map((n) => ({ ...n, status: nodeStatus }));

  const store = getStore(options);
  const latestExisting = await store.findLatestByWorkflowId(workflowId);

  const structuralCore = {
    sourceActionPlanId,
    planHash,
    nodes: gatedNodes.map(({ status: _s, ...rest }) => rest),
    edges,
    executionConfig,
  };
  const workflowHash = computeCanonicalHash(structuralCore);

  // Enforce immutability & versioning:
  // If a READY immutable workflow already exists and a material change occurs, increment version and require re-approval.
  let workflowVersion = 1;
  let versionCreated = true;

  if (latestExisting) {
    if (
      latestExisting.workflowHash === workflowHash &&
      latestExisting.workflowStatus === gating.workflowStatus &&
      latestExisting.approvalSnapshot?.approvalStatus === gating.approvalSnapshot.approvalStatus
    ) {
      return {
        workflowId: latestExisting.workflowId,
        workflowVersion: latestExisting.workflowVersion,
        workflowStatus: latestExisting.workflowStatus,
        createdAt: new Date(latestExisting.createdAt).toISOString(),
        sourceActionPlanId: latestExisting.sourceActionPlanId,
        planHash: latestExisting.planHash,
        workflowHash: latestExisting.workflowHash,
        requesterId: latestExisting.requesterId,
        requesterRole: latestExisting.requesterRole,
        policyVersion: latestExisting.policyVersion,
        riskAssessment: latestExisting.riskAssessmentSnapshot,
        approval: latestExisting.approvalSnapshot,
        nodes: latestExisting.nodes,
        edges: latestExisting.edges,
        executionConfig: latestExisting.executionConfig,
        blockedReasons: latestExisting.blockedReasons,
        immutable: latestExisting.immutable,
      };
    }

    workflowVersion = latestExisting.workflowVersion + 1;
  }

  const candidateDefinition = {
    workflowId,
    workflowVersion,
    workflowStatus: gating.workflowStatus,
    createdAt: now.toISOString(),
    sourceActionPlanId,
    planHash,
    workflowHash,
    requesterId: validPrincipal.principalId,
    requesterRole: validPrincipal.role,
    policyVersion: WORKFLOW_POLICY_VERSION,
    riskAssessment: {
      overallRiskLevel: validRisk.overallRiskLevel,
      overallRiskScore: validRisk.overallRiskScore,
      assessmentPolicyVersion: validRisk.assessmentPolicyVersion,
    },
    approval: gating.approvalSnapshot,
    nodes: gatedNodes,
    edges,
    executionConfig,
    blockedReasons: gating.blockedReasons,
    immutable: gating.workflowStatus === 'READY',
  };

  const validation = validateWorkflowDefinition(candidateDefinition);
  if (!validation.valid) {
    await recordAuditEvent(
      {
        actorId: validPrincipal.principalId,
        actorRole: validPrincipal.role,
        eventType: 'WORKFLOW_VALIDATION_FAILED',
        targetId: workflowId,
        targetType: 'workflow',
        reason: 'Constructed workflow failed DAG/contract validation.',
        result: 'ERROR',
        metadata: { errorCount: validation.errors.length },
      },
      options
    );
    throw createWorkflowError(
      'Constructed workflow failed DAG and tool-contract validation.',
      422,
      'WORKFLOW_VALIDATION_FAILED',
      validation.errors
    );
  }

  const persisted = await store.create({
    workflowId: validation.data.workflowId,
    workflowVersion: validation.data.workflowVersion,
    workflowStatus: validation.data.workflowStatus,
    sourceActionPlanId: validation.data.sourceActionPlanId,
    planHash: validation.data.planHash,
    workflowHash: validation.data.workflowHash,
    requesterId: validation.data.requesterId,
    requesterRole: validation.data.requesterRole,
    policyVersion: validation.data.policyVersion,
    nodes: validation.data.nodes,
    edges: validation.data.edges,
    executionConfig: validation.data.executionConfig,
    actionPlanSnapshot: validPlan,
    riskAssessmentSnapshot: validation.data.riskAssessment,
    approvalSnapshot: validation.data.approval,
    blockedReasons: validation.data.blockedReasons,
    validationErrors: [],
    immutable: validation.data.immutable,
    createdAt: now,
  });

  if (versionCreated) {
    await recordAuditEvent(
      {
        actorId: validPrincipal.principalId,
        actorRole: validPrincipal.role,
        eventType: 'WORKFLOW_VERSION_CREATED',
        targetId: workflowId,
        targetType: 'workflow',
        reason: `Created workflow "${workflowId}" version ${validation.data.workflowVersion} with status ${validation.data.workflowStatus}.`,
        result: validation.data.workflowStatus === 'READY' ? 'SUCCESS' : 'BLOCKED',
        metadata: { workflowVersion: validation.data.workflowVersion },
      },
      options
    );
  }

  await recordAuditEvent(
    {
      actorId: validPrincipal.principalId,
      actorRole: validPrincipal.role,
      eventType: validation.data.workflowStatus === 'READY' ? 'WORKFLOW_CONSTRUCTED' : 'WORKFLOW_BLOCKED',
      targetId: workflowId,
      targetType: 'workflow',
      reason:
        validation.data.workflowStatus === 'READY'
          ? `Workflow "${workflowId}" v${validation.data.workflowVersion} validated and marked READY (not executed).`
          : `Workflow "${workflowId}" v${validation.data.workflowVersion} is BLOCKED: ${validation.data.blockedReasons.join(' ')}`,
      result: validation.data.workflowStatus === 'READY' ? 'SUCCESS' : 'BLOCKED',
      metadata: {
        workflowVersion: validation.data.workflowVersion,
        nodeCount: validation.data.nodes.length,
        edgeCount: validation.data.edges.length,
      },
    },
    options
  );

  return {
    ...validation.data,
    createdAt: new Date(persisted.createdAt || now).toISOString(),
  };
}

/**
 * Construct or promote a workflow from an existing ApprovalRequest record.
 * Re-checks permissions, approval ownership, expiration, tampering, and destination configuration.
 */
export async function constructWorkflowFromApproval(
  { requestId, principal, actionPlanOverride = null },
  options = {}
) {
  const approvalStore = options.approvalStore;
  const approvalRecord = approvalStore
    ? await approvalStore.findByRequestId(requestId)
    : await ApprovalRequest.findOne({ requestId }).select('-__v').lean();

  if (!approvalRecord) {
    throw createWorkflowError('Approval request not found.', 404, 'APPROVAL_NOT_FOUND');
  }

  if (approvalRecord.requesterId !== principal.principalId && !['ADMIN', 'MANAGER'].includes(principal.role)) {
    throw createWorkflowError('You are not authorised to construct a workflow from this approval request.', 403, 'FORBIDDEN');
  }

  const targetPlan = actionPlanOverride || approvalRecord.actionPlan;
  const targetRisk = actionPlanOverride
    ? assessWorkflowRisk(targetPlan)
    : approvalRecord.riskAssessment;

  return buildWorkflow(
    {
      principal: {
        principalId: approvalRecord.requesterId,
        role: approvalRecord.requesterRole,
      },
      actionPlan: targetPlan,
      riskAssessment: targetRisk,
      approvalRequestRecord: approvalRecord,
    },
    options
  );
}

export async function listWorkflows({ principal, status, skip = 0, limit = 10 }, options = {}) {
  const store = getStore(options);
  const filter = {};
  if (status) filter.workflowStatus = status;
  if (!['ADMIN', 'MANAGER'].includes(principal.role)) {
    filter.requesterId = principal.principalId;
  }

  const { items, total } = await store.list({ filter, skip, limit });
  return {
    items: items.map((w) => ({
      workflowId: w.workflowId,
      workflowVersion: w.workflowVersion,
      workflowStatus: w.workflowStatus,
      sourceActionPlanId: w.sourceActionPlanId,
      requesterId: w.requesterId,
      requesterRole: w.requesterRole,
      riskAssessment: w.riskAssessmentSnapshot,
      approval: w.approvalSnapshot,
      nodeCount: w.nodes?.length ?? 0,
      edgeCount: w.edges?.length ?? 0,
      blockedReasons: w.blockedReasons || [],
      immutable: Boolean(w.immutable),
      createdAt: new Date(w.createdAt).toISOString(),
    })),
    total,
  };
}

export async function getWorkflowById({ workflowId, version = null, principal }, options = {}) {
  const store = getStore(options);
  const record = await store.findByWorkflowId(workflowId, version);
  if (!record) {
    throw createWorkflowError('Workflow not found.', 404, 'WORKFLOW_NOT_FOUND');
  }

  if (record.requesterId !== principal.principalId && !['ADMIN', 'MANAGER'].includes(principal.role)) {
    throw createWorkflowError('You are not authorised to view this workflow.', 403, 'FORBIDDEN');
  }

  return {
    workflowId: record.workflowId,
    workflowVersion: record.workflowVersion,
    workflowStatus: record.workflowStatus,
    createdAt: new Date(record.createdAt).toISOString(),
    sourceActionPlanId: record.sourceActionPlanId,
    planHash: record.planHash,
    workflowHash: record.workflowHash,
    requesterId: record.requesterId,
    requesterRole: record.requesterRole,
    policyVersion: record.policyVersion,
    riskAssessment: record.riskAssessmentSnapshot,
    approval: record.approvalSnapshot,
    nodes: record.nodes,
    edges: record.edges,
    executionConfig: record.executionConfig,
    blockedReasons: record.blockedReasons || [],
    immutable: Boolean(record.immutable),
  };
}
