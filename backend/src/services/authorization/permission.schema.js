import { z } from 'zod';
import { ACTION_TYPES } from '../planner/action-plan.schema.js';
import { ROLES } from './permission-policy.js';

export const principalSchema = z
  .object({
    principalId: z.string().trim().min(1),
    role: z.enum(ROLES),
    displayName: z.string().trim().min(1).optional(),
    authMode: z.string().trim().min(1).optional(),
  })
  .strict();

export const actionPermissionItemSchema = z
  .object({
    stepId: z.string().trim().min(1),
    action: z.enum(ACTION_TYPES),
    allowed: z.boolean(),
    reasons: z.array(z.string().trim().min(1)).min(1),
  })
  .strict();

export const authorizationResultSchema = z
  .object({
    authorized: z.boolean(),
    principalId: z.string().trim().min(1),
    principalRole: z.enum(ROLES),
    actionPermissions: z.array(actionPermissionItemSchema).min(1),
    deniedActions: z.array(
      z
        .object({
          stepId: z.string().trim().min(1),
          action: z.enum(ACTION_TYPES),
          reasons: z.array(z.string().trim().min(1)).min(1),
        })
        .strict()
    ),
    reasons: z.array(z.string().trim().min(1)).min(1),
    policyVersion: z.string().trim().min(1),
  })
  .strict();
