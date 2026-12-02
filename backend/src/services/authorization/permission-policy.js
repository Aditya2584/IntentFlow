import { ACTION_TYPES } from '../planner/action-plan.schema.js';

export const PERMISSION_POLICY_VERSION = '1.0';

export const ROLES = ['ADMIN', 'MANAGER', 'ANALYST', 'VIEWER'];

/**
 * Configurable Role-Based Access Control (RBAC) policy matrix.
 * Evaluates allowed actions, entities, maximum data sensitivity, delivery destinations,
 * field-level restrictions, and approval eligibility.
 */
export const ROLE_PERMISSION_MATRIX = {
  ADMIN: {
    allowedActions: [...ACTION_TYPES],
    allowedEntities: ['customers', 'orders', 'payments'],
    maxDataSensitivity: 'RESTRICTED',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: true,
    approvableRiskLevels: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
  },
  MANAGER: {
    allowedActions: [...ACTION_TYPES],
    allowedEntities: ['customers', 'orders', 'payments'],
    maxDataSensitivity: 'CONFIDENTIAL',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: true,
    approvableRiskLevels: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
  },
  ANALYST: {
    allowedActions: [
      'fetch_data',
      'sort_data',
      'group_data',
      'aggregate_data',
      'generate_report',
      'format_report',
      'deliver_report',
    ],
    allowedEntities: ['customers', 'orders', 'payments'],
    maxDataSensitivity: 'CONFIDENTIAL',
    allowedDeliveryDestinations: ['download', 'email', 'google_drive', 'slack'],
    restrictedFields: [],
    canApprove: false,
    approvableRiskLevels: [],
  },
  VIEWER: {
    allowedActions: ['fetch_data', 'sort_data'],
    allowedEntities: ['orders', 'payments'],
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
