import { validateIntentStructure } from '../intent/intent.validator.js';
import { validateSemantics } from '../intent/semantic.validator.js';
import { validateActionPlan } from './action-plan.validator.js';

const DATA_OPERATION_TYPES = new Set(['group', 'aggregate', 'sort']);
const REPORT_OPERATION_TYPES = new Set(['generate_report', 'format_report']);

function createPlanningError(message, statusCode = 422, code = 'ACTION_PLANNING_REJECTED', details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function assertPlannableIntent(rawIntent) {
  const zodResult = validateIntentStructure(rawIntent);
  if (!zodResult.valid) {
    throw createPlanningError(
      'Cannot plan actions for an intent that failed structural validation.',
      422,
      'ACTION_PLANNING_REJECTED',
      zodResult.errors
    );
  }

  const intent = zodResult.data;

  if (
    intent.clarification_needed ||
    intent.unsupported_requirements.length > 0 ||
    intent.intent === 'unsupported' ||
    intent.entity === 'unknown'
  ) {
    throw createPlanningError(
      'Cannot plan actions for an ambiguous or unsupported intent.',
      422,
      'ACTION_PLANNING_REJECTED'
    );
  }

  const semanticResult = validateSemantics(intent);
  if (!semanticResult.valid) {
    throw createPlanningError(
      'Cannot plan actions for an intent that failed semantic validation.',
      422,
      'ACTION_PLANNING_REJECTED',
      semanticResult.errors
    );
  }

  if (
    semanticResult.conflicts.length > 0 ||
    semanticResult.vagueDateFilters.length > 0 ||
    semanticResult.unsupportedRequirements.length > 0
  ) {
    throw createPlanningError(
      'Cannot plan actions while conflicts, vague date filters, or unsupported requirements exist.',
      422,
      'ACTION_PLANNING_REJECTED'
    );
  }

  return intent;
}

function hasExplicitFormattingPreferences(formatting, reportFormat) {
  if (!formatting) return false;
  return Boolean(
    formatting.title_text ||
    formatting.title_color ||
    formatting.text_color ||
    (formatting.output_format && formatting.output_format !== reportFormat)
  );
}

function buildStep(stepIndex, action, description, inputs, dependsOn, outputKind) {
  const stepId = `step_${stepIndex}_${action}`;
  return {
    stepId,
    action,
    description,
    inputs,
    dependsOn,
    output: {
      ref: `${stepId}.output`,
      kind: outputKind,
    },
  };
}

function mapOperationToActionStep(op, stepIndex, previousStepId) {
  if (op.type === 'group') {
    return buildStep(
      stepIndex,
      'group_data',
      `Group records by "${op.field}"`,
      { field: op.field },
      [previousStepId],
      'grouped_dataset'
    );
  }

  if (op.type === 'aggregate') {
    const targetDesc = op.field ? `"${op.field}"` : 'records';
    const aliasDesc = op.alias ? ` as "${op.alias}"` : '';
    return buildStep(
      stepIndex,
      'aggregate_data',
      `Compute ${op.aggregation} of ${targetDesc}${aliasDesc}`,
      {
        function: op.aggregation,
        field: op.field ?? null,
        alias: op.alias ?? null,
      },
      [previousStepId],
      'aggregated_dataset'
    );
  }

  if (op.type === 'sort') {
    const dirDesc = op.direction ? ` (${op.direction})` : '';
    return buildStep(
      stepIndex,
      'sort_data',
      `Sort records by "${op.field}"${dirDesc}`,
      {
        field: op.field,
        direction: op.direction ?? null,
      },
      [previousStepId],
      'sorted_dataset'
    );
  }

  if (op.type === 'generate_report') {
    const formatLabel = op.format ? op.format.toUpperCase() : 'default';
    return buildStep(
      stepIndex,
      'generate_report',
      `Generate ${formatLabel} report`,
      { format: op.format ?? null },
      [previousStepId],
      'report_artifact'
    );
  }

  if (op.type === 'format_report') {
    const formatLabel = op.format ? op.format.toUpperCase() : 'report';
    return buildStep(
      stepIndex,
      'format_report',
      `Apply formatting preferences to ${formatLabel}`,
      {
        format: op.format ?? null,
        formatting: op.formatting ?? null,
      },
      [previousStepId],
      'formatted_report'
    );
  }

  throw createPlanningError(`Unsupported operation type "${op.type}" during action planning.`, 422);
}

/**
 * Deterministically convert a validated, unambiguous, supported intent into an ordered action plan.
 */
export function planActions(validatedIntent) {
  const intent = assertPlannableIntent(validatedIntent);

  const steps = [];
  let stepIndex = 1;

  // Step 1: Always start by fetching records for the target entity with validated filters
  const filterCount = intent.filters.length;
  const fetchDescription =
    filterCount > 0
      ? `Fetch ${intent.entity} records matching ${filterCount} filter condition(s)`
      : `Fetch all ${intent.entity} records`;

  const fetchStep = buildStep(
    stepIndex++,
    'fetch_data',
    fetchDescription,
    {
      entity: intent.entity,
      filters: intent.filters.map((filter) => ({ ...filter })),
    },
    [],
    'dataset'
  );
  steps.push(fetchStep);

  let previousStepId = fetchStep.stepId;

  // Preserve operation ordering within logical phases (data transformations before report generation/formatting)
  const dataOps = intent.operations.filter((op) => DATA_OPERATION_TYPES.has(op.type));
  const reportOps = intent.operations.filter((op) => REPORT_OPERATION_TYPES.has(op.type));
  const hasExplicitFormatOp = reportOps.some((op) => op.type === 'format_report');

  for (const op of dataOps) {
    const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
    steps.push(step);
    previousStepId = step.stepId;
  }

  for (const op of reportOps) {
    const step = mapOperationToActionStep(op, stepIndex++, previousStepId);
    steps.push(step);
    previousStepId = step.stepId;

    if (
      op.type === 'generate_report' &&
      !hasExplicitFormatOp &&
      hasExplicitFormattingPreferences(op.formatting, op.format)
    ) {
      const formatStep = buildStep(
        stepIndex++,
        'format_report',
        'Apply requested report formatting preferences',
        {
          format: op.format ?? op.formatting.output_format ?? null,
          formatting: op.formatting,
        },
        [previousStepId],
        'formatted_report'
      );
      steps.push(formatStep);
      previousStepId = formatStep.stepId;
    }
  }

  // Final optional step: Delivery request (metadata only; never executes external integrations)
  if (intent.delivery.requested) {
    const destLabel = intent.delivery.destination || 'unspecified destination';
    const deliverStep = buildStep(
      stepIndex++,
      'deliver_report',
      `Prepare report delivery via ${destLabel}`,
      {
        destination: intent.delivery.destination ?? null,
        recipient: intent.delivery.recipient ?? null,
        destinationLabel: intent.delivery.destination_label ?? null,
        configurationRequired: !intent.delivery.destination_configured,
      },
      [previousStepId],
      'delivery_request'
    );
    steps.push(deliverStep);
  }

  const rawPlan = {
    planVersion: '1.0',
    intent: intent.intent,
    entity: intent.entity,
    totalSteps: steps.length,
    steps,
    summary: intent.interpretation_summary,
  };

  const validation = validateActionPlan(rawPlan);
  if (!validation.valid) {
    throw createPlanningError(
      'Generated action plan failed validation.',
      500,
      'INVALID_ACTION_PLAN',
      validation.errors
    );
  }

  return validation.data;
}
