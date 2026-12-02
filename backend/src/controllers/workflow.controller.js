import { parsePaginationParams } from '../utils/pagination.js';
import { validateRequestId } from '../services/approval/approval.validator.js';
import { WORKFLOW_STATUSES } from '../services/workflow/workflow.schema.js';
import {
  constructWorkflowFromApproval,
  getWorkflowById,
  listWorkflows,
} from '../services/workflow/workflow-builder.service.js';

function createBadRequestError(message, code = 'INVALID_REQUEST', details = null) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  if (details) error.details = details;
  return error;
}

/**
 * GET /api/workflows
 * List constructed workflows visible to the authenticated requester or eligible approver.
 */
export async function getWorkflows(req, res, next) {
  try {
    const { page, limit, skip } = parsePaginationParams(req.query);
    const rawStatus = req.query.status;

    let statusFilter = null;
    if (rawStatus !== undefined && rawStatus !== '') {
      const normalized = String(rawStatus).trim().toUpperCase();
      if (!WORKFLOW_STATUSES.includes(normalized)) {
        throw createBadRequestError(
          `Invalid "status" query parameter. Allowed values: ${WORKFLOW_STATUSES.join(', ')}.`,
          'INVALID_WORKFLOW_STATUS'
        );
      }
      statusFilter = normalized;
    }

    const { items, total } = await listWorkflows({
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
 * GET /api/workflows/:workflowId
 * Retrieve a specific workflow definition (optional ?version=N query parameter).
 */
export async function getWorkflow(req, res, next) {
  try {
    const workflowId = String(req.params.workflowId || '').trim();
    if (!/^WF-[a-f0-9]+$/.test(workflowId)) {
      throw createBadRequestError('Invalid workflowId format.', 'INVALID_WORKFLOW_ID');
    }

    let version = null;
    if (req.query.version !== undefined && req.query.version !== '') {
      const parsedVersion = Number(req.query.version);
      if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
        throw createBadRequestError('Query parameter "version" must be a positive integer.', 'INVALID_VERSION');
      }
      version = parsedVersion;
    }

    const workflow = await getWorkflowById({
      workflowId,
      version,
      principal: req.principal,
    });

    return res.status(200).json({
      status: 'success',
      data: { workflow },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/workflows/from-approval/:requestId
 * Construct or promote a workflow definition from an existing approval request (never executes it).
 */
export async function constructFromApproval(req, res, next) {
  try {
    const idCheck = validateRequestId(req.params.requestId);
    if (!idCheck.valid) {
      throw createBadRequestError('Invalid approval request ID.', 'INVALID_REQUEST_ID', idCheck.errors);
    }

    const workflow = await constructWorkflowFromApproval({
      requestId: idCheck.data,
      principal: req.principal,
    });

    return res.status(200).json({
      status: workflow.workflowStatus === 'READY' ? 'success' : 'blocked',
      message:
        workflow.workflowStatus === 'READY'
          ? 'Workflow constructed and ready for execution (not executed)'
          : 'Workflow constructed in BLOCKED state',
      data: { workflow },
    });
  } catch (error) {
    return next(error);
  }
}
