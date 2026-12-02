import { env } from '../config/env.js';
import { resolveDevPrincipal } from '../config/dev-auth.js';

function createAuthError(message, statusCode = 401, code = 'AUTHENTICATION_REQUIRED') {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function extractDevPrincipalId(req) {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer dev:')) {
    return authHeader.slice('Bearer dev:'.length).trim();
  }

  const devHeader = req.headers?.['x-dev-principal-id'];
  if (typeof devHeader === 'string') {
    return devHeader.trim();
  }

  return null;
}

/**
 * Resolve the authenticated principal from trusted server-side context.
 * Fails closed on missing or unverified identity and never trusts req.body or req.query.
 */
export function authenticatePrincipal(req, res, next) {
  try {
    // Allow an upstream verified authentication middleware (e.g., future JWT verifier)
    if (req.authenticatedPrincipal && req.authenticatedPrincipal.principalId && req.authenticatedPrincipal.role) {
      req.principal = Object.freeze({ ...req.authenticatedPrincipal });
      return next();
    }

    // Fail closed in production because no production identity provider is configured yet
    if (env.nodeEnv === 'production') {
      throw createAuthError(
        'Authentication failed: no production authentication provider is configured.',
        401,
        'PRODUCTION_AUTH_NOT_CONFIGURED'
      );
    }

    const devPrincipalId = extractDevPrincipalId(req);
    if (!devPrincipalId) {
      throw createAuthError(
        'Authentication required. Provide a valid development principal header (Authorization: Bearer dev:<principalId> or x-dev-principal-id).',
        401,
        'AUTHENTICATION_REQUIRED'
      );
    }

    const principal = resolveDevPrincipal(devPrincipalId);
    if (!principal) {
      throw createAuthError(
        'Invalid or unknown authentication principal.',
        401,
        'INVALID_PRINCIPAL'
      );
    }

    req.principal = principal;
    return next();
  } catch (error) {
    return next(error);
  }
}
