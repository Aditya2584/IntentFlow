import { SENSITIVITY_RANK } from '../risk/risk-policy.js';
import { resolveToolForAction } from '../workflow/tool-registry.js';

export const APPROVAL_POLICY_VERSION = '1.0';

export const APPROVAL_STATUSES = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'];

export const APPROVAL_RECORD_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'];

export const APPROVER_ROLES = ['MANAGER', 'ADMIN'];

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Deterministic approval policy evaluator based on risk level, action types,
 * data sensitivity, and external delivery context.
 */
export function determineApprovalPolicy({ actionPlan, riskAssessment }) {
  const reasons = [];
  const overallLevel = riskAssessment.overallRiskLevel;

  const deliverStep = actionPlan.steps.find((s) => s.action === 'deliver_report');
  const reportStep = actionPlan.steps.find((s) => s.action === 'generate_report');
  const fetchStep = actionPlan.steps.find((s) => s.action === 'fetch_data');

  const hasExternalDelivery = Boolean(
    deliverStep && deliverStep.inputs.destination && deliverStep.inputs.destination !== 'download'
  );
  const hasUnconfiguredExternalDelivery = Boolean(
    hasExternalDelivery && deliverStep.inputs.configurationRequired
  );

  const highestSensitivity = riskAssessment.actionAssessments.reduce((highest, current) => {
    return SENSITIVITY_RANK[current.dataSensitivity] > SENSITIVITY_RANK[highest]
      ? current.dataSensitivity
      : highest;
  }, 'PUBLIC');

  const isConfidentialOrHigher =
    SENSITIVITY_RANK[highestSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL;
  const isRestricted = highestSensitivity === 'RESTRICTED';

  const hasUnfilteredCustomerReport = Boolean(
    reportStep &&
      actionPlan.entity === 'customers' &&
      (fetchStep?.inputs?.filters?.length ?? 0) === 0
  );

  let required = false;
  let requiredApproverRoles = [];

  if (overallLevel === 'LOW') {
    reasons.push('LOW risk workflow does not require additional approval under policy.');
  } else if (overallLevel === 'MEDIUM') {
    if (isRestricted) {
      required = true;
      requiredApproverRoles = ['ADMIN'];
      reasons.push('MEDIUM risk workflow accesses RESTRICTED data and requires ADMIN approval.');
    } else if (hasExternalDelivery && isConfidentialOrHigher) {
      required = true;
      requiredApproverRoles = ['MANAGER', 'ADMIN'];
      reasons.push('External delivery of CONFIDENTIAL data requires MANAGER or ADMIN approval.');
    } else if (hasUnfilteredCustomerReport) {
      required = true;
      requiredApproverRoles = ['MANAGER', 'ADMIN'];
      reasons.push('Unfiltered customer contact report generation requires MANAGER or ADMIN approval.');
    } else {
      reasons.push('MEDIUM risk workflow within internal boundary does not require approval.');
    }
  } else if (overallLevel === 'HIGH') {
    if (reportStep || hasExternalDelivery || isConfidentialOrHigher) {
      required = true;
      requiredApproverRoles = isRestricted ? ['ADMIN'] : ['MANAGER', 'ADMIN'];
      reasons.push(
        `HIGH risk workflow (${reportStep ? 'sensitive report generation' : 'sensitive operations'}${
          hasExternalDelivery ? ' and external data sharing' : ''
        }) requires ${requiredApproverRoles.join(' or ')} approval.`
      );
    } else {
      reasons.push('HIGH risk workflow does not trigger sensitive export or external delivery rules.');
    }
  } else if (overallLevel === 'CRITICAL') {
    required = true;
    requiredApproverRoles = isRestricted ? ['ADMIN'] : ['MANAGER', 'ADMIN'];
    reasons.push(
      `CRITICAL risk workflow requires explicit ${requiredApproverRoles.join(' or ')} approval; automatic approval is prohibited.`
    );
  }

  const hasConsequentialStep = actionPlan.steps.some((s) => {
    const tool = resolveToolForAction(s.action);
    return tool?.sideEffectType === 'CONSEQUENTIAL';
  });

  const unconfiguredSteps = actionPlan.steps.filter((s) => {
    const tool = resolveToolForAction(s.action);
    if (s.action === 'deliver_report') {
      return s.inputs.destination !== 'download' && s.inputs.configurationRequired;
    }
    return tool && !tool.configured;
  });

  if (hasConsequentialStep && !required) {
    required = true;
    requiredApproverRoles = isRestricted ? ['ADMIN'] : ['MANAGER', 'ADMIN'];
    reasons.push('Consequential external or interactive action requires explicit approval.');
  }

  if (hasExternalDelivery && isConfidentialOrHigher && !required) {
    required = true;
    requiredApproverRoles = ['MANAGER', 'ADMIN'];
    reasons.push('External delivery of CONFIDENTIAL or RESTRICTED data always requires approval.');
  }

  if (hasUnconfiguredExternalDelivery) {
    reasons.push(
      `Delivery destination "${deliverStep.inputs.destination}" is unconfigured; workflow cannot proceed to delivery until configured.`
    );
  }

  for (const unconfigured of unconfiguredSteps) {
    if (unconfigured.action !== 'deliver_report') {
      const tool = resolveToolForAction(unconfigured.action);
      reasons.push(
        `Tool "${tool?.toolId || unconfigured.action}" is not configured; workflow cannot execute external action until configured.`
      );
    }
  }

  return {
    required,
    requiredApproverRoles,
    hasUnconfiguredExternalDelivery: hasUnconfiguredExternalDelivery || unconfiguredSteps.length > 0,
    reasons,
    policyVersion: APPROVAL_POLICY_VERSION,
  };
}
