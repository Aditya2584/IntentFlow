import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planActions } from '../src/services/planner/action-planner.service.js';
import { assessWorkflowRisk } from '../src/services/risk/risk-assessment.service.js';
import { validateRiskAssessment } from '../src/services/risk/risk.validator.js';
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

  const actionPlan = planActions(analysis.resolvedIntent);
  const riskAssessment = assessWorkflowRisk(actionPlan);

  return {
    ...analysis,
    actionPlan,
    riskAssessment,
  };
}

describe('Risk Assessment Engine (Milestone 7)', () => {
  it('TEST A: evaluates simple payment retrieval using payment data sensitivity', () => {
    const result = runPipelineWithoutLlm(
      'Find all failed payments.',
      makeValidatedIntent({
        intent: 'query_data',
        entity: 'payments',
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        interpretation_summary: 'Find all failed payments.',
      })
    );

    assert.equal(result.outcome, 'valid');
    assert.equal(result.actionPlan.steps.length, 1);
    assert.equal(result.actionPlan.steps[0].action, 'fetch_data');

    const { riskAssessment } = result;
    assert.equal(riskAssessment.actionAssessments.length, 1);
    assert.equal(riskAssessment.actionAssessments[0].dataSensitivity, 'CONFIDENTIAL');
    assert.equal(riskAssessment.actionAssessments[0].riskLevel, 'MEDIUM');
    assert.ok(riskAssessment.actionAssessments[0].reasons.length > 0);
    assert.equal(riskAssessment.overallRiskLevel, 'MEDIUM');
  });

  it('TEST B: assesses every action in payment grouped CSV report and aggregates workflow risk', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments above 5000, group them by failure reason and generate a CSV report.',
      makeValidatedIntent({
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
        interpretation_summary: 'Find failed payments above 5000, group by failure reason, and generate CSV.',
      })
    );

    assert.equal(result.outcome, 'valid');
    const { actionAssessments } = result.riskAssessment;
    assert.equal(actionAssessments.length, 3);
    assert.deepEqual(
      actionAssessments.map((a) => a.action),
      ['fetch_data', 'group_data', 'generate_report']
    );
    assert.equal(actionAssessments[1].riskLevel, 'LOW');
    assert.equal(actionAssessments[2].riskLevel, 'HIGH');
    assert.equal(result.riskAssessment.overallRiskLevel, 'HIGH');
    assert.ok(result.riskAssessment.overallRiskScore >= actionAssessments[2].riskScore);
  });

  it('TEST C: assigns higher risk to external email delivery with recipient context and mitigations', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments, generate a CSV report and email it to manager@example.com.',
      makeValidatedIntent({
        intent: 'generate_report',
        entity: 'payments',
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
        ],
        delivery: {
          requested: true,
          destination: 'email',
          recipient: 'manager@example.com',
          destination_label: null,
          destination_configured: false,
        },
        interpretation_summary: 'Find failed payments, generate CSV, and email to manager@example.com.',
      })
    );

    assert.equal(result.outcome, 'valid');
    const deliverAssessment = result.riskAssessment.actionAssessments.find(
      (a) => a.action === 'deliver_report'
    );
    assert.ok(deliverAssessment);
    assert.ok(['HIGH', 'CRITICAL'].includes(deliverAssessment.riskLevel));
    assert.ok(deliverAssessment.reasons.some((r) => r.includes('manager@example.com') && r.includes('email')));
    assert.ok(deliverAssessment.recommendedMitigations.some((m) => /verify recipient/i.test(m)));
    assert.ok(deliverAssessment.recommendedMitigations.some((m) => /approval/i.test(m)));
    assert.ok(['HIGH', 'CRITICAL'].includes(result.riskAssessment.overallRiskLevel));
  });

  it('TEST D: does not generate actionPlan or riskAssessment when recipient is missing', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments and email the report to my manager.',
      makeValidatedIntent({
        intent: 'generate_report',
        entity: 'payments',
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
        clarification_question: 'Please provide the email address for your manager.',
      })
    );

    assert.equal(result.outcome, 'clarification_required');
    assert.equal(result.actionPlan, undefined);
    assert.equal(result.riskAssessment, undefined);
  });

  it('TEST E: reflects confidential customer contact sensitivity and exposure-minimising mitigations', () => {
    const result = runPipelineWithoutLlm(
      'Find customers and generate a report containing their contact information.',
      makeValidatedIntent({
        intent: 'generate_report',
        entity: 'customers',
        filters: [],
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: null, formatting: null },
        ],
        interpretation_summary: 'Find customers and generate a contact information report.',
      })
    );

    assert.equal(result.outcome, 'valid');
    const { riskAssessment } = result;
    assert.equal(riskAssessment.overallRiskLevel, 'HIGH');
    assert.ok(riskAssessment.actionAssessments.every((a) => a.dataSensitivity === 'CONFIDENTIAL'));
    assert.ok(riskAssessment.recommendedMitigations.some((m) => /minimise/i.test(m)));
    assert.ok(riskAssessment.recommendedMitigations.some((m) => /mask sensitive customer/i.test(m)));
  });

  it('TEST F: adds no external delivery risk when delivery is not requested', () => {
    const result = runPipelineWithoutLlm(
      'Find failed payments and generate a CSV report.',
      makeValidatedIntent({
        intent: 'generate_report',
        entity: 'payments',
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        operations: [
          { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
        ],
        interpretation_summary: 'Find failed payments and generate a CSV report.',
      })
    );

    assert.equal(result.outcome, 'valid');
    assert.equal(
      result.riskAssessment.actionAssessments.some((a) => a.action === 'deliver_report'),
      false
    );
    assert.ok(
      !result.riskAssessment.contributingFactors.some((f) => /external report delivery/i.test(f))
    );
    const reportAssessment = result.riskAssessment.actionAssessments.find(
      (a) => a.action === 'generate_report'
    );
    assert.equal(reportAssessment.dataSensitivity, 'CONFIDENTIAL');
  });

  it('treats cosmetic format_report as LOW risk and lowers report risk when data is aggregated', () => {
    const plan = planActions(
      makeValidatedIntent({
        intent: 'generate_report',
        entity: 'payments',
        filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
        operations: [
          { type: 'group', field: 'failureReason', direction: null, aggregation: null, alias: null, format: null, formatting: null },
          { type: 'aggregate', field: 'amount', direction: null, aggregation: 'sum', alias: 'total_amount', format: null, formatting: null },
          {
            type: 'generate_report',
            field: null,
            direction: null,
            aggregation: null,
            alias: null,
            format: 'pdf',
            formatting: { title_text: 'Failure Summary', title_color: '#111111', text_color: '#333333', output_format: 'pdf' },
          },
        ],
        interpretation_summary: 'Summarise failed payments by failure reason into a formatted PDF.',
      })
    );

    const risk = assessWorkflowRisk(plan);
    const reportStep = risk.actionAssessments.find((a) => a.action === 'generate_report');
    const formatStep = risk.actionAssessments.find((a) => a.action === 'format_report');
    assert.equal(reportStep.riskLevel, 'MEDIUM');
    assert.equal(formatStep.riskLevel, 'LOW');
  });

  it('rejects invalid action-plan input passed directly to assessWorkflowRisk', () => {
    assert.throws(
      () => assessWorkflowRisk({ planVersion: '1.0', intent: 'query_data', entity: 'payments', totalSteps: 0, steps: [], summary: '' }),
      /invalid action plan/i
    );
  });
});

