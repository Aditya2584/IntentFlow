import { ApiError, FinishReason } from '@google/genai';
import { getGeminiClient, getGeminiModel } from '../../config/gemini.js';
import { intentSchema } from './intent.schema.js';
import { INTENT_SYSTEM_INSTRUCTION } from './intent.prompt.js';
import { validateIntentStructure } from './intent.validator.js';
import { validateSemantics } from './semantic.validator.js';
import { analyzeAmbiguity } from './ambiguity.service.js';
import { planActions } from '../planner/action-planner.service.js';
import { assessWorkflowRisk } from '../risk/risk-assessment.service.js';
import { authorizeActionPlan } from '../authorization/permission.service.js';
import { evaluateApprovalRequirements } from '../approval/approval.service.js';

const BLOCKED_FINISH_REASONS = new Set([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.LANGUAGE,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
]);

function createServiceError(message, statusCode, code = null, details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  if (details) error.details = details;
  return error;
}

function isNetworkError(error) {
  const code = error?.code || error?.cause?.code || '';
  const msg = (error?.message || '').toLowerCase();

  return (
    ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(code) ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('socket hang up')
  );
}

function mapGeminiApiError(error) {
  if (error?.statusCode) {
    return error;
  }

  if (isNetworkError(error)) {
    return createServiceError('Unable to reach Gemini API due to a network error.', 503);
  }

  if (error instanceof ApiError || typeof error?.status === 'number') {
    const status = error.status;
    const rawMessage = (error.message || '').toLowerCase();

    if (
      status === 401 ||
      status === 403 ||
      rawMessage.includes('api_key_invalid') ||
      rawMessage.includes('api key not valid') ||
      rawMessage.includes('invalid api key')
    ) {
      return createServiceError(
        'Gemini API authentication failed. Please check server configuration.',
        502
      );
    }

    if (
      status === 429 ||
      rawMessage.includes('resource_exhausted') ||
      rawMessage.includes('quota') ||
      rawMessage.includes('rate limit')
    ) {
      return createServiceError(
        'Gemini API rate limit or quota exceeded. Please try again later.',
        429
      );
    }

    if (
      status === 404 ||
      rawMessage.includes('not found') ||
      rawMessage.includes('not supported') ||
      rawMessage.includes('unsupported model')
    ) {
      return createServiceError(
        'Configured Gemini model is unavailable or unsupported.',
        502
      );
    }

    if (status === 400 && (rawMessage.includes('schema') || rawMessage.includes('model'))) {
      return createServiceError(
        'Gemini rejected the structured intent request configuration.',
        502
      );
    }

    return createServiceError('Gemini API failed to process the request.', 502);
  }

  return createServiceError('Unexpected error while communicating with Gemini API.', 502);
}

function parseGeminiResponseJson(response) {
  if (!response) {
    throw createServiceError('Gemini returned an empty response.', 502, 'INVALID_MODEL_OUTPUT');
  }

  if (response.promptFeedback?.blockReason) {
    throw createServiceError(
      'Request could not be processed due to Gemini safety policies.',
      422
    );
  }

  const candidate = response.candidates?.[0];
  const finishReason = candidate?.finishReason;

  if (finishReason && BLOCKED_FINISH_REASONS.has(finishReason)) {
    throw createServiceError(
      'Response was blocked by Gemini safety policies.',
      422
    );
  }

  if (finishReason === FinishReason.MAX_TOKENS) {
    throw createServiceError(
      'Gemini response was incomplete because the output token limit was reached.',
      502,
      'INVALID_MODEL_OUTPUT'
    );
  }

  const rawText = response.text?.trim();
  if (!rawText) {
    throw createServiceError('Gemini returned an empty structured response.', 502, 'INVALID_MODEL_OUTPUT');
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw createServiceError('Gemini returned unparseable JSON output.', 502, 'INVALID_MODEL_OUTPUT');
  }
}

/**
 * Call Gemini to obtain raw structured intent JSON for a command.
 */
export async function extractIntent(command) {
  const ai = getGeminiClient();
  const model = getGeminiModel();

  let response;
  try {
    response = await ai.models.generateContent({
      model,
      contents: command,
      config: {
        systemInstruction: INTENT_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseJsonSchema: intentSchema,
        temperature: 0.1,
      },
    });
  } catch (error) {
    console.error('Gemini API request failed:', error?.status || error?.code || 'UNKNOWN');
    throw mapGeminiApiError(error);
  }

  return parseGeminiResponseJson(response);
}

/**
 * Full intent understanding, planning, risk, permission & approval pipeline:
 * Gemini extraction -> Zod structural validation -> Semantic validation -> Ambiguity detection
 * -> Action planning -> Risk assessment -> Permission evaluation -> Approval evaluation.
 */
export async function processIntentCommand(command, principal, options = {}) {
  const rawIntent = await extractIntent(command);

  const zodResult = validateIntentStructure(rawIntent);
  if (!zodResult.valid) {
    throw createServiceError(
      'Model output failed structured schema validation.',
      502,
      'INVALID_MODEL_OUTPUT',
      zodResult.errors
    );
  }

  const semanticResult = validateSemantics(zodResult.data);
  if (!semanticResult.valid) {
    throw createServiceError(
      'Extracted intent failed semantic validation against application domain rules.',
      422,
      'SEMANTIC_VALIDATION_ERROR',
      semanticResult.errors
    );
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

  const authorization = await authorizeActionPlan(
    { principal, actionPlan, riskAssessment },
    options
  );

  if (!authorization.authorized) {
    return {
      ...analysis,
      outcome: 'denied',
      actionPlan,
      riskAssessment,
      authorization,
      approval: null,
      eligibleForExecution: false,
    };
  }

  const approval = await evaluateApprovalRequirements(
    {
      principal,
      actionPlan,
      riskAssessment,
      permissionResult: authorization,
    },
    options
  );

  const eligibleForExecution =
    approval.approvalStatus === 'NOT_REQUIRED' && !approval.hasUnconfiguredExternalDelivery;

  return {
    ...analysis,
    actionPlan,
    riskAssessment,
    authorization,
    approval: {
      approvalRequired: approval.approvalRequired,
      approvalStatus: approval.approvalStatus,
      approvalRequests: approval.approvalRequests,
      requiredApproverRole: approval.requiredApproverRole,
      reasons: approval.reasons,
      policyVersion: approval.policyVersion,
    },
    eligibleForExecution,
  };
}
