import { z } from 'zod';
import { ACTION_TYPES } from '../planner/action-plan.schema.js';
import { ROLES } from '../authorization/permission-policy.js';
import { RISK_LEVELS } from '../risk/risk-policy.js';
import { APPROVAL_STATUSES, APPROVER_ROLES } from '../approval/approval-policy.js';
import { ALLOWED_TOOL_IDS, OUTPUT_DATA_TYPES, SIDE_EFFECT_TYPES, TOOL_CATEGORIES } from './tool-registry.js';

export const WORKFLOW_POLICY_VERSION = '1.0';

export const WORKFLOW_STATUSES = [
  'DRAFT',
  'VALIDATING',
  'BLOCKED',
  'READY',
  'FAILED_VALIDATION',
];

export const WORKFLOW_NODE_STATUSES = ['PENDING', 'BLOCKED', 'READY', 'SKIPPED'];

export const nodeRetryPolicySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(5),
    backoffMs: z.number().int().min(0).max(60000),
    strategy: z.enum(['none', 'fixed', 'exponential']),
  })
  .strict();

export const nodeFailureHandlingSchema = z
  .object({
    onFailure: z.enum(['FAIL_WORKFLOW', 'CONTINUE_ON_ERROR']),
    skipDownstream: z.boolean(),
  })
  .strict();

export const expectedOutputSchema = z
  .object({
    outputType: z.enum(OUTPUT_DATA_TYPES),
    outputFields: z.array(z.string().trim().min(1)).min(1),
  })
  .strict();

export const workflowNodeSchema = z
  .object({
    nodeId: z.string().trim().regex(/^node_\d+_[a-z_]+$/, 'nodeId must follow node_<index>_<action> format'),
    sourceActionStepId: z.string().trim().min(1),
    actionType: z.enum(ACTION_TYPES),
    toolId: z.enum(ALLOWED_TOOL_IDS),
    toolCategory: z.enum(TOOL_CATEGORIES).optional(),
    sideEffectType: z.enum(SIDE_EFFECT_TYPES).optional(),
    description: z.string().trim().min(1),
    inputs: z.record(z.string(), z.unknown()),
    expectedOutput: expectedOutputSchema,
    dependencyRefs: z.array(z.string().trim().min(1)),
    timeoutMs: z.number().int().min(1000).max(300000),
    retryPolicy: nodeRetryPolicySchema,
    failureHandling: nodeFailureHandlingSchema,
    status: z.enum(WORKFLOW_NODE_STATUSES),
  })
  .strict();

export const workflowEdgeSchema = z
  .object({
    edgeId: z.string().trim().min(1),
    sourceNodeId: z.string().trim().min(1),
    targetNodeId: z.string().trim().min(1),
    dependencyType: z.enum(['DATA_AND_CONTROL', 'CONTROL']),
  })
  .strict();

export const workflowExecutionConfigSchema = z
  .object({
    mode: z.enum(['SEQUENTIAL', 'DEPENDENCY_BASED']),
    maxRetryAttempts: z.number().int().min(1).max(5),
    retryBackoff: z
      .object({
        strategy: z.enum(['none', 'fixed', 'exponential']),
        initialDelayMs: z.number().int().min(0),
        maxDelayMs: z.number().int().min(0),
      })
      .strict(),
    defaultNodeTimeoutMs: z.number().int().min(1000).max(300000),
    failurePolicy: z.enum(['STOP_AND_SKIP_DOWNSTREAM', 'HALT_IMMEDIATELY']),
    skipDownstreamOnFailure: z.boolean(),
  })
  .strict();

export const workflowRiskRefSchema = z
  .object({
    overallRiskLevel: z.enum(RISK_LEVELS),
    overallRiskScore: z.number().finite().min(0).max(100),
    assessmentPolicyVersion: z.string().trim().min(1),
  })
  .strict();

export const workflowApprovalRefSchema = z
  .object({
    approvalStatus: z.enum(APPROVAL_STATUSES),
    approvalRequestId: z.string().trim().min(1).nullable(),
    requiredApproverRole: z.array(z.enum(APPROVER_ROLES)).nullable(),
    expiresAt: z.string().trim().min(1).nullable(),
  })
  .strict();

export const workflowDefinitionSchema = z
  .object({
    workflowId: z.string().trim().regex(/^WF-[a-f0-9]+$/, 'workflowId must follow WF-<hash> format'),
    workflowVersion: z.number().int().min(1),
    workflowStatus: z.enum(WORKFLOW_STATUSES),
    createdAt: z.string().trim().min(1),
    sourceActionPlanId: z.string().trim().min(1),
    planHash: z.string().trim().min(1),
    workflowHash: z.string().trim().min(1),
    requesterId: z.string().trim().min(1),
    requesterRole: z.enum(ROLES),
    policyVersion: z.string().trim().min(1),
    riskAssessment: workflowRiskRefSchema,
    approval: workflowApprovalRefSchema,
    nodes: z.array(workflowNodeSchema).min(1),
    edges: z.array(workflowEdgeSchema),
    executionConfig: workflowExecutionConfigSchema,
    blockedReasons: z.array(z.string().trim().min(1)),
    immutable: z.boolean(),
  })
  .strict();
