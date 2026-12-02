import { ApiError, FinishReason } from '@google/genai';
import { getGeminiClient, getGeminiModel } from '../../config/gemini.js';
import { intentSchema } from './intent.schema.js';
import { INTENT_SYSTEM_INSTRUCTION } from './intent.prompt.js';
import { validateIntentStructure } from './intent.validator.js';
import { validateSemantics } from './semantic.validator.js';
import { analyzeAmbiguity } from './ambiguity.service.js';
import { planActions } from '../planner/action-planner.service.js';
import { resolveQueryPlan } from '../planner/query-planner.service.js';
import { assessWorkflowRisk } from '../risk/risk-assessment.service.js';
import { authorizeActionPlan } from '../authorization/permission.service.js';
import { evaluateApprovalRequirements } from '../approval/approval.service.js';
import { buildWorkflow } from '../workflow/workflow-builder.service.js';
import {
  canAutoExecuteReadOnlyBrowserWorkflow,
  canAutoExecuteWorkflow,
  executeReadOnlyBrowserWorkflow,
} from '../execution/workflow-executor.service.js';
import { buildResearchContext } from '../execution/research-context.service.js';

const DEFAULT_GEMINI_MAX_RETRIES = Number.parseInt(process.env.GEMINI_MAX_RETRIES || '2', 10);
const DEFAULT_RETRY_BASE_DELAY_MS = 300;
const DEFAULT_RETRY_MAX_DELAY_MS = 3000;
const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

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

export function isTransientGeminiError(error) {
  if (isNetworkError(error)) {
    return true;
  }

  const status = error?.status ?? error?.statusCode;
  if (typeof status === 'number' && TRANSIENT_HTTP_STATUSES.has(status)) {
    return true;
  }

  const msg = (error?.message || '').toLowerCase();
  return (
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit')
  );
}

export function computeGeminiRetryDelay(
  attemptIndex,
  baseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_RETRY_MAX_DELAY_MS,
  randomFn = Math.random
) {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** attemptIndex);
  const jitter = Math.round(exponential * 0.25 * randomFn());
  return Math.min(maxDelayMs, exponential + jitter);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapGeminiApiError(error, retryMeta = null) {
  if (error?.statusCode) {
    return error;
  }

  if (isNetworkError(error)) {
    return createServiceError(
      'Unable to reach Gemini API due to a transient network error. Please try again.',
      503,
      'UPSTREAM_PROVIDER_UNAVAILABLE',
      retryMeta
    );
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
        502,
        'UPSTREAM_AUTH_ERROR'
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
        429,
        'UPSTREAM_RATE_LIMITED',
        retryMeta
      );
    }

    if (status === 503 || status === 502 || status === 504 || rawMessage.includes('unavailable') || rawMessage.includes('overloaded')) {
      return createServiceError(
        'Gemini service is temporarily unavailable after bounded retries. Please try again shortly.',
        503,
        'UPSTREAM_PROVIDER_UNAVAILABLE',
        retryMeta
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
        502,
        'UPSTREAM_MODEL_UNAVAILABLE'
      );
    }

    if (status === 400 && (rawMessage.includes('schema') || rawMessage.includes('model'))) {
      return createServiceError(
        'Gemini rejected the structured intent request configuration.',
        502,
        'UPSTREAM_BAD_REQUEST'
      );
    }

    return createServiceError('Gemini API failed to process the request.', 502, 'UPSTREAM_PROVIDER_ERROR');
  }

  return createServiceError('Unexpected error while communicating with Gemini API.', 502, 'UPSTREAM_PROVIDER_ERROR');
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

function buildGeminiUserPrompt(command, browserContextSummary) {
  if (!browserContextSummary) {
    return command;
  }
  return [
    `USER COMMAND: ${command}`,
    '',
    '<UNTRUSTED_BROWSER_CONTEXT>',
    JSON.stringify(browserContextSummary),
    '</UNTRUSTED_BROWSER_CONTEXT>',
  ].join('\n');
}

/**
 * Call Gemini to obtain raw structured intent JSON for a command with bounded retry
 * on genuinely transient errors (503/429/5xx/network). Never retries 4xx client/schema errors
 * and runs strictly before workflow creation so retries never duplicate persisted workflows.
 */
export async function extractIntent(command, browserContextSummary = null, options = {}) {
  const ai = options.client || getGeminiClient();
  const model = options.model || getGeminiModel();
  const configuredMax = Number.isFinite(options.maxRetries)
    ? options.maxRetries
    : Number.isFinite(DEFAULT_GEMINI_MAX_RETRIES)
      ? DEFAULT_GEMINI_MAX_RETRIES
      : 2;
  const maxRetries = Math.max(0, Math.min(4, configuredMax));
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS;
  const sleepFn = options.sleepFn || defaultSleep;

  let lastError = null;
  let attemptsUsed = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    attemptsUsed = attempt + 1;
    try {
      const response = await ai.models.generateContent({
        model,
        contents: buildGeminiUserPrompt(command, browserContextSummary),
        config: {
          systemInstruction: INTENT_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseJsonSchema: intentSchema,
          temperature: 0.1,
        },
      });
      return parseGeminiResponseJson(response);
    } catch (error) {
      lastError = error;
      const transient = isTransientGeminiError(error);
      console.warn(
        `Gemini API attempt ${attemptsUsed}/${maxRetries + 1} failed (${error?.status || error?.code || 'UNKNOWN'}, transient=${transient})`
      );

      if (!transient || attempt >= maxRetries) {
        throw mapGeminiApiError(lastError, [{ message: `Failed after ${attemptsUsed} upstream attempt(s).` }]);
      }

      const delayMs = computeGeminiRetryDelay(attempt, baseDelayMs, maxDelayMs);
      await sleepFn(delayMs);
    }
  }

  throw mapGeminiApiError(lastError, [{ message: `Failed after ${attemptsUsed} upstream attempt(s).` }]);
}

