import { extractIntent } from '../services/intent/intent.service.js';

const MAX_COMMAND_LENGTH = 2000;

function createValidationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

/**
 * POST /api/intent
 * Validate a natural-language command and extract its structured intent via Gemini.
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

    const extractedIntent = await extractIntent(trimmedCommand);

    res.status(200).json({
      status: 'success',
      message: 'Intent extracted successfully',
      data: {
        command: trimmedCommand,
        extractedIntent,
        receivedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
}
