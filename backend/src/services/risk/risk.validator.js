import { riskAssessmentZodSchema } from './risk.schema.js';
import { mapScoreToRiskLevel } from './risk-policy.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

/**
 * Validate a risk assessment against the Zod schema and the source action plan.
 * Rejects malformed, mismatched, duplicate, or incomplete assessments without repairing them.
 */
export function validateRiskAssessment(rawAssessment, actionPlan) {
  const parsed = riskAssessmentZodSchema.safeParse(rawAssessment);

  if (!parsed.success) {
    return {
      valid: false,
      data: null,
      errors: formatZodIssues(parsed.error.issues),
    };
  }

  const assessment = parsed.data;
  const errors = [];

  // Verify step consistency against the action plan when provided
  if (actionPlan && Array.isArray(actionPlan.steps)) {
    const planStepMap = new Map(actionPlan.steps.map((step) => [step.stepId, step]));
    const seenStepIds = new Set();

    assessment.actionAssessments.forEach((item, index) => {
      if (seenStepIds.has(item.stepId)) {
        errors.push({
          path: `actionAssessments.${index}.stepId`,
          code: 'duplicate_step_assessment',
          message: `Duplicate risk assessment for step "${item.stepId}".`,
        });
        return;
      }
      seenStepIds.add(item.stepId);

      const planStep = planStepMap.get(item.stepId);
      if (!planStep) {
        errors.push({
          path: `actionAssessments.${index}.stepId`,
          code: 'unknown_step_assessment',
          message: `Risk assessment references unknown action-plan step "${item.stepId}".`,
        });
      } else if (planStep.action !== item.action) {
        errors.push({
          path: `actionAssessments.${index}.action`,
          code: 'action_mismatch',
          message: `Step "${item.stepId}" has action "${item.action}" in assessment but "${planStep.action}" in action plan.`,
        });
      }
    });

    for (const planStep of actionPlan.steps) {
      if (!seenStepIds.has(planStep.stepId)) {
        errors.push({
          path: 'actionAssessments',
          code: 'missing_step_assessment',
          message: `Missing risk assessment for action-plan step "${planStep.stepId}".`,
        });
      }
    }
  }

  // Ensure individual and overall risk levels match their numeric score bands
  assessment.actionAssessments.forEach((item, index) => {
    const expectedLevel = mapScoreToRiskLevel(item.riskScore);
    if (item.riskLevel !== expectedLevel) {
      errors.push({
        path: `actionAssessments.${index}.riskLevel`,
        code: 'risk_level_score_mismatch',
        message: `Risk level "${item.riskLevel}" does not match riskScore ${item.riskScore} (expected "${expectedLevel}").`,
      });
    }
  });

  const maxStepScore = Math.max(...assessment.actionAssessments.map((item) => item.riskScore));
  if (assessment.overallRiskScore < maxStepScore) {
    errors.push({
      path: 'overallRiskScore',
      code: 'overall_score_understated',
      message: `overallRiskScore (${assessment.overallRiskScore}) cannot be lower than highest step score (${maxStepScore}).`,
    });
  }

  const expectedOverallLevel = mapScoreToRiskLevel(assessment.overallRiskScore);
  if (assessment.overallRiskLevel !== expectedOverallLevel) {
    errors.push({
      path: 'overallRiskLevel',
      code: 'overall_level_score_mismatch',
      message: `overallRiskLevel "${assessment.overallRiskLevel}" does not match overallRiskScore ${assessment.overallRiskScore} (expected "${expectedOverallLevel}").`,
    });
  }

  if (errors.length > 0) {
    return {
      valid: false,
      data: null,
      errors,
    };
  }

  return {
    valid: true,
    data: assessment,
    errors: [],
  };
}
