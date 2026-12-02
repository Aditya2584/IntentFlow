export const DEFAULT_BACKEND_URL = 'http://localhost:5000';
export const DEFAULT_DEV_PRINCIPAL_ID = 'dev-analyst-01';

export const HEALTH_TIMEOUT_MS = 6000;
export const INTENT_TIMEOUT_MS = 25000;

export const STORAGE_KEYS = Object.freeze({
  BACKEND_URL: 'intentflow_backend_url',
  DEV_PRINCIPAL_ID: 'intentflow_dev_principal_id',
});

export const DEV_PRINCIPAL_OPTIONS = Object.freeze([
  { id: 'dev-analyst-01', label: 'Analyst (dev-analyst-01)', role: 'ANALYST' },
  { id: 'dev-manager-01', label: 'Manager (dev-manager-01)', role: 'MANAGER' },
  { id: 'dev-admin-01', label: 'Admin (dev-admin-01)', role: 'ADMIN' },
  { id: 'dev-viewer-01', label: 'Viewer (dev-viewer-01)', role: 'VIEWER' },
  { id: '', label: 'None (Unauthenticated — expect 401)', role: 'NONE' },
]);

export const EXAMPLE_PROMPTS = Object.freeze([
  'Find all failed payments.',
  'Compare this product with the latest iPhone Pro.',
  'Find the top five customers by total spending.',
  "Prepare a report of last month's revenue.",
]);
