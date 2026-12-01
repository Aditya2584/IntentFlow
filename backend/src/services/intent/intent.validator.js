import { intentZodSchema } from './intent.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

/**
 * Validate raw Gemini structured intent JSON using Zod without mutating or repairing invalid data.
 */
export function validateIntentStructure(rawIntent) {
  const result = intentZodSchema.safeParse(rawIntent);

  if (result.success) {
    return {
      valid: true,
      data: result.data,
      errors: [],
    };
  }

  return {
    valid: false,
    data: null,
    errors: formatZodIssues(result.error.issues),
  };
}
