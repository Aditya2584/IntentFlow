import { z } from 'zod';
import { actionPlanZodSchema } from '../planner/action-plan.schema.js';
import { riskAssessmentZodSchema } from '../risk/risk.schema.js';
import { ROLES } from '../authorization/permission-policy.js';
import {
  APPROVAL_RECORD_STATUSES,
  APPROVAL_STATUSES,
  APPROVER_ROLES,
} from './approval-policy.js';

export const requestIdSchema = z
  .string()
  .trim()
  .regex(/^APR-[a-zA-Z0-9-]+$/, 'Invalid approval request ID format.');

export const createApprovalBodySchema = z
  .object({
    actionPlan: actionPlanZodSchema,
    riskAssessment: riskAssessmentZodSchema,
    expiresInMinutes: z.number().int().min(1).max(10080).optional(),
  })
  .strict();

export const approveDecisionBodySchema = z
  .object({
    comment: z.string().trim().max(500).optional(),
  })
  .strict();

export const rejectDecisionBodySchema = z
  .object({
    comment: z
      .string()
      .trim()
      .min(3, 'Rejection requires a comment of at least 3 characters.')
      .max(500),
  })
  .strict();

export const approvalRequestSummarySchema = z
  .object({
    requestId: requestIdSchema,
    workflowId: z.string().trim().min(1),
    requesterId: z.string().trim().min(1),
    requesterRole: z.enum(ROLES),
    approverId: z.string().trim().min(1).nullable(),
    approverRole: z.enum(ROLES).nullable(),
    requiredApproverRole: z.array(z.enum(APPROVER_ROLES)).min(1),
    status: z.enum(APPROVAL_RECORD_STATUSES),
    reason: z.string().trim().min(1),
    createdAt: z.string().trim().min(1),
    expiresAt: z.string().trim().min(1),
    decidedAt: z.string().trim().min(1).nullable(),
    decisionComment: z.string().nullable(),
    policyVersion: z.string().trim().min(1),
  })
  .strict();

export const approvalEvaluationResultSchema = z
  .object({
    approvalRequired: z.boolean(),
    approvalStatus: z.enum(APPROVAL_STATUSES),
    approvalRequests: z.array(approvalRequestSummarySchema),
    requiredApproverRole: z.array(z.enum(APPROVER_ROLES)).nullable(),
    reasons: z.array(z.string().trim().min(1)).min(1),
    policyVersion: z.string().trim().min(1),
  })
  .strict();
