import { z } from 'zod';
import { ACTION_TYPES } from '../planner/action-plan.schema.js';
import { DATA_SENSITIVITY_LEVELS, RISK_LEVELS } from './risk-policy.js';

export const actionRiskAssessmentZodSchema = z
  .object({
    stepId: z.string().trim().min(1),
    action: z.enum(ACTION_TYPES),
    riskLevel: z.enum(RISK_LEVELS),
    riskScore: z.number().finite().min(0).max(100),
    dataSensitivity: z.enum(DATA_SENSITIVITY_LEVELS),
    riskFactors: z.array(z.string().trim().min(1)).min(1),
    reasons: z.array(z.string().trim().min(1)).min(1),
    recommendedMitigations: z.array(z.string().trim().min(1)),
  })
  .strict();

export const riskAssessmentZodSchema = z
  .object({
    overallRiskLevel: z.enum(RISK_LEVELS),
    overallRiskScore: z.number().finite().min(0).max(100),
    actionAssessments: z.array(actionRiskAssessmentZodSchema).min(1),
    contributingFactors: z.array(z.string().trim().min(1)).min(1),
    recommendedMitigations: z.array(z.string().trim().min(1)),
    assessmentPolicyVersion: z.string().trim().min(1),
  })
  .strict();
