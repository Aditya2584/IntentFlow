import { ACTION_TYPES } from '../planner/action-plan.schema.js';

export const PERMISSION_POLICY_VERSION = '1.0';

export const ROLES = ['ADMIN', 'MANAGER', 'ANALYST', 'VIEWER'];

const ALL_ENTITIES = ['customers', 'orders', 'payments', 'browser', 'cross_source', 'none'];

const VIEWER_READ_ONLY_ACTIONS = [
  'fetch_data',
  'sort_data',
  'get_active_tab',
  'list_tabs',
  'get_selected_tabs',
  'get_tabs',
  'search_web',
  'extract_content',
  'read_page',
  'get_page_metadata',
  'get_selected_text',
  'get_multiple_sources',
  'read_multiple_pages',
  'extract_structured_information',
  'compare_sources',
];

const ANALYST_ALLOWED_ACTIONS = [
  'fetch_data',
  'sort_data',
  'group_data',
  'aggregate_data',
  'compare_data',
  'correlate_data',
  'generate_report',
  'format_report',
  'deliver_report',
  'get_active_tab',
  'list_tabs',
  'get_selected_tabs',
  'open_tab',
  'open_url',
  'get_tabs',
  'close_tab',
  'search_web',
  'navigate',
  'extract_content',
  'read_page',
  'filter_page',
  'get_page_metadata',
  'get_selected_text',
  'get_multiple_sources',
  'read_multiple_pages',
  'extract_structured_information',
  'compare_sources',
  'compose_email',
  'send_email',
];

/**
 * Configurable Role-Based Access Control (RBAC) policy matrix
 * spanning backend data, report, browser, and communication tools.
 */
export const ROLE_PERMISSION_MATRIX = {
  ADMIN: {
    allowedActions: [...ACTION_TYPES],
    allowedEntities: ALL_ENTITIES,
    maxDataSensitivity: 'RESTRICTED',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: true,
    approvableRiskLevels: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
  },
  MANAGER: {
    allowedActions: [...ACTION_TYPES],
    allowedEntities: ALL_ENTITIES,
    maxDataSensitivity: 'CONFIDENTIAL',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: true,
    approvableRiskLevels: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
  },
  ANALYST: {
    allowedActions: ANALYST_ALLOWED_ACTIONS,
    allowedEntities: ALL_ENTITIES,
    maxDataSensitivity: 'CONFIDENTIAL',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: false,
    approvableRiskLevels: [],
  },
  VIEWER: {
    allowedActions: VIEWER_READ_ONLY_ACTIONS,
    allowedEntities: ['orders', 'payments', 'browser', 'none'],
    maxDataSensitivity: 'CONFIDENTIAL',
    allowedDeliveryDestinations: [],
    restrictedFields: ['email', 'name'],
    canApprove: false,
    approvableRiskLevels: [],
  },
};

export function getRolePolicy(role) {
  return ROLE_PERMISSION_MATRIX[role] || null;
}
