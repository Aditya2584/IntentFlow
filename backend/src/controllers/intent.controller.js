import { processIntentCommand } from '../services/intent/intent.service.js';

const MAX_COMMAND_LENGTH = 2000;

function createValidationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

/**
 * POST /api/intent
 * Validate a natural-language command, extract structured intent via Gemini,
 * validate with Zod and semantic rules, and detect ambiguities or unsupported requirements.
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

    const analysis = await processIntentCommand(trimmedCommand);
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

    return res.status(200).json({
      status: 'success',
      message: 'Intent extracted, validated, planned, and risk-assessed successfully',
      data: {
        command: trimmedCommand,
        extractedIntent: analysis.resolvedIntent,
        validation: {
          schemaValid: true,
          semanticValid: true,
        },
        actionPlan: analysis.actionPlan,
        riskAssessment: analysis.riskAssessment,
        receivedAt,
      },
    });
  } catch (error) {
    return next(error);
  }
}
