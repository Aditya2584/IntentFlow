import { getRolePolicy } from '../authorization/permission-policy.js';
import {
  approvalEvaluationResultSchema,
  approveDecisionBodySchema,
  createApprovalBodySchema,
  rejectDecisionBodySchema,
  requestIdSchema,
} from './approval.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

export function validateRequestId(requestId) {
  const result = requestIdSchema.safeParse(requestId);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}

export function validateCreateApprovalBody(body) {
  const result = createApprovalBodySchema.safeParse(body);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}

export function validateDecisionBody(body, { requireComment = false } = {}) {
  const schema = requireComment ? rejectDecisionBodySchema : approveDecisionBodySchema;
  const payload = body === undefined || body === null ? {} : body;
  const result = schema.safeParse(payload);

  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}

export function validateApprovalEvaluationResult(rawResult) {
  const result = approvalEvaluationResultSchema.safeParse(rawResult);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}

/**
 * Validate state transition, expiration, separation of duties, and approver role eligibility.
 */
export function validateApprovalTransition({ existingRequest, approver, now = new Date() }) {
  if (!existingRequest) {
    return { valid: false, statusCode: 404, code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' };
  }

  if (existingRequest.status === 'PENDING' && new Date(existingRequest.expiresAt) <= now) {
    return {
      valid: false,
      expired: true,
      statusCode: 409,
      code: 'APPROVAL_EXPIRED',
      message: 'Approval request has expired and can no longer be decided.',
    };
  }

  if (existingRequest.requesterId === approver.principalId) {
    return {
      valid: false,
      selfApproval: true,
      statusCode: 403,
      code: 'SELF_APPROVAL_FORBIDDEN',
      message: 'Separation of duties violation: requester cannot approve or reject their own request.',
    };
  }

  const approverPolicy = getRolePolicy(approver.role);
  const overallRiskLevel = existingRequest.riskAssessment?.overallRiskLevel;
  const roleEligible =
    Boolean(approverPolicy?.canApprove) &&
    existingRequest.requiredApproverRole.includes(approver.role) &&
    (!overallRiskLevel || approverPolicy.approvableRiskLevels.includes(overallRiskLevel));

  if (!roleEligible) {
    return {
      valid: false,
      statusCode: 403,
      code: 'APPROVER_NOT_ELIGIBLE',
      message: `Role "${approver.role}" is not eligible to decide this approval request (requires: ${existingRequest.requiredApproverRole.join(' or ')}).`,
    };
  }

  if (existingRequest.status !== 'PENDING') {
    return {
      valid: false,
      statusCode: 409,
      code: 'INVALID_APPROVAL_STATE',
      message: `Approval request is already "${existingRequest.status}" and cannot be modified.`,
    };
  }

  return { valid: true };
}
