import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planActions } from '../src/services/planner/action-planner.service.js';
import { validateActionPlan } from '../src/services/planner/action-plan.validator.js';
import { validateIntentStructure } from '../src/services/intent/intent.validator.js';
import { validateSemantics } from '../src/services/intent/semantic.validator.js';
import { analyzeAmbiguity } from '../src/services/intent/ambiguity.service.js';

function makeValidatedIntent(overrides = {}) {
  return {
    intent: 'query_data',
    entity: 'payments',
    filters: [],
    operations: [],
    delivery: {
      requested: false,
      destination: null,
      recipient: null,
      destination_label: null,
      destination_configured: false,
    },
    clarification_needed: false,
    clarification_question: null,
    unsupported_requirements: [],
    interpretation_summary: 'Default test intent.',
    ...overrides,
  };
}

function runPipelineWithoutLlm(command, rawIntent) {
  const zodResult = validateIntentStructure(rawIntent);
  assert.equal(zodResult.valid, true);

  const semanticResult = validateSemantics(zodResult.data);
  if (!semanticResult.valid) {
    return { outcome: 'semantic_error', errors: semanticResult.errors };
  }

  const analysis = analyzeAmbiguity({
    command,
    intent: zodResult.data,
    semanticResult,
  });

  if (analysis.outcome !== 'valid') {
    return analysis;
  }

  return {
    ...analysis,
    actionPlan: planActions(analysis.resolvedIntent),
  };
}

describe('Action Planner (Milestone 6)', () => {
  it('TEST A: plans a single fetch_data action for basic failed payments query', () => {
    const intent = makeValidatedIntent({
      intent: 'query_data',
      entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      interpretation_summary: 'Find all failed payments.',
    });

    const plan = planActions(intent);
    assert.equal(plan.totalSteps, 1);
    assert.equal(plan.steps[0].action, 'fetch_data');
    assert.equal(plan.steps[0].inputs.entity, 'payments');
    assert.deepEqual(plan.steps[0].dependsOn, []);
    assert.equal(plan.steps[0].inputs.filters[0].value, 'failed');
  });

  it('TEST B: plans Fetch -> Group -> Generate report with valid dependencies', () => {
    const intent = makeValidatedIntent({
      intent: 'generate_report',
      entity: 'payments',
      filters: [
        { field: 'status', operator: 'equals', value: 'failed', raw_expression: null },
        { field: 'amount', operator: 'greater_than', value: 5000, raw_expression: null },
      ],
      operations: [
        { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
      interpretation_summary: 'Find failed payments above 5000, group by failure reason, and generate CSV report.',
    });

    const plan = planActions(intent);
    assert.deepEqual(
      plan.steps.map((s) => s.action),
      ['fetch_data', 'group_data', 'generate_report']
    );
    assert.deepEqual(plan.steps[0].dependsOn, []);
    assert.deepEqual(plan.steps[1].dependsOn, [plan.steps[0].stepId]);
    assert.deepEqual(plan.steps[2].dependsOn, [plan.steps[1].stepId]);
    assert.equal(plan.steps[1].inputs.field, 'failureReason');
    assert.equal(plan.steps[2].inputs.format, 'csv');
  });

  it('TEST C: plans Fetch -> Group -> Aggregate -> Generate report', () => {
    const intent = makeValidatedIntent({
      intent: 'generate_report',
      entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [
        { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
        { type: 'aggregate', field: 'amount', direction: null, aggregation: 'sum', alias: 'total_amount', format: null, formatting: null },
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
      interpretation_summary: 'Group failed payments by failure reason, sum amounts, and generate CSV.',
    });

    const plan = planActions(intent);
    assert.deepEqual(
      plan.steps.map((s) => s.action),
      ['fetch_data', 'group_data', 'aggregate_data', 'generate_report']
    );
    assert.equal(plan.steps[2].inputs.function, 'sum');
    assert.equal(plan.steps[2].inputs.field, 'amount');
    assert.equal(plan.steps[2].inputs.alias, 'total_amount');
    assert.deepEqual(plan.steps[3].dependsOn, [plan.steps[2].stepId]);
  });

  it('TEST D: does not plan actions when clarification is required for ambiguous timeframe', () => {
    const result = runPipelineWithoutLlm(
      'Find recent failed payments.',
      makeValidatedIntent({
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        clarification_needed: true,
        clarification_question: 'What timeframe do you mean by recent?',
      })
    );

    assert.equal(result.outcome, 'clarification_required');
    assert.equal(result.actionPlan, undefined);
  });

  it('TEST E: does not plan actions on semantic validation failure for unknown field', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments and group them by employee satisfaction score.',
      makeValidatedIntent({
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        operations: [
          {
            type: 'group',
            field: 'employeeSatisfactionScore',
            direction: null,
            aggregation: null,
            alias: null,
            format: null,
            formatting: null,
          },
        ],
      })
    );

    assert.equal(result.outcome, 'semantic_error');
    assert.equal(result.actionPlan, undefined);
  });

  it('TEST F: does not plan actions when email recipient is missing', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments, generate a CSV report and email it to my manager.',
      makeValidatedIntent({
        intent: 'generate_report',
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
        ],
        delivery: {
          requested: true,
          destination: 'email',
          recipient: null,
          destination_label: 'my manager',
          destination_configured: false,
        },
        clarification_needed: true,
        clarification_question: 'What is your manager email address?',
      })
    );

    assert.equal(result.outcome, 'clarification_required');
    assert.equal(result.actionPlan, undefined);
  });

  it('supports sort_data, format_report, and deliver_report when recipient and details are valid', () => {
    const intent = makeValidatedIntent({
      intent: 'generate_report',
      entity: 'orders',
      filters: [{ field: 'status', operator: 'equals', value: 'completed', raw_expression: null }],
      operations: [
        { type: 'sort', field: 'totalAmount', direction: 'desc', aggregation: null, alias: null, format: null, formatting: null },
        {
          type: 'generate_report',
          field: null,
          direction: null,
          aggregation: null,
          alias: null,
          format: 'pdf',
          formatting: { title_text: 'Completed Orders', title_color: '#111827', text_color: '#374151', output_format: 'pdf' },
        },
      ],
      delivery: {
        requested: true,
        destination: 'email',
        recipient: 'finance@example.com',
        destination_label: 'Finance Team',
        destination_configured: false,
      },
      interpretation_summary: 'Sort completed orders descending, generate formatted PDF, and email to Finance.',
    });

    const plan = planActions(intent);
    assert.deepEqual(
      plan.steps.map((s) => s.action),
      ['fetch_data', 'sort_data', 'generate_report', 'format_report', 'deliver_report']
    );
    const deliverStep = plan.steps[4];
    assert.equal(deliverStep.inputs.destination, 'email');
    assert.equal(deliverStep.inputs.recipient, 'finance@example.com');
    assert.equal(deliverStep.inputs.configurationRequired, true);
  });

  it('throws when planActions is invoked directly with an ambiguous or unsupported intent', () => {
    assert.throws(
      () => planActions(makeValidatedIntent({ clarification_needed: true, clarification_question: 'Which date?' })),
      /ambiguous or unsupported/i
    );
    assert.throws(
      () => planActions(makeValidatedIntent({ intent: 'unsupported', unsupported_requirements: ['External ERP'] })),
      /ambiguous or unsupported/i
    );
  });
});