describe('Risk Assessment Validator (Milestone 7)', () => {
  const samplePlan = planActions(
    makeValidatedIntent({
      intent: 'generate_report',
      entity: 'payments',
      filters: [{ field: 'status', operator: 'equals', value: 'failed', raw_expression: null }],
      operations: [
        { type: 'generate_report', field: null, direction: null, aggregation: null, alias: null, format: 'csv', formatting: null },
      ],
      interpretation_summary: 'Fetch failed payments and generate CSV.',
    })
  );
  const validAssessment = assessWorkflowRisk(samplePlan);

  it('rejects invalid risk score outside 0-100', () => {
    const bad = structuredClone(validAssessment);
    bad.actionAssessments[0].riskScore = 120;
    const result = validateRiskAssessment(bad, samplePlan);
    assert.equal(result.valid, false);
  });

  it('rejects invalid risk level', () => {
    const bad = structuredClone(validAssessment);
    bad.overallRiskLevel = 'EXTREME';
    const result = validateRiskAssessment(bad, samplePlan);
    assert.equal(result.valid, false);
  });

  it('rejects missing action assessment', () => {
    const bad = structuredClone(validAssessment);
    bad.actionAssessments.pop();
    const result = validateRiskAssessment(bad, samplePlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'missing_step_assessment'));
  });

  it('rejects duplicate step assessment', () => {
    const bad = structuredClone(validAssessment);
    bad.actionAssessments[1] = structuredClone(bad.actionAssessments[0]);
    const result = validateRiskAssessment(bad, samplePlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'duplicate_step_assessment'));
  });

  it('rejects understated overallRiskScore lower than highest step score', () => {
    const bad = structuredClone(validAssessment);
    bad.overallRiskScore = 10;
    bad.overallRiskLevel = 'LOW';
    const result = validateRiskAssessment(bad, samplePlan);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === 'overall_score_understated'));
  });
});
