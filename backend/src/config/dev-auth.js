/**
 * DEVELOPMENT-ONLY IDENTITY DIRECTORY.
 *
 * WARNING: This module is strictly for local development and automated testing.
 * It must NEVER be enabled in production (NODE_ENV === 'production') and must
 * be replaced by a verified identity provider (e.g. JWT / OIDC / session auth)
 * before production deployment.
 */
export const DEV_IDENTITIES = Object.freeze({
  'dev-admin-01': Object.freeze({
    principalId: 'dev-admin-01',
    role: 'ADMIN',
    displayName: 'Dev Administrator',
  }),
  'dev-manager-01': Object.freeze({
    principalId: 'dev-manager-01',
    role: 'MANAGER',
    displayName: 'Dev Manager One',
  }),
  'dev-manager-02': Object.freeze({
    principalId: 'dev-manager-02',
    role: 'MANAGER',
    displayName: 'Dev Manager Two',
  }),
  'dev-analyst-01': Object.freeze({
    principalId: 'dev-analyst-01',
    role: 'ANALYST',
    displayName: 'Dev Analyst',
  }),
  'dev-viewer-01': Object.freeze({
    principalId: 'dev-viewer-01',
    role: 'VIEWER',
    displayName: 'Dev Viewer',
  }),
});

export function resolveDevPrincipal(principalId) {
  if (typeof principalId !== 'string' || !principalId.trim()) {
    return null;
  }

  const actor = DEV_IDENTITIES[principalId.trim()];
  if (!actor) {
    return null;
  }

  return Object.freeze({
    ...actor,
    authMode: 'development_only',
  });
}