describe('Action Plan Validator (Milestone 6)', () => {
  const baseValidPlan = {
    planVersion: '1.0',
    intent: 'generate_report',
    entity: 'payments',
    totalSteps: 2,
    steps: [
      {
        stepId: 'step_1_fetch_data',
        action: 'fetch_data',
        description: 'Fetch failed payments',
        inputs: {
          entity: 'payments',
          filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        },
        dependsOn: [],
        output: { ref: 'step_1_fetch_data.output', kind: 'dataset' },
      },
      {
        stepId: 'step_2_generate_report',
        action: 'generate_report',
        description: 'Generate CSV report',
        inputs: { format: 'csv' },
        dependsOn: ['step_1_fetch_data'],
        output: { ref: 'step_2_generate_report.output', kind: 'report_artifact' },
      },
    ],
    summary: 'Fetch failed payments and generate CSV report.',
  };

  it('rejects invalid dependency references', () => {
    const invalidPlan = structuredClone(baseValidPlan);
    invalidPlan.steps[1].dependsOn = ['step_99_nonexistent'];

    const result = validateActionPlan(invalidPlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'missing_dependency'));
  });

  it('rejects circular dependencies', () => {
    const circularPlan = structuredClone(baseValidPlan);
    circularPlan.steps[0].dependsOn = ['step_2_generate_report'];
    circularPlan.steps[1].dependsOn = ['step_1_fetch_data'];

    const result = validateActionPlan(circularPlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'circular_dependency'));
  });

  it('rejects forward dependencies appearing after dependent step', () => {
    const outOfOrderPlan = structuredClone(baseValidPlan);
    outOfOrderPlan.steps[0].dependsOn = ['step_2_generate_report'];
    outOfOrderPlan.steps[1].dependsOn = [];

    const result = validateActionPlan(outOfOrderPlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'invalid_dependency_order'));
  });

  it('rejects unknown action types', () => {
    const unknownActionPlan = structuredClone(baseValidPlan);
    unknownActionPlan.steps[1].action = 'execute_raw_sql';

    const result = validateActionPlan(unknownActionPlan);
    assert.equal(result.valid, false);
  });

  it('rejects invalid action inputs and unexpected fields', () => {
    const badInputsPlan = structuredClone(baseValidPlan);
    badInputsPlan.steps[1].inputs = { format: 'docx', extraHack: true };

    const result = validateActionPlan(badInputsPlan);
    assert.equal(result.valid, false);
  });
});
