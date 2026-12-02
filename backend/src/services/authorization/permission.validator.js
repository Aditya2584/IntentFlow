import { authorizationResultSchema, principalSchema } from './permission.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

export function validatePrincipal(principal) {
  const result = principalSchema.safeParse(principal);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}

export function validateAuthorizationResult(rawResult) {
  const result = authorizationResultSchema.safeParse(rawResult);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  return { valid: false, data: null, errors: formatZodIssues(result.error.issues) };
}
