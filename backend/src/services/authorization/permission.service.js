import crypto from 'node:crypto';
import { validateActionPlan } from '../planner/action-plan.validator.js';
import { validateRiskAssessment } from '../risk/risk.validator.js';
import { SENSITIVITY_RANK } from '../risk/risk-policy.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { PERMISSION_POLICY_VERSION, getRolePolicy } from './permission-policy.js';
import { validateAuthorizationResult, validatePrincipal } from './permission.validator.js';
import { originMatchesPermissions } from '../browser/browser-context.validator.js';

function createAuthzError(message, statusCode = 403, code = 'AUTHORIZATION_FAILED', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function deriveWorkflowReference(actionPlan, principalId) {
  const canonical = JSON.stringify({
    principalId,
    entity: actionPlan.entity,
    steps: actionPlan.steps.map((s) => ({ action: s.action, inputs: s.inputs })),
  });
  const digest = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 12);
  return `WF-${digest}`;
}

function collectReferencedFields(step) {
  if (step.action === 'fetch_data') {
    return (step.inputs.filters || []).map((f) => f.field);
  }
  if ((step.action === 'sort_data' || step.action === 'group_data' || step.action === 'aggregate_data') && step.inputs.field) {
    return [step.inputs.field];
  }
  return [];
}

function evaluateStepPermission({ step, entity, stepRisk, rolePolicy, role, browserContext }) {
  const denialReasons = [];

  if (!rolePolicy.allowedActions.includes(step.action)) {
    denialReasons.push(`Role "${role}" is not permitted to perform action "${step.action}".`);
  }

  const targetEntity = step.action === 'fetch_data' ? step.inputs.entity : entity;
  if (!rolePolicy.allowedEntities.includes(targetEntity)) {
    denialReasons.push(`Role "${role}" is not permitted to access entity "${targetEntity}".`);
  }

  if (
    stepRisk &&
    SENSITIVITY_RANK[stepRisk.dataSensitivity] > SENSITIVITY_RANK[rolePolicy.maxDataSensitivity]
  ) {
    denialReasons.push(
      `Role "${role}" is limited to ${rolePolicy.maxDataSensitivity} data, but step "${step.stepId}" accesses ${stepRisk.dataSensitivity} data.`
    );
  }

  if (rolePolicy.restrictedFields.length > 0) {
    const referencedFields = collectReferencedFields(step);
    const blockedFields = referencedFields.filter((f) => rolePolicy.restrictedFields.includes(f));
    if (blockedFields.length > 0) {
      denialReasons.push(
        `Role "${role}" is restricted from accessing field(s): ${blockedFields.join(', ')}.`
      );
    }
  }

  if (step.action === 'deliver_report') {
    const dest = step.inputs.destination;
    if (!dest || !rolePolicy.allowedDeliveryDestinations.includes(dest)) {
      denialReasons.push(
        `Role "${role}" is not permitted to deliver reports to destination "${dest || 'unspecified'}".`
      );
    }
  }

  if (browserContext) {
    if (step.action === 'open_tab' && !browserContext.grantedPermissions?.allowNewTabs) {
      denialReasons.push('Browser permissions do not permit opening new tabs.');
    }
    if ((step.action === 'navigate' || step.action === 'open_tab') && step.inputs.url) {
      const origins = browserContext.grantedPermissions?.origins || [];
      if (!originMatchesPermissions(step.inputs.url, origins)) {
        denialReasons.push(
          `Browser permissions do not grant access to URL origin "${step.inputs.url}".`
        );
      }
    }
  }

  const allowed = denialReasons.length === 0;
  return {
    stepId: step.stepId,
    action: step.action,
    allowed,
    reasons: allowed
      ? [`Role "${role}" is authorised to perform "${step.action}" on "${targetEntity}".`]
      : denialReasons,
  };
}

/**
 * Evaluate role-based permissions for every step in a validated action plan.
 * Fails closed if identity, action plan, or risk assessment cannot be verified.
 */
export async function authorizeActionPlan(
  { principal, actionPlan, riskAssessment, browserContext = null },
  { auditStore = null } = {}
) {
  const principalCheck = validatePrincipal(principal);
  if (!principalCheck.valid) {
    throw createAuthzError(
      'Authorization failed: authenticated principal is missing or invalid.',
      401,
      'INVALID_PRINCIPAL',
      principalCheck.errors
    );
  }

  const planCheck = validateActionPlan(actionPlan);
  if (!planCheck.valid) {
    throw createAuthzError(
      'Authorization failed: invalid action plan.',
      422,
      'INVALID_ACTION_PLAN',
      planCheck.errors
    );
  }

  const riskCheck = validateRiskAssessment(riskAssessment, planCheck.data);
  if (!riskCheck.valid) {
    throw createAuthzError(
      'Authorization failed: invalid risk assessment.',
      422,
      'INVALID_RISK_ASSESSMENT',
      riskCheck.errors
    );
  }

  const validPrincipal = principalCheck.data;
  const validPlan = planCheck.data;
  const validRisk = riskCheck.data;

  const rolePolicy = getRolePolicy(validPrincipal.role);
  if (!rolePolicy) {
    throw createAuthzError(
      `Authorization failed: no policy configured for role "${validPrincipal.role}".`,
      403,
      'UNKNOWN_ROLE_POLICY'
    );
  }

  const riskByStepId = new Map(validRisk.actionAssessments.map((a) => [a.stepId, a]));

  const actionPermissions = validPlan.steps.map((step) =>
    evaluateStepPermission({
      step,
      entity: validPlan.entity,
      stepRisk: riskByStepId.get(step.stepId),
      rolePolicy,
      role: validPrincipal.role,
      browserContext,
    })
  );

  const deniedActions = actionPermissions
    .filter((item) => !item.allowed)
    .map((item) => ({
      stepId: item.stepId,
      action: item.action,
      reasons: item.reasons,
    }));

  const authorized = deniedActions.length === 0;
  const reasons = authorized
    ? [
        `All ${actionPermissions.length} action(s) authorised for role "${validPrincipal.role}" under policy v${PERMISSION_POLICY_VERSION}.`,
      ]
    : Array.from(new Set(deniedActions.flatMap((d) => d.reasons)));

  const rawResult = {
    authorized,
    principalId: validPrincipal.principalId,
    principalRole: validPrincipal.role,
    actionPermissions,
    deniedActions,
    reasons,
    policyVersion: PERMISSION_POLICY_VERSION,
  };

  const resultValidation = validateAuthorizationResult(rawResult);
  if (!resultValidation.valid) {
    throw createAuthzError(
      'Authorization evaluation produced an invalid output structure.',
      500,
      'INVALID_AUTHORIZATION_RESULT',
      resultValidation.errors
    );
  }

  const workflowId = deriveWorkflowReference(validPlan, validPrincipal.principalId);
  await recordAuditEvent(
    {
      actorId: validPrincipal.principalId,
      actorRole: validPrincipal.role,
      eventType: authorized ? 'PERMISSION_GRANTED' : 'PERMISSION_DENIED',
      targetId: workflowId,
      targetType: 'workflow',
      reason: reasons.join(' '),
      result: authorized ? 'SUCCESS' : 'DENIED',
      metadata: {
        entity: validPlan.entity,
        deniedCount: deniedActions.length,
        overallRiskLevel: validRisk.overallRiskLevel,
      },
    },
    { auditStore }
  );

  return resultValidation.data;
}

export { deriveWorkflowReference };
