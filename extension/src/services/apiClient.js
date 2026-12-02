import { HEALTH_TIMEOUT_MS, INTENT_TIMEOUT_MS } from '../constants.js';
import { normalizeBackendUrl } from './storage.js';

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl = globalThis.fetch) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timerId);
  }
}

async function parseJsonSafely(response) {
  const text = await response.text();
  if (!text) {
    return { ok: false, error: 'Backend returned an empty response.' };
  }
  try {
    return { ok: true, payload: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'Backend returned non-JSON response data.' };
  }
}

/**
 * Checks GET /api/health on the configured IntentFlow backend.
 */
export async function checkBackendHealth(
  baseUrl,
  { fetchImpl = globalThis.fetch, timeoutMs = HEALTH_TIMEOUT_MS } = {}
) {
  const urlCheck = normalizeBackendUrl(baseUrl);
  if (!urlCheck.valid) {
    return {
      ok: false,
      status: 'disconnected',
      errorMessage: urlCheck.error,
    };
  }

  const startedAt = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${urlCheck.url}/api/health`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      timeoutMs,
      fetchImpl
    );

    const parsed = await parseJsonSafely(response);
    if (!parsed.ok) {
      return {
        ok: false,
        status: 'disconnected',
        errorMessage: parsed.error,
      };
    }

    if (!response.ok || parsed.payload?.status !== 'ok') {
      return {
        ok: false,
        status: 'disconnected',
        errorMessage:
          parsed.payload?.message || `Health check returned HTTP ${response.status}.`,
      };
    }

    return {
      ok: true,
      status: 'connected',
      service: parsed.payload.service || 'IntentFlow Backend',
      message: parsed.payload.message || 'IntentFlow backend is running',
      timestamp: parsed.payload.timestamp || null,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return {
      ok: false,
      status: 'disconnected',
      errorMessage:
        error?.name === 'AbortError'
          ? 'Backend health check timed out.'
          : 'Unable to reach IntentFlow backend. Verify the server is running.',
    };
  }
}

function classifyHttpError(httpStatus, code = null) {
  if (httpStatus === 401) return 'authentication';
  if (httpStatus === 400 || httpStatus === 422) return 'validation';
  if (
    [429, 502, 503, 504].includes(httpStatus) ||
    (typeof code === 'string' && (code.startsWith('UPSTREAM_') || code === 'INVALID_MODEL_OUTPUT'))
  ) {
    return 'upstream_provider';
  }
  return 'http_error';
}

export function sanitizeErrorDetails(rawDetails) {
  if (!Array.isArray(rawDetails)) return [];

  return rawDetails
    .map((item) => {
      if (typeof item === 'string') {
        const msg = item.trim();
        return msg ? { label: null, message: msg } : null;
      }
      if (!item || typeof item !== 'object') return null;

      const labelParts = [item.operation, item.field || item.path].filter(
        (v) => typeof v === 'string' && v.trim().length > 0
      );
      const message = typeof item.message === 'string' ? item.message.trim() : '';
      if (!message) return null;

      return {
        label: labelParts.length > 0 ? labelParts.join(' · ') : null,
        message,
      };
    })
    .filter(Boolean);
}

/**
 * Maps raw POST /api/intent JSON responses into a structured UI view model
 * grounded strictly in the backend schema.
 */
export function normalizeIntentResponse(httpStatus, payload) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const extractedIntent =
    data.extractedIntent && typeof data.extractedIntent === 'object' ? data.extractedIntent : null;
  const workflow = data.workflow && typeof data.workflow === 'object' ? data.workflow : null;
  const approval = data.approval && typeof data.approval === 'object' ? data.approval : null;
  const riskAssessment =
    data.riskAssessment && typeof data.riskAssessment === 'object' ? data.riskAssessment : null;
  const authorization =
    data.authorization && typeof data.authorization === 'object' ? data.authorization : null;
  const actionPlan = data.actionPlan && typeof data.actionPlan === 'object' ? data.actionPlan : null;

  const outcomeStatus = payload?.status || (httpStatus >= 400 ? 'error' : 'unknown');

  return {
    outcomeStatus,
    httpStatus,
    code: payload?.code || null,
    message: payload?.message || 'Request processed.',
    command: data.command || null,
    receivedAt: data.receivedAt || null,
    interpretationSummary: extractedIntent?.interpretation_summary || null,
    taskCategory: extractedIntent?.task_category || null,
    intentType: extractedIntent?.intent || null,
    entity: extractedIntent?.entity || null,
    expectedResultType: extractedIntent?.expected_result_type || null,
    clarificationNeeded: Boolean(data.clarificationNeeded || outcomeStatus === 'clarification_required'),
    clarificationQuestion:
      data.clarificationQuestion || extractedIntent?.clarification_question || null,
    clarificationReasons: Array.isArray(data.reasons)
      ? data.reasons
      : Array.isArray(extractedIntent?.missing_information)
        ? extractedIntent.missing_information
        : [],
    unsupportedRequirements: Array.isArray(data.unsupportedRequirements)
      ? data.unsupportedRequirements
      : Array.isArray(extractedIntent?.unsupported_requirements)
        ? extractedIntent.unsupported_requirements
        : [],
    validation: data.validation || null,
    workflowStatus: workflow?.workflowStatus || null,
    workflowId: workflow?.workflowId || null,
    workflowVersion: workflow?.workflowVersion ?? null,
    workflowNodes: Array.isArray(workflow?.nodes) ? workflow.nodes : [],
    workflowEdgesCount: Array.isArray(workflow?.edges) ? workflow.edges.length : 0,
    blockedReasons: Array.isArray(workflow?.blockedReasons) ? workflow.blockedReasons : [],
    eligibleForExecution:
      typeof data.eligibleForExecution === 'boolean' ? data.eligibleForExecution : false,
    approvalStatus: approval?.approvalStatus || workflow?.approval?.approvalStatus || null,
    approvalRequestId:
      approval?.approvalRequestId || workflow?.approval?.approvalRequestId || null,
    riskLevel: riskAssessment?.overallRiskLevel || workflow?.riskAssessment?.overallRiskLevel || null,
    riskScore: riskAssessment?.overallRiskScore ?? workflow?.riskAssessment?.overallRiskScore ?? null,
    authorizationAllowed:
      typeof authorization?.allowed === 'boolean' ? authorization.allowed : null,
    authorizationDeniedReasons: Array.isArray(authorization?.deniedActions)
      ? authorization.deniedActions
      : [],
    plannedActionsCount: Array.isArray(actionPlan?.actions) ? actionPlan.actions.length : 0,
    execution: data.execution
      ? {
        executed: Boolean(data.execution.executed),
        deduplicated: Boolean(data.execution.deduplicated),
        executionStatus: data.execution.executionStatus || 'NOT_EXECUTED',
        goalStatus: data.execution.goalStatus || null,
        validationStatus: data.execution.validationStatus || null,
        objectiveValidation: data.execution.objectiveValidation || null,
        executionId: data.execution.executionId || null,
        reason: data.execution.reason || null,
        durationMs: typeof data.execution.durationMs === 'number' ? data.execution.durationMs : 0,
        nodeResults: Array.isArray(data.execution.nodeResults) ? data.execution.nodeResults : [],
        error: data.execution.error || null,
      }
      : null,
    finalResponse: data.finalResponse
      ? {
        answer: data.finalResponse.answer || '',
        sourceUrl: data.finalResponse.sourceUrl || null,
        goalStatus: data.finalResponse.goalStatus || null,
        validationStatus: data.finalResponse.validationStatus || null,
        verifiedSourceCount: data.finalResponse.verifiedSourceCount ?? null,
        objectiveValidation: data.finalResponse.objectiveValidation || null,
        sourceUrls: Array.isArray(data.finalResponse.sourceUrls)
          ? data.finalResponse.sourceUrls
          : [],
        sources: Array.isArray(data.finalResponse.sources)
          ? data.finalResponse.sources
          : [],
        searchSummary: data.finalResponse.searchSummary || null,
        workflowTabs: Array.isArray(data.finalResponse.workflowTabs)
          ? data.finalResponse.workflowTabs
          : [],
        comparisonTable: data.finalResponse.comparisonTable || null,
        differences: Array.isArray(data.finalResponse.differences)
          ? data.finalResponse.differences
          : [],
        conflicts: Array.isArray(data.finalResponse.conflicts)
          ? data.finalResponse.conflicts
          : [],
        missingInformation: Array.isArray(data.finalResponse.missingInformation)
          ? data.finalResponse.missingInformation
          : [],
        recommendation: data.finalResponse.recommendation || null,
        pageTitle: data.finalResponse.pageTitle || null,
        foundRequestedInfo: data.finalResponse.foundRequestedInfo !== false,
        missingDetails: data.finalResponse.missingDetails || null,
        selectedVariant: data.finalResponse.selectedVariant || null,
        availableOptions: Array.isArray(data.finalResponse.availableOptions)
          ? data.finalResponse.availableOptions
          : [],
        evidenceSnippets: Array.isArray(data.finalResponse.evidenceSnippets)
          ? data.finalResponse.evidenceSnippets
          : [],
        groundedInExecution: Boolean(data.finalResponse.groundedInExecution),
        validationStatus: data.finalResponse.validationStatus || null,
      }
      : null,
    details: sanitizeErrorDetails(payload?.details),
  };
}

/**
 * Submits a natural-language command to POST /api/intent with optional verified
 * Chrome active-tab browserContext (never executing workflows or mutating tabs).
 */
export async function submitIntentCommand({
  baseUrl,
  command,
  devPrincipalId = '',
  browserContext = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = INTENT_TIMEOUT_MS,
  signal = null,
}) {
  const trimmedCommand = typeof command === 'string' ? command.trim() : '';
  if (!trimmedCommand) {
    return {
      ok: false,
      errorType: 'validation',
      errorMessage: 'Please enter a command before submitting.',
      result: null,
    };
  }

  const urlCheck = normalizeBackendUrl(baseUrl);
  if (!urlCheck.valid) {
    return {
      ok: false,
      errorType: 'configuration',
      errorMessage: urlCheck.error,
      result: null,
    };
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const trimmedPrincipal = typeof devPrincipalId === 'string' ? devPrincipalId.trim() : '';
  if (trimmedPrincipal) {
    headers.Authorization = `Bearer dev:${trimmedPrincipal}`;
  }

  const requestBody = {
    command: trimmedCommand,
    ...(browserContext ? { browserContext } : {}),
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'AbortError')), timeoutMs);
    const onExternalAbort = () => controller.abort(new DOMException('Cancelled', 'AbortError'));
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        return {
          ok: false,
          errorType: 'cancelled',
          errorMessage: 'Research workflow was cancelled by the user.',
          result: null,
        };
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let response;
    try {
      response = await fetchImpl(`${urlCheck.url}/api/intent`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }

    const parsed = await parseJsonSafely(response);
    if (!parsed.ok) {
      return {
        ok: false,
        errorType: 'invalid_response',
        errorMessage: parsed.error,
        httpStatus: response.status,
        result: null,
      };
    }

    const normalized = normalizeIntentResponse(response.status, parsed.payload);
    normalized.contextAttachment = browserContext
      ? {
        attached: true,
        availabilityStatus: browserContext.availability?.status || 'accessible',
        pageTitle: browserContext.activeTab?.title || null,
        domain: browserContext.activeTab?.metadata?.domain || null,
        extractionStatus: browserContext.activeTab?.metadata?.extractionStatus || null,
      }
      : {
        attached: false,
        availabilityStatus: 'not_required',
        pageTitle: null,
        domain: null,
        extractionStatus: null,
      };

    // 403 'denied' carries full structured authorization/workflow evaluation, whereas 400/401/422/5xx are request errors.
    if (!response.ok && normalized.outcomeStatus !== 'denied') {
      return {
        ok: false,
        errorType: classifyHttpError(response.status, normalized.code),
        errorMessage: normalized.message,
        httpStatus: response.status,
        code: normalized.code,
        details: normalized.details,
        result: normalized,
      };
    }

    return {
      ok: true,
      httpStatus: response.status,
      result: normalized,
    };
  } catch (error) {
    if (signal?.aborted) {
      return {
        ok: false,
        errorType: 'cancelled',
        errorMessage: 'Research workflow was cancelled by the user.',
        result: null,
      };
    }
    return {
      ok: false,
      errorType: error?.name === 'AbortError' ? 'timeout' : 'network',
      errorMessage:
        error?.name === 'AbortError'
          ? 'The request timed out while waiting for IntentFlow backend analysis.'
          : 'Could not connect to the IntentFlow backend. Check that the server is running and reachable.',
      result: null,
    };
  }
}
