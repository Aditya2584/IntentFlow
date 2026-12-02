import { validateActionPlan } from '../planner/action-plan.validator.js';
import { resolveToolForAction } from '../workflow/tool-registry.js';
import {
  ASSESSMENT_POLICY_VERSION,
  DATA_CLASSIFICATION_POLICY,
  DELIVERY_DESTINATION_POLICY,
  MITIGATION_CATALOGUE,
  SENSITIVITY_RANK,
  SENSITIVITY_SCORE_WEIGHTS,
  getFieldClassification,
  mapScoreToRiskLevel,
  maxSensitivity,
} from './risk-policy.js';
import { validateRiskAssessment } from './risk.validator.js';

const BULK_EXPORT_FORMATS = new Set(['csv', 'xlsx', 'json']);

function createRiskError(message, statusCode = 422, code = 'RISK_ASSESSMENT_REJECTED', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function clampScore(score) {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function uniqueList(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

function computeWorkflowDataContext(actionPlan) {
  const entity = actionPlan.entity;
  const entityPolicy = DATA_CLASSIFICATION_POLICY[entity];
  const fetchSteps = actionPlan.steps.filter((s) => s.action === 'fetch_data');
  const filters = fetchSteps.flatMap((s) => s.inputs?.filters || []);

  let highestSensitivity = entityPolicy?.entityBaselineSensitivity || 'INTERNAL';

  for (const fetchStep of fetchSteps) {
    const fetchEntityPolicy = DATA_CLASSIFICATION_POLICY[fetchStep.inputs.entity];
    if (fetchEntityPolicy) {
      highestSensitivity = maxSensitivity(highestSensitivity, fetchEntityPolicy.entityBaselineSensitivity);
    }
    for (const filter of fetchStep.inputs.filters || []) {
      const fieldClass = getFieldClassification(fetchStep.inputs.entity, filter.field);
      highestSensitivity = maxSensitivity(highestSensitivity, fieldClass.sensitivity);
    }
  }

  for (const step of actionPlan.steps) {
    if ((step.action === 'sort_data' || step.action === 'group_data' || step.action === 'aggregate_data') && step.inputs.field) {
      const fieldClass = getFieldClassification(entity, step.inputs.field);
      highestSensitivity = maxSensitivity(highestSensitivity, fieldClass.sensitivity);
    }
  }

  const hasAggregation = actionPlan.steps.some((s) => s.action === 'aggregate_data');
  const hasReportGeneration = actionPlan.steps.some((s) => s.action === 'generate_report');
  const deliverStep = actionPlan.steps.find((s) => s.action === 'deliver_report');
  const hasConsequentialCommunication = actionPlan.steps.some((s) => {
    const tool = resolveToolForAction(s.action);
    return tool?.category === 'COMMUNICATION' && tool?.sideEffectType === 'CONSEQUENTIAL';
  });

  return {
    entity,
    entityPolicy,
    filters,
    isUnfiltered: fetchSteps.length > 0 && filters.length === 0,
    highestSensitivity,
    hasAggregation,
    hasReportGeneration,
    hasExternalDelivery: Boolean(
      (deliverStep &&
        DELIVERY_DESTINATION_POLICY[deliverStep.inputs.destination || 'other']?.boundary !== 'internal_session') ||
        hasConsequentialCommunication
    ),
  };
}

function assessFetchData(step, context) {
  const { entity, filters } = step.inputs;
  const entityPolicy = DATA_CLASSIFICATION_POLICY[entity];
  const baselineSensitivity = entityPolicy?.entityBaselineSensitivity || 'CONFIDENTIAL';

  let effectiveSensitivity = baselineSensitivity;
  let score = 10 + (SENSITIVITY_SCORE_WEIGHTS[baselineSensitivity] ?? 25);

  const riskFactors = [
    `entity_sensitivity:${baselineSensitivity.toLowerCase()}`,
    'read_data_retrieval',
  ];
  const reasons = [
    `Retrieving "${entity}" records classified as ${baselineSensitivity} (${entityPolicy?.baselineReason || 'contains sensitive business records'}).`,
  ];
  const mitigations = [MITIGATION_CATALOGUE.RESTRICT_ACCESS];

  if (filters.length === 0) {
    score += 12;
    riskFactors.push('unfiltered_broad_scope');
    reasons.push('No filter conditions were specified, resulting in broad full-collection retrieval.');
    mitigations.push(MITIGATION_CATALOGUE.APPLY_FILTERS);
  } else if (filters.length === 1) {
    score += 4;
    riskFactors.push('filtered_subset_scope');
    reasons.push('Query scope is narrowed by 1 filter condition.');
  } else {
    riskFactors.push('narrowly_filtered_scope');
    reasons.push(`Query scope is narrowed by ${filters.length} filter conditions.`);
  }

  let touchesSensitiveField = false;
  for (const filter of filters) {
    const fieldClass = getFieldClassification(entity, filter.field);
    effectiveSensitivity = maxSensitivity(effectiveSensitivity, fieldClass.sensitivity);
    if (SENSITIVITY_RANK[fieldClass.sensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
      touchesSensitiveField = true;
    }
  }

  if (touchesSensitiveField) {
    score += 5;
    riskFactors.push('sensitive_filter_criteria');
    reasons.push('Filter criteria directly reference confidential financial or customer-identifying fields.');
  }

  if (entity === 'customers' || SENSITIVITY_RANK[effectiveSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
    mitigations.push(MITIGATION_CATALOGUE.MASK_CUSTOMER_INFO);
  }

  const finalScore = clampScore(score);
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(finalScore),
    riskScore: finalScore,
    dataSensitivity: effectiveSensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons: uniqueList(reasons),
    recommendedMitigations: uniqueList(mitigations),
  };
}

function assessGroupOrSortData(step, context) {
  const { field } = step.inputs;
  const fieldClass = getFieldClassification(context.entity, field);
  const fieldSensitivity = fieldClass.sensitivity;

  const weightMap = { PUBLIC: 0, INTERNAL: 10, CONFIDENTIAL: 24, RESTRICTED: 40 };
  let score = 8 + (weightMap[fieldSensitivity] ?? 24);

  const riskFactors = [
    `${step.action}_operation`,
    `field_sensitivity:${fieldSensitivity.toLowerCase()}`,
  ];
  const reasons = [
    `Operation ${step.action} uses field "${field}" (${fieldSensitivity}: ${fieldClass.reason})`,
  ];
  const mitigations = [MITIGATION_CATALOGUE.RESTRICT_ACCESS];

  if (SENSITIVITY_RANK[fieldSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
    score += 5;
    riskFactors.push('sensitive_field_exposure');
    reasons.push(`Organizing records by "${field}" directly exposes confidential values in output structure.`);
    mitigations.push(MITIGATION_CATALOGUE.MASK_CUSTOMER_INFO);
  }

  const finalScore = clampScore(score);
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(finalScore),
    riskScore: finalScore,
    dataSensitivity: fieldSensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons: uniqueList(reasons),
    recommendedMitigations: uniqueList(mitigations),
  };
}

function assessAggregateData(step, context) {
  const { function: aggFn, field } = step.inputs;
  const fieldClass = field
    ? getFieldClassification(context.entity, field)
    : { sensitivity: 'INTERNAL', reason: 'Row-count aggregation without exposing a specific sensitive field.' };

  const sensitivity = fieldClass.sensitivity;
  const weightMap = { PUBLIC: 0, INTERNAL: 10, CONFIDENTIAL: 22, RESTRICTED: 38 };
  const fnPoints = aggFn === 'count' ? 2 : aggFn === 'min' || aggFn === 'max' ? 12 : 8;

  const score = clampScore(8 + (weightMap[sensitivity] ?? 22) + fnPoints);

  const riskFactors = [
    `aggregation:${aggFn}`,
    `field_sensitivity:${sensitivity.toLowerCase()}`,
  ];
  const reasons = [
    `Computing ${aggFn}${field ? ` on "${field}"` : ''} (${sensitivity}: ${fieldClass.reason})`,
  ];
  const mitigations = [MITIGATION_CATALOGUE.RESTRICT_ACCESS];

  if (SENSITIVITY_RANK[sensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
    riskFactors.push('financial_or_customer_aggregation');
    reasons.push('Aggregated output summarizes confidential financial or customer metrics.');
    mitigations.push(MITIGATION_CATALOGUE.MINIMISE_FIELDS);
  }

  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(score),
    riskScore: score,
    dataSensitivity: sensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons: uniqueList(reasons),
    recommendedMitigations: uniqueList(mitigations),
  };
}

function assessGenerateReport(step, context) {
  const { format } = step.inputs;
  const sourceSensitivity = context.highestSensitivity;
  const isBulk = Boolean(format && BULK_EXPORT_FORMATS.has(format));

  const rawWeight = { PUBLIC: 0, INTERNAL: 14, CONFIDENTIAL: 30, RESTRICTED: 45 };
  const aggregatedWeight = { PUBLIC: 0, INTERNAL: 10, CONFIDENTIAL: 18, RESTRICTED: 32 };
  const dataWeight = context.hasAggregation
    ? aggregatedWeight[sourceSensitivity]
    : rawWeight[sourceSensitivity];

  let score = 15 + (dataWeight ?? 30) + (isBulk ? 10 : 6);

  const riskFactors = [
    'portable_report_artifact',
    `source_sensitivity:${sourceSensitivity.toLowerCase()}`,
    isBulk ? 'bulk_structured_export' : 'presentation_report_export',
  ];
  const reasons = [
    `Generating a ${format ? format.toUpperCase() : 'portable'} report from ${
      context.hasAggregation ? 'aggregated' : 'record-level'
    } "${context.entity}" data (${sourceSensitivity}).`,
  ];
  const mitigations = [
    MITIGATION_CATALOGUE.RESTRICT_ACCESS,
    MITIGATION_CATALOGUE.MINIMISE_FIELDS,
  ];

  if (context.entity === 'customers' && !context.hasAggregation) {
    if (context.isUnfiltered) {
      score += 5;
      riskFactors.push('unfiltered_customer_pii_export');
      reasons.push('Unfiltered customer export includes personal identity and contact information.');
      mitigations.push(MITIGATION_CATALOGUE.APPLY_FILTERS);
    }
    mitigations.push(MITIGATION_CATALOGUE.MASK_CUSTOMER_INFO);
  } else if (SENSITIVITY_RANK[sourceSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
    mitigations.push(MITIGATION_CATALOGUE.MASK_CUSTOMER_INFO);
  }

  const finalScore = clampScore(score);
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(finalScore),
    riskScore: finalScore,
    dataSensitivity: sourceSensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons: uniqueList(reasons),
    recommendedMitigations: uniqueList(mitigations),
  };
}

function assessFormatReport(step, context) {
  const { format, formatting } = step.inputs;
  const sourceSensitivity = context.highestSensitivity;
  const effectiveFormat = formatting?.output_format || format;
  const hasStyling = Boolean(formatting?.title_text || formatting?.title_color || formatting?.text_color);
  const convertsToBulk = Boolean(effectiveFormat && BULK_EXPORT_FORMATS.has(effectiveFormat));

  const sensitivityWeight = { PUBLIC: 0, INTERNAL: 3, CONFIDENTIAL: 8, RESTRICTED: 15 };
  const score = clampScore(
    5 + (hasStyling ? 3 : 0) + (convertsToBulk ? 5 : 0) + (sensitivityWeight[sourceSensitivity] ?? 8)
  );

  const riskFactors = ['non_destructive_formatting'];
  if (hasStyling) riskFactors.push('cosmetic_presentation_formatting');
  if (convertsToBulk) riskFactors.push('structured_output_format');

  const reasons = [
    `Formatting is non-destructive and adjusts report presentation for ${sourceSensitivity} "${context.entity}" data.`,
  ];

  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(score),
    riskScore: score,
    dataSensitivity: sourceSensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons,
    recommendedMitigations: [MITIGATION_CATALOGUE.MINIMISE_FIELDS],
  };
}

function assessDeliverReport(step, context) {
  const { destination, recipient, destinationLabel, configurationRequired } = step.inputs;
  const destKey = destination || 'other';
  const destPolicy = DELIVERY_DESTINATION_POLICY[destKey] || DELIVERY_DESTINATION_POLICY.other;
  const sourceSensitivity = context.highestSensitivity;

  const isInternalSession = destPolicy.boundary === 'internal_session';
  const externalSensitivityWeights = { PUBLIC: 0, INTERNAL: 15, CONFIDENTIAL: 30, RESTRICTED: 45 };
  const sessionSensitivityWeights = { PUBLIC: 0, INTERNAL: 6, CONFIDENTIAL: 15, RESTRICTED: 25 };

  let score =
    destPolicy.baseScore +
    (isInternalSession
      ? sessionSensitivityWeights[sourceSensitivity]
      : externalSensitivityWeights[sourceSensitivity]);

  const riskFactors = [
    `delivery_destination:${destKey}`,
    `boundary:${destPolicy.boundary}`,
    `source_sensitivity:${sourceSensitivity.toLowerCase()}`,
  ];

  const targetDesc = recipient
    ? `recipient "${recipient}"`
    : destinationLabel
      ? `label "${destinationLabel}" (no verified address)`
      : 'unspecified recipient';

  const reasons = [
    `Delivery via "${destKey}" targeting ${targetDesc} (${destPolicy.description}) with ${sourceSensitivity} "${context.entity}" data.`,
  ];
  const mitigations = [];

  if (!isInternalSession) {
    mitigations.push(
      MITIGATION_CATALOGUE.VERIFY_RECIPIENT,
      MITIGATION_CATALOGUE.REQUIRE_APPROVAL_EXTERNAL,
      MITIGATION_CATALOGUE.PREFER_INTERNAL_DESTINATION,
      MITIGATION_CATALOGUE.MINIMISE_FIELDS
    );

    if (SENSITIVITY_RANK[sourceSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL) {
      mitigations.push(MITIGATION_CATALOGUE.MASK_CUSTOMER_INFO);
    }

    if (configurationRequired) {
      score += 10;
      riskFactors.push('unconfigured_external_destination');
      reasons.push(`Destination "${destKey}" is not yet configured or verified.`);
      mitigations.push(MITIGATION_CATALOGUE.CONFIGURE_DESTINATION);
    }

    if (!recipient) {
      score += 15;
      riskFactors.push('missing_recipient_identity');
      reasons.push('Concrete recipient identifier is missing, increasing misdelivery risk.');
    }
  } else {
    mitigations.push(MITIGATION_CATALOGUE.RESTRICT_ACCESS, MITIGATION_CATALOGUE.MINIMISE_FIELDS);
  }

  const finalScore = clampScore(score);
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(finalScore),
    riskScore: finalScore,
    dataSensitivity: sourceSensitivity,
    riskFactors: uniqueList(riskFactors),
    reasons: uniqueList(reasons),
    recommendedMitigations: uniqueList(mitigations),
  };
}

function assessBrowserOrAnalysisAction(step, context) {
  const tool = resolveToolForAction(step.action);
  const sideEffect = tool?.sideEffectType || 'READ_ONLY';

  if (sideEffect === 'CONSEQUENTIAL') {
    const score = 68;
    return {
      stepId: step.stepId,
      action: step.action,
      riskLevel: mapScoreToRiskLevel(score),
      riskScore: score,
      dataSensitivity: context.highestSensitivity,
      riskFactors: ['consequential_browser_interaction', 'external_state_mutation'],
      reasons: [`Action "${step.action}" performs a consequential webpage interaction that may modify external state.`],
      recommendedMitigations: [
        MITIGATION_CATALOGUE.REQUIRE_APPROVAL_EXTERNAL,
        MITIGATION_CATALOGUE.RESTRICT_ACCESS,
      ],
    };
  }

  if (sideEffect === 'REVERSIBLE') {
    const score = step.action === 'navigate' ? 26 : 16;
    return {
      stepId: step.stepId,
      action: step.action,
      riskLevel: mapScoreToRiskLevel(score),
      riskScore: score,
      dataSensitivity: 'INTERNAL',
      riskFactors: ['reversible_browser_operation', `tool:${tool?.toolId || step.action}`],
      reasons: [`Reversible browser operation "${step.action}" (${tool?.description || ''}).`],
      recommendedMitigations: [MITIGATION_CATALOGUE.RESTRICT_ACCESS],
    };
  }

  const score = step.action === 'correlate_data' ? 28 : 14;
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(score),
    riskScore: score,
    dataSensitivity: step.action === 'correlate_data' ? context.highestSensitivity : 'INTERNAL',
    riskFactors: ['read_only_operation', `tool:${tool?.toolId || step.action}`],
    reasons: [`Read-only operation "${step.action}" operates within permitted context without external side effects.`],
    recommendedMitigations: [MITIGATION_CATALOGUE.RESTRICT_ACCESS],
  };
}

function assessCommunicationAction(step, context) {
  const tool = resolveToolForAction(step.action);
  const sensitivity = context.highestSensitivity;
  const externalWeight = { PUBLIC: 0, INTERNAL: 15, CONFIDENTIAL: 30, RESTRICTED: 45 };

  if (step.action === 'compose_email') {
    const score = clampScore(18 + (sensitivity === 'CONFIDENTIAL' ? 12 : sensitivity === 'RESTRICTED' ? 24 : 5));
    return {
      stepId: step.stepId,
      action: step.action,
      riskLevel: mapScoreToRiskLevel(score),
      riskScore: score,
      dataSensitivity: sensitivity,
      riskFactors: ['communication_draft_only', 'reversible_operation'],
      reasons: [`Composing an email draft targeting "${step.inputs.recipient}" without transmitting externally.`],
      recommendedMitigations: [MITIGATION_CATALOGUE.VERIFY_RECIPIENT, MITIGATION_CATALOGUE.MINIMISE_FIELDS],
    };
  }

  const score = clampScore(35 + (externalWeight[sensitivity] ?? 15) + (step.inputs.providerConfigured ? 0 : 10));
  return {
    stepId: step.stepId,
    action: step.action,
    riskLevel: mapScoreToRiskLevel(score),
    riskScore: score,
    dataSensitivity: sensitivity,
    riskFactors: [
      `consequential_communication:${tool?.toolId || step.action}`,
      'boundary:external',
      ...(step.inputs.providerConfigured ? [] : ['unconfigured_communication_provider']),
    ],
    reasons: [
      `Consequential external communication via "${tool?.toolId || step.action}" leaves the application boundary and requires explicit confirmation.`,
      ...(!step.inputs.providerConfigured ? ['No authorized communication provider is configured.'] : []),
    ],
    recommendedMitigations: [
      MITIGATION_CATALOGUE.VERIFY_RECIPIENT,
      MITIGATION_CATALOGUE.REQUIRE_APPROVAL_EXTERNAL,
      MITIGATION_CATALOGUE.CONFIGURE_DESTINATION,
    ],
  };
}

function assessSingleAction(step, context) {
  switch (step.action) {
    case 'fetch_data':
      return assessFetchData(step, context);
    case 'sort_data':
    case 'group_data':
      return assessGroupOrSortData(step, context);
    case 'aggregate_data':
      return assessAggregateData(step, context);
    case 'generate_report':
      return assessGenerateReport(step, context);
    case 'format_report':
      return assessFormatReport(step, context);
    case 'deliver_report':
      return assessDeliverReport(step, context);
    case 'compare_data':
    case 'correlate_data':
    case 'get_active_tab':
    case 'list_tabs':
    case 'get_selected_tabs':
    case 'open_tab':
    case 'open_url':
    case 'get_tabs':
    case 'close_tab':
    case 'search_web':
    case 'navigate':
    case 'extract_content':
    case 'read_page':
    case 'click_element':
    case 'filter_page':
    case 'get_page_metadata':
    case 'get_selected_text':
    case 'get_multiple_sources':
    case 'read_multiple_pages':
    case 'extract_structured_information':
    case 'compare_sources':
      return assessBrowserOrAnalysisAction(step, context);
    case 'compose_email':
    case 'send_email':
    case 'send_slack_message':
    case 'upload_drive_file':
    case 'create_calendar_event':
      return assessCommunicationAction(step, context);
    default:
      throw createRiskError(`Unsupported action "${step.action}" encountered during risk assessment.`, 422);
  }
}

/**
 * Aggregate individual step assessments into an overall workflow risk score and level.
 *
 * Aggregation policy:
 * Rather than averaging step scores (which would artificially dilute a high-risk external
 * delivery or export step with low-risk preparatory steps), overall workflow risk starts
 * from the highest-impact action and escalates monotonically for cumulative exposure across
 * multiple non-trivial stages and combined export-plus-egress paths.
 */
function calculateOverallRisk(actionAssessments, context) {
  // 1. Use the highest individual step score as the baseline so a workflow is never rated
  //    lower than its riskiest action (preventing score dilution from low-risk steps).
  const maxStepScore = Math.max(...actionAssessments.map((a) => a.riskScore));

  // 2. Count all MEDIUM-or-higher steps (riskScore >= 25). Each additional elevated step
  //    beyond the baseline step adds +2 to reflect chained exposure across multiple
  //    sensitive stages (e.g., retrieval + portable artifact creation + delivery).
  const elevatedStepCount = actionAssessments.filter((a) => a.riskScore >= 25).length;

  // 3. Cap the cumulative step-elevation bonus at +6 (up to 3 extra elevated steps) so
  //    longer multi-step workflows cannot inflate a benign MEDIUM workflow into CRITICAL
  //    solely through step count.
  const elevationBonus = Math.min(6, Math.max(0, elevatedStepCount - 1) * 2);

  // 4. Add +3 when a workflow both materializes a portable report artifact and sends it
  //    outside the application boundary with CONFIDENTIAL or RESTRICTED data, reflecting
  //    the compounded data-exfiltration surface compared to querying or exporting locally.
  const combinedExportAndExternalBonus =
    context.hasReportGeneration &&
    context.hasExternalDelivery &&
    SENSITIVITY_RANK[context.highestSensitivity] >= SENSITIVITY_RANK.CONFIDENTIAL
      ? 3
      : 0;

  // 5. Overall score reflects cumulative exposure (baseline worst-case step + multi-stage
  //    elevation + export/external-egress compounding). Reaching 80+ places the workflow
  //    in CRITICAL, signaling that strict verification and approval gates are warranted.
  const overallRiskScore = clampScore(maxStepScore + elevationBonus + combinedExportAndExternalBonus);
  const overallRiskLevel = mapScoreToRiskLevel(overallRiskScore);

  const highestStep = actionAssessments.reduce((best, curr) =>
    curr.riskScore >= best.riskScore ? curr : best
  );

  const contributingFactors = [
    `Highest individual step risk: "${highestStep.stepId}" (${highestStep.action}) scored ${highestStep.riskScore} (${highestStep.riskLevel}).`,
    `Workflow data sensitivity classified as ${context.highestSensitivity} for entity "${context.entity}".`,
  ];

  if (context.isUnfiltered) {
    contributingFactors.push('Unfiltered data retrieval increases exposure surface.');
  }
  if (context.hasReportGeneration) {
    contributingFactors.push(
      context.hasAggregation
        ? 'Workflow generates a portable aggregated report artifact.'
        : 'Workflow generates a portable record-level report artifact.'
    );
  }
  if (context.hasExternalDelivery) {
    contributingFactors.push('Workflow includes external report delivery outside the application boundary.');
  }

  const recommendedMitigations = uniqueList(
    actionAssessments.flatMap((assessment) => assessment.recommendedMitigations)
  );

  return {
    overallRiskLevel,
    overallRiskScore,
    actionAssessments,
    contributingFactors,
    recommendedMitigations,
    assessmentPolicyVersion: ASSESSMENT_POLICY_VERSION,
  };
}

/**
 * Perform deterministic, policy-driven risk assessment for a validated action plan.
 * Does not execute database queries or external actions.
 */
export function assessWorkflowRisk(validatedActionPlan) {
  const planValidation = validateActionPlan(validatedActionPlan);
  if (!planValidation.valid) {
    throw createRiskError(
      'Cannot assess risk for an invalid action plan.',
      422,
      'RISK_ASSESSMENT_REJECTED',
      planValidation.errors
    );
  }

  const actionPlan = planValidation.data;
  const context = computeWorkflowDataContext(actionPlan);
  const actionAssessments = actionPlan.steps.map((step) => assessSingleAction(step, context));
  const rawAssessment = calculateOverallRisk(actionAssessments, context);

  const assessmentValidation = validateRiskAssessment(rawAssessment, actionPlan);
  if (!assessmentValidation.valid) {
    throw createRiskError(
      'Generated risk assessment failed schema and consistency validation.',
      500,
      'INVALID_RISK_ASSESSMENT',
      assessmentValidation.errors
    );
  }

  return assessmentValidation.data;
}
