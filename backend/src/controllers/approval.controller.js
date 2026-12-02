import { parsePaginationParams } from '../utils/pagination.js';
import { APPROVAL_RECORD_STATUSES } from '../services/approval/approval-policy.js';
import { validateCreateApprovalBody } from '../services/approval/approval.validator.js';
import {
  createApprovalRequestFromPlan,
  decideApprovalRequest,
  getApprovalRequestById,
  listApprovalRequests,
} from '../services/approval/approval.service.js';
import { constructWorkflowFromApproval } from '../services/workflow/workflow-builder.service.js';

function createBadRequestError(message, code = 'INVALID_REQUEST', details = null) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  if (details) error.details = details;
  return error;
}

/**
 * POST /api/approvals
 * Create an approval request for a validated action plan using server-side checks.
 */
export async function createApproval(req, res, next) {
  try {
    const bodyCheck = validateCreateApprovalBody(req.body);
    if (!bodyCheck.valid) {
      throw createBadRequestError(
        'Invalid approval creation payload.',
        'INVALID_APPROVAL_PAYLOAD',
        bodyCheck.errors
      );
    }

    const result = await createApprovalRequestFromPlan({
      principal: req.principal,
      actionPlan: bodyCheck.data.actionPlan,
      expiresInMinutes: bodyCheck.data.expiresInMinutes,
    });

    const statusCode = result.approval.approvalStatus === 'PENDING' ? 201 : 200;
    return res.status(statusCode).json({
      status: 'success',
      message:
        result.approval.approvalStatus === 'PENDING'
          ? 'Approval request created and pending review'
          : 'Approval is not required for this workflow',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/approvals
 * List approval requests visible to the authenticated requester or eligible approver.
 */
export async function listApprovals(req, res, next) {
  try {
    const { page, limit, skip } = parsePaginationParams(req.query);
    const rawStatus = req.query.status;

    let statusFilter = null;
    if (rawStatus !== undefined && rawStatus !== '') {
      const normalized = String(rawStatus).trim().toUpperCase();
      if (!APPROVAL_RECORD_STATUSES.includes(normalized)) {
        throw createBadRequestError(
          `Invalid "status" query parameter. Allowed values: ${APPROVAL_RECORD_STATUSES.join(', ')}.`,
          'INVALID_STATUS_FILTER'
        );
      }
      statusFilter = normalized;
    }

    const { items, total } = await listApprovalRequests({
      principal: req.principal,
      status: statusFilter,
      skip,
      limit,
    });

    const totalPages = Math.ceil(total / limit);

    return res.status(200).json({
      status: 'success',
      data: items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/approvals/:requestId
 * Retrieve approval status and workflow eligibility for a specific request.
 */
export async function getApprovalStatus(req, res, next) {
  try {
    const result = await getApprovalRequestById({
      requestId: req.params.requestId,
      principal: req.principal,
    });

    return res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/approvals/:requestId/approve
 * Approve a pending approval request (enforces separation of duties & approver role).
 */
export async function approveRequest(req, res, next) {
  try {
    const result = await decideApprovalRequest({
      requestId: req.params.requestId,
      approver: req.principal,
      decision: 'approve',
      body: req.body,
    });

    const workflow = await constructWorkflowFromApproval({
      requestId: result.approvalRequest.requestId,
      principal: req.principal,
    });

    return res.status(200).json({
      status: 'success',
      message: 'Approval request approved',
      data: {
        ...result,
        workflow,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/approvals/:requestId/reject
 * Reject a pending approval request with a required rejection comment.
 */
export async function rejectRequest(req, res, next) {
  try {
    const result = await decideApprovalRequest({
      requestId: req.params.requestId,
      approver: req.principal,
      decision: 'reject',
      body: req.body,
    });

    return res.status(200).json({
      status: 'success',
      message: 'Approval request rejected',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}
