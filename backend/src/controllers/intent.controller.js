import { processIntentCommand } from '../services/intent/intent.service.js';
import { validateBrowserContext } from '../services/browser/browser-context.validator.js';
import { cancelWorkflowExecution } from '../services/execution/workflow-executor.service.js';

const MAX_COMMAND_LENGTH = 2000;

function createValidationError(message, code = 'INVALID_REQUEST', details = null) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  if (details) error.details = details;
  return error;
}

/**
 * POST /api/intent
 * Validate a natural-language command, extract structured intent via Gemini,
 * validate with Zod and semantic rules, detect ambiguities, plan actions,
 * assess risk, and evaluate permissions and approval requirements.
 */
export async function receiveIntent(req, res, next) {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw createValidationError('Request body must be a valid JSON object.');
    }

    const { command } = req.body;

    if (command === undefined || command === null) {
      throw createValidationError('Field "command" is required.');
    }

    if (typeof command !== 'string') {
      throw createValidationError('Field "command" must be a string.');
    }

    const trimmedCommand = command.trim();

    if (trimmedCommand.length === 0) {
      throw createValidationError('Field "command" must not be empty or contain only whitespace.');
    }

    if (trimmedCommand.length > MAX_COMMAND_LENGTH) {
      throw createValidationError(`Field "command" must not exceed ${MAX_COMMAND_LENGTH} characters.`);
    }

    const browserCheck = validateBrowserContext(req.body.browserContext);
    if (!browserCheck.valid) {
      throw createValidationError(
        'Invalid browserContext payload.',
        'INVALID_BROWSER_CONTEXT',
        browserCheck.errors
      );
    }

    const analysis = await processIntentCommand(trimmedCommand, req.principal, {
      browserContext: browserCheck.data,
      browserContextSummary: browserCheck.untrustedSummary,
    });
    const receivedAt = new Date().toISOString();

    if (analysis.outcome === 'clarification_required') {
      return res.status(200).json({
        status: 'clarification_required',
        message: 'Clarification is required before proceeding',
        data: {
          command: trimmedCommand,
          clarificationNeeded: true,
          clarificationQuestion: analysis.clarificationQuestion,
          reasons: analysis.reasons,
          unsupportedRequirements: analysis.unsupportedRequirements,
          extractedIntent: analysis.resolvedIntent,
          receivedAt,
        },
      });
    }

    if (analysis.outcome === 'unsupported') {
      return res.status(200).json({
        status: 'unsupported',
        message: 'The request includes requirements that are not currently supported.',
        data: {
          command: trimmedCommand,
          unsupportedRequirements: analysis.unsupportedRequirements,
          extractedIntent: analysis.resolvedIntent,
          receivedAt,
        },
      });
    }

    if (analysis.outcome === 'denied') {
      return res.status(403).json({
        status: 'denied',
        message: 'Permission denied for one or more planned actions.',
        data: {
          command: trimmedCommand,
          extractedIntent: analysis.resolvedIntent,
          validation: {
            schemaValid: true,
            semanticValid: true,
          },
          actionPlan: analysis.actionPlan,
          riskAssessment: analysis.riskAssessment,
          authorization: analysis.authorization,
          eligibleForExecution: false,
          receivedAt,
        },
      });
    }

    const isPendingApproval = analysis.approval.approvalStatus === 'PENDING';
    const isBlocked = analysis.workflow?.workflowStatus === 'BLOCKED';
    const isExecutedCompleted = analysis.execution?.executionStatus === 'COMPLETED';
    const isExecutionFailed = analysis.execution?.executionStatus === 'FAILED';

    return res.status(200).json({
      status: isPendingApproval ? 'approval_required' : isBlocked ? 'blocked' : 'success',
      message: isPendingApproval
        ? 'Approval is required before this workflow can proceed'
        : isBlocked
          ? 'Workflow constructed in BLOCKED state'
          : isExecutedCompleted
            ? 'Read-only browser workflow executed and final response generated'
            : isExecutionFailed
              ? 'Read-only browser workflow execution failed'
              : 'Intent extracted, validated, planned, risk-assessed, authorised, and workflow constructed',
      data: {
        command: trimmedCommand,
        extractedIntent: analysis.resolvedIntent,
        validation: {
          schemaValid: true,
          semanticValid: true,
        },
        actionPlan: analysis.actionPlan,
        riskAssessment: analysis.riskAssessment,
        authorization: analysis.authorization,
        approval: analysis.approval,
        workflow: analysis.workflow,
        eligibleForExecution: analysis.eligibleForExecution,
        execution: analysis.execution || null,
        finalResponse: analysis.finalResponse || null,
        receivedAt,
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function cancelIntentExecution(req, res) {
  const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId.trim() : '';
  if (!executionId) {
    return res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      message: 'executionId is required to cancel a running workflow.',
    });
  }
  const result = cancelWorkflowExecution(executionId);
  return res.status(200).json({
    status: result.cancelled ? 'cancelled' : 'not_running',
    message: result.cancelled
      ? 'Workflow execution cancellation requested.'
      : result.reason,
    data: result,
  });
}