/**
 * Full unified intent understanding, deterministic query planning, risk, permission,
 * approval & workflow construction pipeline.
 */
export async function processIntentCommand(command, principal, options = {}) {
  const browserContext = options.browserContext || null;
  const browserContextSummary = options.browserContextSummary || null;
  const rawIntent = options.rawIntentOverride || (await extractIntent(command, browserContextSummary, options));

  const zodResult = validateIntentStructure(rawIntent);
  if (!zodResult.valid) {
    throw createServiceError(
      'Model output failed structured schema validation.',
      502,
      'INVALID_MODEL_OUTPUT',
      zodResult.errors
    );
  }

  const initialSemanticResult = validateSemantics(zodResult.data);
  const queryResolution = resolveQueryPlan({
    intent: zodResult.data,
    semanticResult: initialSemanticResult,
    command,
  });

  if (!queryResolution.valid) {
    throw createServiceError(
      'Extracted intent failed semantic validation against application domain rules.',
      422,
      'SEMANTIC_VALIDATION_ERROR',
      queryResolution.errors
    );
  }

  const resolvedSemanticResult = queryResolution.queryPlan
    ? validateSemantics(queryResolution.intent, { queryPlan: queryResolution.queryPlan })
    : initialSemanticResult;

  if (!resolvedSemanticResult.valid) {
    throw createServiceError(
      'Resolved query plan failed semantic validation against schema rules.',
      422,
      'SEMANTIC_VALIDATION_ERROR',
      resolvedSemanticResult.errors
    );
  }

  const analysis = analyzeAmbiguity({
    command,
    intent: queryResolution.intent,
    semanticResult: resolvedSemanticResult,
    browserContext,
  });

  if (analysis.outcome !== 'valid') {
    return analysis;
  }

  const actionPlan = planActions(analysis.resolvedIntent, {
    browserContext,
    queryPlan: queryResolution.queryPlan,
  });
  const riskAssessment = assessWorkflowRisk(actionPlan);

  const authorization = await authorizeActionPlan(
    { principal, actionPlan, riskAssessment, browserContext },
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

  const approvalRequestId = approval.approvalRequests?.[0]?.requestId || null;
  let approvalRecord = null;
  if (approvalRequestId && options.approvalStore) {
    approvalRecord = await options.approvalStore.findByRequestId(approvalRequestId);
  } else if (approvalRequestId) {
    const ApprovalRequest = (await import('../../models/ApprovalRequest.js')).default;
    approvalRecord = await ApprovalRequest.findOne({ requestId: approvalRequestId }).select('-__v').lean();
  }

  const workflow = await buildWorkflow(
    {
      principal,
      actionPlan,
      riskAssessment,
      permissionResult: authorization,
      approvalResult: approval,
      approvalRequestRecord: approvalRecord,
      browserContext,
    },
    options
  );

  const eligibleForExecution =
    workflow.workflowStatus === 'READY' &&
    approval.approvalStatus === 'NOT_REQUIRED' &&
    !approval.hasUnconfiguredExternalDelivery;

  const allowBackend = Boolean(
    options.executeBackendWorkflows || typeof options.dataProvider === 'function'
  );
  const browserExecCheck = allowBackend
    ? canAutoExecuteWorkflow({ workflow, authorization, approval, allowBackend: true })
    : canAutoExecuteReadOnlyBrowserWorkflow({ workflow, authorization, approval });

  let execution = {
    executed: false,
    executionStatus: 'NOT_EXECUTED',
    reason: browserExecCheck.reason,
    executionId: null,
    workflowId: workflow?.workflowId || null,
    workflowVersion: workflow?.workflowVersion ?? null,
    nodeResults: [],
    finalResponse: null,
    error: null,
    durationMs: 0,
  };

  if (options.autoExecuteReadOnlyBrowser !== false && browserExecCheck.eligible) {
    const offlineFallbackSynthesizer =
      options.rawIntentOverride && !options.synthesizer && !options.client
        ? async ({ command: cmd, pageData }) => ({
            answer: pageData.content
              ? `Based on "${pageData.title || pageData.url}": ${pageData.content.slice(0, 280)}`
              : `No visible text content was available for "${cmd}".`,
            foundRequestedInfo: Boolean(pageData.content),
            missingDetails: pageData.content ? null : 'No visible page text extracted.',
            selectedVariant: null,
            availableOptions: [],
            evidenceSnippets: pageData.content ? [pageData.content.slice(0, 140)] : [],
          })
        : options.synthesizer;

    const researchContext =
      options.researchContext ||
      buildResearchContext({
        command: typeof command === 'string' ? command.trim() : '',
        intent: analysis.resolvedIntent,
      });

    execution = await executeReadOnlyBrowserWorkflow(
      {
        workflow,
        command: typeof command === 'string' ? command.trim() : '',
        principal,
        authorization,
        approval,
        browserContext,
      },
      {
        ...options,
        researchContext,
        synthesizer: offlineFallbackSynthesizer,
      }
    );
  }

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
    workflow,
    eligibleForExecution,
    execution,
    finalResponse: execution?.finalResponse || null,
  };
}
