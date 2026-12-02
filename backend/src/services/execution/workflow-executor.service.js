import crypto from 'node:crypto';
import mongoose from 'mongoose';
import WorkflowExecution from '../../models/WorkflowExecution.js';
import { resolveToolById } from '../workflow/tool-registry.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { executeReadOnlyBrowserNode, isReadOnlyBrowserTool } from './browser-tools.executor.js';
import { executeReadOnlyBackendNode, isReadOnlyBackendTool } from './backend-tools.executor.js';
import { synthesizeBrowserWorkflowAnswer } from './response-synthesizer.service.js';
import { createWorkflowTabTracker } from './tab-manager.service.js';
import { buildResearchContext } from './research-context.service.js';
import { performWebSearch } from './web-search.service.js';
import { readMultiplePages } from './multi-source-extractor.service.js';
import { extractStructuredForSources, normalizeProductModelKey } from './comparison-engine.service.js';

const inFlightExecutionKeys = new Set();
const activeExecutionControllers = new Map();

export function cancelWorkflowExecution(executionId) {
  const controller = activeExecutionControllers.get(executionId);
  if (!controller) {
    return { cancelled: false, reason: 'Execution is not currently running or already finished.' };
  }
  controller.abort();
  return { cancelled: true, executionId };
}

export function createInMemoryExecutionStore() {
  const records = [];
  return {
    async findByExecutionKey(executionKey) {
      return records.find((r) => r.executionKey === executionKey && r.executionStatus === 'COMPLETED') || null;
    },
    async create(doc) {
      const saved = structuredClone(doc);
      records.push(saved);
      return saved;
    },
    async updateByExecutionId(executionId, patch) {
      const target = records.find((r) => r.executionId === executionId);
      if (!target) return null;
      Object.assign(target, structuredClone(patch));
      return target;
    },
    getRecords() {
      return records.map((r) => structuredClone(r));
    },
  };
}

function buildExecutionKey({ workflow, principal, browserContext }) {
  const raw = JSON.stringify({
    workflowHash: workflow?.workflowHash || workflow?.workflowId,
    workflowVersion: workflow?.workflowVersion || 1,
    requesterId: principal?.principalId || 'anonymous',
    activeUrl: browserContext?.activeTab?.url || null,
  });
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

const BROWSER_COMPATIBLE_REDUCER_TOOLS = new Set(['data.compare', 'data.correlate']);

/**
 * Strict eligibility check: only READY, authorized, non-blocked, non-pending-approval
 * workflows whose EVERY node is an allowlisted read-only tool may auto-execute.
 * Pure in-memory comparison/correlation reducers (`data.compare`, `data.correlate`)
 * are also permitted alongside read-only browser nodes.
 */
export function canAutoExecuteWorkflow({ workflow, authorization, approval, allowBackend = false }) {
  if (!workflow || workflow.workflowStatus !== 'READY') {
    return { eligible: false, reason: 'Workflow is not in READY state.' };
  }

  if (!authorization?.authorized) {
    return { eligible: false, reason: 'Action plan is not authorized.' };
  }

  if (
    approval?.approvalRequired &&
    approval?.approvalStatus !== 'APPROVED' &&
    approval?.approvalStatus !== 'NOT_REQUIRED'
  ) {
    return { eligible: false, reason: 'Workflow requires approval before execution.' };
  }

  if (approval?.hasUnconfiguredExternalDelivery) {
    return { eligible: false, reason: 'Workflow has unconfigured external delivery.' };
  }

  const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  if (nodes.length === 0) {
    return { eligible: false, reason: 'Workflow has no executable nodes.' };
  }

  const hasBrowserNode = nodes.some((n) => {
    const t = resolveToolById(n.toolId);
    return t?.category === 'BROWSER' && isReadOnlyBrowserTool(n.toolId);
  });

  for (const node of nodes) {
    const tool = resolveToolById(node.toolId);
    if (!tool) {
      return { eligible: false, reason: `Tool ${node.toolId} is not registered.` };
    }
    if (tool.sideEffectType === 'CONSEQUENTIAL') {
      return {
        eligible: false,
        reason: `Tool ${node.toolId} has consequential side effects and cannot auto-execute.`,
      };
    }
    const isBrowser = tool.category === 'BROWSER' && isReadOnlyBrowserTool(node.toolId);
    const isBrowserReducer = hasBrowserNode && BROWSER_COMPATIBLE_REDUCER_TOOLS.has(node.toolId);
    const isBackend = allowBackend && isReadOnlyBackendTool(node.toolId);
    if (!isBrowser && !isBrowserReducer && !isBackend) {
      return {
        eligible: false,
        reason: `Tool ${node.toolId} is not eligible for autonomous execution.`,
      };
    }
  }

  return { eligible: true, reason: null };
}

export function canAutoExecuteReadOnlyBrowserWorkflow({ workflow, authorization, approval }) {
  return canAutoExecuteWorkflow({ workflow, authorization, approval, allowBackend: false });
}

const REQUIRED_OUTPUT_KEYS = Object.freeze({
  'browser.get_active_tab': ['tabId', 'url', 'title', 'metadata'],
  'browser.read_page': ['content', 'url', 'title'],
  'browser.extract_content': ['extracted'],
  'browser.get_page_metadata': ['metadata'],
  'browser.get_selected_text': ['selectedText'],
  'browser.get_multiple_sources': ['sources', 'sourceUrls'],
  'browser.read_multiple_pages': ['pages', 'sourceUrls'],
  'browser.extract_structured_information': ['structuredSources', 'sourceUrls'],
  'browser.compare_sources': ['answer', 'table'],
  'browser.search_web': ['results', 'urls', 'query'],
  'browser.open_url': ['tabs', 'sources', 'sourceUrls', 'urls'],
  'browser.open_tab': ['tabId', 'url', 'title'],
  'browser.navigate': ['url', 'finalUrl', 'status'],
  'browser.get_tabs': ['tabs', 'count'],
  'browser.close_tab': ['closedTabs', 'count'],
  'data.fetch': ['entity', 'records', 'count'],
  'data.sort': ['records', 'count'],
  'data.group': ['groups', 'count'],
  'data.aggregate': ['aggregates', 'count'],
  'data.compare': ['comparisonTable', 'summary', 'sourceCount'],
  'data.correlate': ['findings', 'summary', 'sourceCount'],
  'report.generate': ['artifact'],
  'report.format': ['artifact'],
});

function isTransientNodeError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  if (['TOOL_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'RATE_LIMITED'].includes(code)) {
    return true;
  }
  const msg = String(error.message || '').toLowerCase();
  return msg.includes('timed out') || msg.includes('timeout') || msg.includes('503') || msg.includes('429');
}

function isNodeRefObject(val) {
  return Boolean(
    val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      typeof val.sourceNodeId === 'string' &&
      typeof val.outputField === 'string'
  );
}

function collectInputRefEntries(node) {
  const entries = [];
  if (!node?.inputs || typeof node.inputs !== 'object') return entries;
  for (const [key, val] of Object.entries(node.inputs)) {
    if (isNodeRefObject(val)) {
      entries.push({ key, ref: val, isArray: false });
    } else if (Array.isArray(val) && val.length > 0 && val.every(isNodeRefObject)) {
      entries.push({ key, refs: val, isArray: true });
    }
  }
  return entries;
}

function getMergedNodeDependencies(node, edges = []) {
  const edgeDeps = Array.isArray(edges)
    ? edges
        .filter((e) => e.targetNodeId === node.nodeId || e.toNodeId === node.nodeId)
        .map((e) => e.sourceNodeId || e.fromNodeId)
        .filter(Boolean)
    : [];

  const inputRefDeps = [];
  for (const entry of collectInputRefEntries(node)) {
    if (entry.isArray) {
      for (const r of entry.refs) inputRefDeps.push(r.sourceNodeId);
    } else {
      inputRefDeps.push(entry.ref.sourceNodeId);
    }
  }

  return Array.from(
    new Set([
      ...(Array.isArray(node.dependencyRefs) ? node.dependencyRefs : []),
      ...(Array.isArray(node.dependsOn) ? node.dependsOn : []),
      ...edgeDeps,
      ...inputRefDeps,
    ])
  );
}

/**
 * Compute topological execution waves so independent branches execute concurrently
 * while dependent nodes strictly wait for all required upstream dependencies.
 */
function computeExecutionWaves(nodes, edges = []) {
  const nodeMap = new Map(nodes.map((n) => [n.nodeId, n]));
  const inDegree = new Map();
  const dependents = new Map();
  const depsByNode = new Map();

  for (const node of nodes) {
    inDegree.set(node.nodeId, 0);
    dependents.set(node.nodeId, []);
  }

  for (const node of nodes) {
    const deps = getMergedNodeDependencies(node, edges);
    depsByNode.set(node.nodeId, deps);
    for (const depId of deps) {
      if (!nodeMap.has(depId)) {
        throw new Error(`Node "${node.nodeId}" depends on missing node "${depId}".`);
      }
      inDegree.set(node.nodeId, inDegree.get(node.nodeId) + 1);
      dependents.get(depId).push(node.nodeId);
    }
  }

  let currentWaveIds = [];
  for (const node of nodes) {
    if (inDegree.get(node.nodeId) === 0) {
      currentWaveIds.push(node.nodeId);
    }
  }

  const waves = [];
  let visitedCount = 0;

  while (currentWaveIds.length > 0) {
    waves.push(currentWaveIds.map((id) => nodeMap.get(id)));
    visitedCount += currentWaveIds.length;
    const nextWaveIds = [];

    for (const currentId of currentWaveIds) {
      for (const nextId of dependents.get(currentId)) {
        const nextDegree = inDegree.get(nextId) - 1;
        inDegree.set(nextId, nextDegree);
        if (nextDegree === 0) {
          nextWaveIds.push(nextId);
        }
      }
    }
    currentWaveIds = nextWaveIds;
  }

  if (visitedCount !== nodes.length) {
    throw new Error('Workflow dependency graph contains a cycle and cannot execute.');
  }

  return { waves, depsByNode };
}

function validateNodeInputContract(node) {
  const tool = resolveToolById(node.toolId);
  if (!tool) {
    const err = new Error(`Unknown tool identifier "${node.toolId}" on node "${node.nodeId}".`);
    err.code = 'UNKNOWN_TOOL';
    throw err;
  }

  if (tool.inputSchema) {
    const parsed = tool.inputSchema.safeParse(node.inputs || {});
    if (!parsed.success) {
      const err = new Error(
        `Invalid inputs for tool "${node.toolId}": ${parsed.error.issues.map((i) => i.message).join('; ')}`
      );
      err.code = 'INVALID_TOOL_INPUT';
      throw err;
    }
  }

  return tool;
}

function validateNodeOutputContract(node, output) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    const err = new Error(`Tool "${node.toolId}" returned a non-object output.`);
    err.code = 'INVALID_TOOL_OUTPUT';
    throw err;
  }

  const requiredKeys = REQUIRED_OUTPUT_KEYS[node.toolId] || [];
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(output, key) || output[key] === undefined) {
      const err = new Error(`Tool "${node.toolId}" output is missing required field "${key}".`);
      err.code = 'INVALID_TOOL_OUTPUT';
      throw err;
    }
  }
}

function summarizeNodeOutput(toolId, output) {
  if (!output || typeof output !== 'object') return null;
  if (toolId === 'browser.search_web') {
    return { query: output.query, resultCount: output.results?.length || 0, provider: output.provider };
  }
  if (toolId === 'browser.open_url') {
    return { openedCount: output.tabs?.length || 0, sourceCount: output.sources?.length || 0 };
  }
  if (toolId === 'browser.read_multiple_pages') {
    return { succeededCount: output.succeededCount || 0, failedCount: output.failedCount || 0 };
  }
  if (toolId === 'browser.extract_structured_information') {
    return { extractedCount: output.structuredSources?.length || 0, rejectedCount: output.rejectedSources?.length || 0 };
  }
  if (toolId === 'browser.compare_sources') {
    return { rowCount: output.table?.rows?.length || 0, status: output.comparisonValidation?.status || 'VALIDATED' };
  }
  return { keys: Object.keys(output).slice(0, 6) };
}

function resolveNestedField(sourceOutput, outputField) {
  if (!sourceOutput || typeof sourceOutput !== 'object') {
    return { found: false, value: undefined };
  }
  if (Object.prototype.hasOwnProperty.call(sourceOutput, outputField)) {
    return { found: true, value: sourceOutput[outputField] };
  }
  if (outputField.includes('.')) {
    const parts = outputField.split('.');
    let cursor = sourceOutput;
    for (const part of parts) {
      if (cursor === null || cursor === undefined || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, part)) {
        return { found: false, value: undefined };
      }
      cursor = cursor[part];
    }
    return { found: true, value: cursor };
  }
  return { found: false, value: undefined };
}

function resolveSingleRef(ref, node, nodeOutputs) {
  if (!nodeOutputs.has(ref.sourceNodeId)) {
    const err = new Error(`Missing upstream node "${ref.sourceNodeId}" output for "${node.nodeId}".`);
    err.code = 'MISSING_UPSTREAM_OUTPUT';
    throw err;
  }
  const sourceOutput = nodeOutputs.get(ref.sourceNodeId);
  const resolvedField = resolveNestedField(sourceOutput, ref.outputField);
  if (!resolvedField.found || resolvedField.value === undefined) {
    const err = new Error(
      `Upstream node "${ref.sourceNodeId}" output does not contain required field "${ref.outputField}".`
    );
    err.code = 'INVALID_UPSTREAM_OUTPUT_REFERENCE';
    throw err;
  }
  return resolvedField.value;
}

function resolveNodeInputs(node, nodeOutputs) {
  const resolved = {};
  for (const entry of collectInputRefEntries(node)) {
    if (entry.isArray) {
      resolved[entry.key] = entry.refs.map((r) => resolveSingleRef(r, node, nodeOutputs));
    } else {
      resolved[entry.key] = resolveSingleRef(entry.ref, node, nodeOutputs);
    }
  }
  return resolved;
}

function extractUpstreamRefSummary(node) {
  const refs = [];
  for (const entry of collectInputRefEntries(node)) {
    if (entry.isArray) {
      for (const r of entry.refs) refs.push(`${r.sourceNodeId}.${r.outputField}`);
    } else {
      refs.push(`${entry.ref.sourceNodeId}.${entry.ref.outputField}`);
    }
  }
  return refs;
}

function summarizeNodeInput(node) {
  const summary = {};
  if (node?.inputs && typeof node.inputs === 'object') {
    for (const [k, v] of Object.entries(node.inputs)) {
      if (isNodeRefObject(v)) {
        summary[k] = `${v.sourceNodeId}.${v.outputField}`;
      } else if (Array.isArray(v) && v.length > 0 && v.every(isNodeRefObject)) {
        summary[k] = v.map((r) => `${r.sourceNodeId}.${r.outputField}`);
      } else {
        summary[k] = v;
      }
    }
  }
  return summary;
}

function collectPageEvidence(nodeResults, browserContext) {
  let content = '';
  let url = browserContext?.activeTab?.url || null;
  let title = browserContext?.activeTab?.title || null;
  let description = browserContext?.activeTab?.metadata?.description || null;
  let headings = browserContext?.activeTab?.metadata?.headings || [];
  let structuredData = browserContext?.activeTab?.metadata?.structuredData || null;
  let selectedText = browserContext?.activeTab?.metadata?.selectedText || null;

  for (const res of nodeResults) {
    if (res.status !== 'COMPLETED' || !res.output) continue;
    if (res.toolId === 'browser.get_active_tab') {
      url = res.output.url || url;
      title = res.output.title || title;
      if (res.output.metadata) {
        description = res.output.metadata.description || description;
        headings = res.output.metadata.headings?.length ? res.output.metadata.headings : headings;
        structuredData = res.output.metadata.structuredData || structuredData;
        selectedText = res.output.metadata.selectedText || selectedText;
      }
    } else if (res.toolId === 'browser.read_page') {
      content = res.output.content || content;
      url = res.output.url || url;
      title = res.output.title || title;
    } else if (res.toolId === 'browser.extract_content' && res.output.extracted) {
      content = res.output.extracted.content || content;
      url = res.output.extracted.url || url;
      title = res.output.extracted.title || title;
    } else if (res.toolId === 'browser.get_selected_text' && res.output.selectedText) {
      selectedText = res.output.selectedText;
      if (!content) content = res.output.selectedText;
    } else if (res.toolId === 'browser.get_page_metadata' && res.output.metadata) {
      description = res.output.metadata.description || description;
      headings = res.output.metadata.headings?.length ? res.output.metadata.headings : headings;
      structuredData = res.output.metadata.structuredData || structuredData;
    }
  }

  return {
    url,
    title,
    content,
    description,
    headings,
    structuredData,
    selectedText,
  };
}

async function persistExecutionStart(doc, executionStore) {
  if (executionStore) {
    return executionStore.create(doc);
  }
  if (mongoose.connection.readyState === 1) {
    return WorkflowExecution.create(doc);
  }
  return doc;
}

async function persistExecutionUpdate(executionId, patch, executionStore) {
  if (executionStore) {
    return executionStore.updateByExecutionId(executionId, patch);
  }
  if (mongoose.connection.readyState === 1) {
    return WorkflowExecution.findOneAndUpdate(
      { executionId },
      { $set: patch },
      { new: true }
    )
      .select('-__v')
      .lean();
  }
  return null;
}

async function findExistingCompletedExecution(executionKey, executionStore) {
  if (executionStore) {
    return executionStore.findByExecutionKey(executionKey);
  }
  if (mongoose.connection.readyState === 1) {
    return WorkflowExecution.findOne({ executionKey, executionStatus: 'COMPLETED' })
      .sort({ startedAt: -1 })
      .select('-__v')
      .lean();
  }
  return null;
}

export async function executeReadOnlyBrowserWorkflow(
  { workflow, command, principal, authorization, approval, browserContext },
  options = {}
) {
  const { executionStore = null, auditStore = null, deduplicateByExecutionKey = false } = options;

  const allowBackend = Boolean(
    options.allowBackendTools ||
      options.executeBackendWorkflows ||
      typeof options.dataProvider === 'function'
  );
  const eligibility = canAutoExecuteWorkflow({ workflow, authorization, approval, allowBackend });
  if (!eligibility.eligible) {
    return {
      executed: false,
      executionStatus: 'NOT_EXECUTED',
      reason: eligibility.reason,
      executionId: null,
      workflowId: workflow?.workflowId || null,
      workflowVersion: workflow?.workflowVersion ?? null,
      nodeResults: [],
      finalResponse: null,
      error: null,
      durationMs: 0,
    };
  }

  const executionKey = buildExecutionKey({ workflow, principal, browserContext });

  if (inFlightExecutionKeys.has(executionKey)) {
    return {
      executed: false,
      executionStatus: 'SKIPPED',
      reason: 'Duplicate workflow execution already in progress.',
      executionId: null,
      workflowId: workflow.workflowId,
      workflowVersion: workflow.workflowVersion,
      nodeResults: [],
      finalResponse: null,
      error: {
        code: 'DUPLICATE_EXECUTION_PREVENTED',
        message: 'Identical workflow execution is already running.',
        failedNodeId: null,
      },
      durationMs: 0,
    };
  }

  if (deduplicateByExecutionKey) {
    const existing = await findExistingCompletedExecution(executionKey, executionStore);
    if (existing) {
      await recordAuditEvent(
        {
          actorId: principal?.principalId || 'anonymous',
          actorRole: principal?.role || null,
          eventType: 'WORKFLOW_EXECUTION_SKIPPED',
          targetId: workflow.workflowId,
          targetType: 'workflow',
          reason: 'Returned cached completed execution for identical executionKey.',
          result: 'SUCCESS',
          metadata: { executionId: existing.executionId, executionKey },
        },
        { auditStore }
      );
      return {
        executed: true,
        deduplicated: true,
        executionStatus: existing.executionStatus,
        executionId: existing.executionId,
        workflowId: existing.workflowId,
        workflowVersion: existing.workflowVersion,
        nodeResults: existing.nodeResults || [],
        finalResponse: existing.finalResponse || null,
        error: existing.error || null,
        startedAt: existing.startedAt,
        completedAt: existing.completedAt,
        durationMs: existing.durationMs || 0,
      };
    }
  }

  if (
    options.expectedWorkflowVersion !== undefined &&
    workflow.workflowVersion !== options.expectedWorkflowVersion
  ) {
    return {
      executed: false,
      executionStatus: 'FAILED',
      executionId: null,
      workflowId: workflow.workflowId,
      workflowVersion: workflow.workflowVersion,
      nodeResults: [],
      finalResponse: null,
      error: {
        code: 'WORKFLOW_VERSION_MISMATCH',
        message: `Expected workflow version ${options.expectedWorkflowVersion}, got ${workflow.workflowVersion}.`,
        failedNodeId: null,
      },
      durationMs: 0,
    };
  }

  let waves;
  let depsByNode;
  try {
    ({ waves, depsByNode } = computeExecutionWaves(workflow.nodes, workflow.edges));
  } catch (dagError) {
    return {
      executed: false,
      executionStatus: 'FAILED',
      executionId: null,
      workflowId: workflow.workflowId,
      workflowVersion: workflow.workflowVersion,
      nodeResults: [],
      finalResponse: null,
      error: {
        code: 'WORKFLOW_DAG_INVALID',
        message: dagError.message,
        failedNodeId: null,
      },
      durationMs: 0,
    };
  }

  const executionId = options.executionId || `EXE-${crypto.randomUUID()}`;
  const startedAt = new Date();
  inFlightExecutionKeys.add(executionKey);

  const abortController = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) {
      abortController.abort();
    } else {
      options.signal.addEventListener('abort', () => abortController.abort(), { once: true });
    }
  }
  activeExecutionControllers.set(executionId, abortController);

  const tabTracker =
    options.tabTracker ||
    createWorkflowTabTracker({
      maxTabs: options.maxTabs || 5,
      originalActiveTab: browserContext?.activeTab || null,
    });
  const researchContext = options.researchContext || buildResearchContext({ command });
  const execOptions = { ...options, tabTracker, researchContext, abortSignal: abortController.signal };

  try {
    await persistExecutionStart(
      {
        executionId,
        executionKey,
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        requesterId: principal?.principalId || 'anonymous',
        executionStatus: 'RUNNING',
        nodeResults: [],
        finalResponse: null,
        error: null,
        startedAt,
      },
      executionStore
    );

    await recordAuditEvent(
      {
        actorId: principal?.principalId || 'anonymous',
        actorRole: principal?.role || null,
        eventType: 'WORKFLOW_EXECUTION_STARTED',
        targetId: workflow.workflowId,
        targetType: 'workflow',
        reason: 'Started read-only browser workflow execution.',
        result: 'SUCCESS',
        metadata: {
          executionId,
          executionKey,
          nodeCount: workflow.nodes.length,
          waveCount: waves.length,
        },
      },
      { auditStore }
    );

    const nodeOutputs = new Map();
    const failedNodeIds = new Set();
    const nodeResultsById = new Map();
    let workflowFailure = null;

    const executeSingleNode = async (node) => {
      const deps = depsByNode.get(node.nodeId) || [];
      const upstreamOutputRefs = extractUpstreamRefSummary(node);
      const blockedBy = deps.find((d) => failedNodeIds.has(d));

      if (blockedBy) {
        failedNodeIds.add(node.nodeId);
        nodeResultsById.set(node.nodeId, {
          nodeId: node.nodeId,
          actionType: node.actionType || null,
          toolId: node.toolId,
          toolName: node.toolName,
          dependencyIds: deps,
          upstreamOutputRefs,
          status: 'SKIPPED',
          nodeStatus: 'SKIPPED',
          validationStatus: 'SKIPPED',
          outputValidationStatus: 'SKIPPED',
          dependencyStatus: 'blocked_by_upstream',
          retryCount: 0,
          startedAt: null,
          completedAt: null,
          durationMs: 0,
          inputSummary: summarizeNodeInput(node),
          outputSummary: null,
          output: null,
          error: {
            code: 'UPSTREAM_NODE_FAILED',
            message: `Skipped because upstream node ${blockedBy} did not complete.`,
          },
        });
        return;
      }

      const nodeStart = new Date();
      let retryCount = 0;
      try {
        const tool = validateNodeInputContract(node);
        const resolvedInputs = resolveNodeInputs(node, nodeOutputs);
        const maxRetries =
          typeof options.maxNodeRetries === 'number'
            ? options.maxNodeRetries
            : tool.isReadOnly
              ? Math.max(0, (tool.retryPolicy?.maxAttempts || 1) - 1)
              : 0;
        const timeoutMs = options.nodeTimeoutMs || tool.timeoutMs || 15000;

        let output;
        while (true) {
          try {
            const defaultNodeExecFn = (params) =>
              isReadOnlyBackendTool(params.node?.toolId)
                ? executeReadOnlyBackendNode(params)
                : executeReadOnlyBrowserNode(params);
            const nodeExecFn =
              typeof options.nodeExecutor === 'function'
                ? options.nodeExecutor
                : defaultNodeExecFn;
            output = await Promise.race([
              Promise.resolve(
                nodeExecFn({
                  node,
                  browserContext,
                  resolvedInputs,
                  command,
                  options: execOptions,
                })
              ),
              new Promise((_, reject) =>
                setTimeout(() => {
                  const tErr = new Error(`Tool "${node.toolId}" timed out after ${timeoutMs}ms.`);
                  tErr.code = 'TOOL_TIMEOUT';
                  reject(tErr);
                }, timeoutMs)
              ),
            ]);
            break;
          } catch (attemptError) {
            if (retryCount < maxRetries && isTransientNodeError(attemptError)) {
              retryCount += 1;
              await new Promise((r) => setTimeout(r, 50 * retryCount));
              continue;
            }
            throw attemptError;
          }
        }

        validateNodeOutputContract(node, output);
        const nodeEnd = new Date();
        nodeOutputs.set(node.nodeId, output);
        const capturedTabId = output?.tabId || output?.tabs?.[0]?.tabId || null;
        const capturedSelectedUrl =
          output?.finalUrl || output?.url || output?.urls?.[0] || output?.extracted?.url || null;
        nodeResultsById.set(node.nodeId, {
          nodeId: node.nodeId,
          actionType: node.actionType || null,
          toolId: node.toolId,
          toolName: node.toolName,
          dependencyIds: deps,
          upstreamOutputRefs,
          tabId: capturedTabId,
          selectedUrl: capturedSelectedUrl,
          status: 'COMPLETED',
          nodeStatus: 'NODE_COMPLETED',
          validationStatus: 'VALIDATED',
          outputValidationStatus: 'OUTPUT_VALIDATED',
          dependencyStatus: deps.length > 0 ? 'satisfied' : 'root',
          retryCount,
          startedAt: nodeStart,
          completedAt: nodeEnd,
          durationMs: nodeEnd.getTime() - nodeStart.getTime(),
          inputSummary: summarizeNodeInput(node),
          outputSummary: summarizeNodeOutput(node.toolId, output),
          output,
          error: null,
        });
      } catch (nodeError) {
        const nodeEnd = new Date();
        failedNodeIds.add(node.nodeId);
        const errInfo = {
          code: nodeError.code || 'NODE_EXECUTION_FAILED',
          message: nodeError.message || 'Node execution failed.',
          ...(nodeError.details ? { details: nodeError.details } : {}),
        };
        if (!workflowFailure) {
          workflowFailure = { ...errInfo, failedNodeId: node.nodeId };
        }
        nodeResultsById.set(node.nodeId, {
          nodeId: node.nodeId,
          actionType: node.actionType || null,
          toolId: node.toolId,
          toolName: node.toolName,
          dependencyIds: deps,
          upstreamOutputRefs,
          status: 'FAILED',
          nodeStatus: 'NODE_FAILED',
          validationStatus: 'FAILED',
          outputValidationStatus: 'FAILED',
          dependencyStatus: deps.length > 0 ? 'satisfied' : 'root',
          retryCount,
          startedAt: nodeStart,
          completedAt: nodeEnd,
          durationMs: nodeEnd.getTime() - nodeStart.getTime(),
          inputSummary: summarizeNodeInput(node),
          outputSummary: null,
          output: null,
          error: errInfo,
        });
      }
    };

    for (const wave of waves) {
      if (abortController.signal.aborted) {
        const completedAt = new Date();
        const durationMs = completedAt.getTime() - startedAt.getTime();
        tabTracker.closeAllWorkflowTabs();
        const firstPending = wave[0];
        const cancelErr = {
          code: 'WORKFLOW_CANCELLED',
          message: 'Research workflow was cancelled by the user.',
          failedNodeId: firstPending?.nodeId || null,
        };
        for (const pendingNode of wave) {
          nodeResultsById.set(pendingNode.nodeId, {
            nodeId: pendingNode.nodeId,
            toolId: pendingNode.toolId,
            toolName: pendingNode.toolName,
            status: 'SKIPPED',
            validationStatus: 'SKIPPED',
            dependencyStatus: 'blocked_by_upstream',
            retryCount: 0,
            startedAt: null,
            completedAt: null,
            durationMs: 0,
            inputSummary: summarizeNodeInput(pendingNode),
            outputSummary: null,
            output: null,
            error: { code: 'WORKFLOW_CANCELLED', message: 'Cancelled before node execution.' },
          });
        }
        const cancelledResults = workflow.nodes.map((n) => nodeResultsById.get(n.nodeId)).filter(Boolean);
        await persistExecutionUpdate(
          executionId,
          {
            executionStatus: 'CANCELLED',
            nodeResults: cancelledResults,
            finalResponse: null,
            error: cancelErr,
            completedAt,
            durationMs,
          },
          executionStore
        );
        await recordAuditEvent(
          {
            actorId: principal?.principalId || 'anonymous',
            actorRole: principal?.role || null,
            eventType: 'WORKFLOW_EXECUTION_CANCELLED',
            targetId: workflow.workflowId,
            targetType: 'workflow',
            reason: cancelErr.message,
            result: 'BLOCKED',
            metadata: { executionId, cancelledAtNodeId: cancelErr.failedNodeId },
          },
          { auditStore }
        );
        return {
          executed: true,
          executionStatus: 'CANCELLED',
          executionId,
          workflowId: workflow.workflowId,
          workflowVersion: workflow.workflowVersion,
          nodeResults: cancelledResults,
          workflowTabs: tabTracker.getTabsSnapshot(),
          finalResponse: null,
          error: cancelErr,
          startedAt,
          completedAt,
          durationMs,
        };
      }

      await Promise.all(wave.map((node) => executeSingleNode(node)));

      // Step 6: Bounded alternative search if fewer than expectedCount eligible products were found
      const extNode = wave.find(
        (n) => n.toolId === 'browser.extract_structured_information' && nodeOutputs.has(n.nodeId)
      );
      if (
        extNode &&
        options.allowBoundedRetry !== false &&
        typeof options.nodeExecutor !== 'function' &&
        researchContext?.expectedCount &&
        (nodeOutputs.get(extNode.nodeId)?.structuredSources?.length || 0) < researchContext.expectedCount
      ) {
        const searchNode = workflow.nodes.find((n) => n.toolId === 'browser.search_web' && nodeOutputs.has(n.nodeId));
        if (searchNode) {
          try {
            const currentExt = nodeOutputs.get(extNode.nodeId);
            const seenUrls = new Set([
              ...(nodeOutputs.get(searchNode.nodeId)?.urls || []),
              ...(currentExt.sourceUrls || []),
            ]);
            const budgetPhrase = researchContext.numericConstraints?.[0]?.raw || '';
            const geoPhrase = researchContext.geographicConstraints?.[0] || '';
            const altQuery = [
              researchContext.category || '',
              researchContext.comparisonPurpose || '',
              budgetPhrase,
              geoPhrase,
              'review specs',
            ]
              .filter(Boolean)
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();

            const altSearch = await performWebSearch(
              {
                query: altQuery,
                maxResults: Math.max(3, researchContext.expectedCount),
                preferOfficialDocs: Boolean(searchNode.inputs?.preferOfficialDocs),
                needsFreshInfo: Boolean(searchNode.inputs?.needsFreshInfo),
              },
              execOptions
            );
            const newUrls = (altSearch.urls || []).filter((u) => !seenUrls.has(u));
            if (newUrls.length > 0) {
              const altSources = newUrls.map((u, idx) => ({
                sourceId: `ALT-SRC-${idx + 1}`,
                sourceKind: 'workflow_tab',
                url: u,
                title: u,
                domain: new URL(u).hostname,
              }));
              const altRead = await readMultiplePages({ sources: altSources }, execOptions);
              const altExt = await extractStructuredForSources(
                {
                  pages: altRead.pages || [],
                  criteria: extNode.inputs?.criteria || [],
                  objective: extNode.inputs?.objective || researchContext.objective,
                  command,
                  researchContext,
                },
                execOptions
              );

              const existingModels = new Set(
                (currentExt.structuredSources || []).map((s) =>
                  normalizeProductModelKey(s.productDetails?.model || s.subjectName)
                )
              );
              const mergedValid = [...(currentExt.structuredSources || [])];
              for (const item of altExt.structuredSources || []) {
                const mk = normalizeProductModelKey(item.productDetails?.model || item.subjectName);
                if (mk && existingModels.has(mk)) continue;
                if (mk) existingModels.add(mk);
                mergedValid.push(item);
              }

              const updatedExt = {
                ...currentExt,
                structuredSources: mergedValid,
                failedSources: [...(currentExt.failedSources || []), ...(altExt.failedSources || [])],
                rejectedSources: [...(currentExt.rejectedSources || []), ...(altExt.rejectedSources || [])],
                sourceUrls: mergedValid.map((s) => s.sourceUrl),
                boundedRetryAttempted: true,
              };
              nodeOutputs.set(extNode.nodeId, updatedExt);
              const existingRes = nodeResultsById.get(extNode.nodeId);
              if (existingRes) {
                existingRes.output = updatedExt;
                existingRes.outputSummary = summarizeNodeOutput(extNode.toolId, updatedExt);
              }
            }
          } catch {
            // Bounded alternative search failed or returned no new results; proceed truthfully with partial evidence.
          }
        }
      }
    }

    const nodeResults = workflow.nodes.map((n) => nodeResultsById.get(n.nodeId)).filter(Boolean);

    const RESPONSE_PRODUCING_TOOLS = new Set([
      'browser.compare_sources',
      'browser.extract_structured_information',
      'browser.read_multiple_pages',
      'browser.read_page',
      'browser.extract_content',
      'data.compare',
      'data.correlate',
      'data.aggregate',
      'data.group',
      'data.sort',
      'data.fetch',
      'report.generate',
      'report.format',
    ]);
    const hasUsableBranchOutput = nodeResults.some(
      (r) => r.status === 'COMPLETED' && RESPONSE_PRODUCING_TOOLS.has(r.toolId)
    );
    const compareNodeFailedOrSkipped = nodeResults.some(
      (r) => r.toolId === 'browser.compare_sources' && r.status !== 'COMPLETED'
    );
    const canContinueWithPartialBranch = Boolean(
      workflowFailure && hasUsableBranchOutput && !compareNodeFailedOrSkipped
    );

    if (workflowFailure && !canContinueWithPartialBranch) {
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();
      await persistExecutionUpdate(
        executionId,
        {
          executionStatus: 'FAILED',
          nodeResults,
          finalResponse: null,
          error: workflowFailure,
          completedAt,
          durationMs,
        },
        executionStore
      );
      await recordAuditEvent(
        {
          actorId: principal?.principalId || 'anonymous',
          actorRole: principal?.role || null,
          eventType: 'WORKFLOW_EXECUTION_FAILED',
          targetId: workflow.workflowId,
          targetType: 'workflow',
          reason: workflowFailure.message,
          result: 'ERROR',
          metadata: {
            executionId,
            failedNodeId: workflowFailure.failedNodeId,
            errorCode: workflowFailure.code,
          },
        },
        { auditStore }
      );
      return {
        executed: true,
        executionStatus: 'FAILED',
        goalStatus: 'EXECUTION_FAILED',
        executionId,
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        nodeResults,
        finalResponse: null,
        error: workflowFailure,
        startedAt,
        completedAt,
        durationMs,
      };
    }

    const compareNodeRes = nodeResults.find((r) => r.status === 'COMPLETED' && r.toolId === 'browser.compare_sources');
    const structuredNodeRes = nodeResults.find(
      (r) => r.status === 'COMPLETED' && r.toolId === 'browser.extract_structured_information'
    );
    const multiReadRes = nodeResults.find((r) => r.status === 'COMPLETED' && r.toolId === 'browser.read_multiple_pages');

    const searchNodeRes = nodeResults.find((r) => r.status === 'COMPLETED' && r.toolId === 'browser.search_web');
    const searchSummary = searchNodeRes?.output
      ? {
        query: searchNodeRes.output.query,
        retriedQuery: searchNodeRes.output.retriedQuery || null,
        provider: searchNodeRes.output.provider,
        searchPerformed: Boolean(searchNodeRes.output.searchPerformed),
        officialDocsRequested: Boolean(searchNodeRes.output.officialDocsRequested),
        officialDocsUnavailable: Boolean(searchNodeRes.output.officialDocsUnavailable),
        results: searchNodeRes.output.results || [],
      }
      : null;
    const workflowTabs = tabTracker.getTabsSnapshot();

    let finalResponse = null;
    try {
      if (compareNodeRes?.output) {
        const cmp = compareNodeRes.output;
        const pages = multiReadRes?.output?.pages || [];
        finalResponse = {
          answer: cmp.answer,
          sourceUrl: cmp.sourceUrls?.[0] || pages.find((p) => p.extractionStatus === 'extracted')?.url || null,
          sourceUrls: cmp.sourceUrls || [],
          searchSummary,
          workflowTabs,
          sources: pages.map((p) => ({
            sourceId: p.sourceId,
            url: p.url,
            finalUrl: p.finalUrl || p.url,
            title: p.title,
            domain: p.domain,
            extractionStatus: p.extractionStatus,
            error: p.error || null,
          })),
          comparisonTable: cmp.table || null,
          differences: cmp.differences || [],
          conflicts: cmp.conflicts || [],
          missingInformation: cmp.missingInformation || [],
          recommendation: cmp.recommendation || null,
          foundRequestedInfo: true,
          missingDetails:
            cmp.missingInformation?.length > 0 ? cmp.missingInformation.join(' ') : null,
          selectedVariant: null,
          availableOptions: [],
          evidenceSnippets: [],
          groundedInExecution: true,
          generatedAt: new Date().toISOString(),
        };
      } else if (structuredNodeRes?.output && multiReadRes?.output) {
        const extOut = structuredNodeRes.output;
        const pages = multiReadRes.output.pages || [];
        const summaries = (extOut.structuredSources || [])
          .map((s) => `${s.subjectName}: ${s.summary}`)
          .filter(Boolean);
        finalResponse = {
          answer:
            summaries.join(' ') ||
            `Extracted structured information from ${extOut.sourceUrls?.length || 0} source(s).`,
          sourceUrl: extOut.sourceUrls?.[0] || null,
          sourceUrls: extOut.sourceUrls || [],
          searchSummary,
          workflowTabs,
          sources: pages.map((p) => ({
            sourceId: p.sourceId,
            url: p.url,
            finalUrl: p.finalUrl || p.url,
            title: p.title,
            domain: p.domain,
            extractionStatus: p.extractionStatus,
            error: p.error || null,
          })),
          structuredSources: extOut.structuredSources || [],
          comparisonTable: null,
          differences: [],
          conflicts: [],
          missingInformation: [],
          recommendation: null,
          foundRequestedInfo: (extOut.structuredSources || []).length > 0,
          missingDetails: searchSummary?.officialDocsUnavailable
            ? 'Official documentation could not be accessed; third-party or reference sources were used instead.'
            : null,
          selectedVariant: null,
          availableOptions: [],
          evidenceSnippets: [],
          groundedInExecution: true,
          generatedAt: new Date().toISOString(),
        };
      } else if (
        nodeResults.some(
          (r) =>
            r.status === 'COMPLETED' &&
            (r.toolId === 'data.correlate' || r.toolId === 'data.compare')
        )
      ) {
        const terminalCross = [...nodeResults]
          .reverse()
          .find(
            (r) =>
              r.status === 'COMPLETED' &&
              (r.toolId === 'data.correlate' || r.toolId === 'data.compare')
          );
        const out = terminalCross.output;
        const rows = Array.isArray(out.comparisonTable?.rows) ? out.comparisonTable.rows : [];
        let crossSources = rows
          .filter((row) => row?.url)
          .map((row, idx) => ({
            sourceId: `SRC-${idx + 1}`,
            url: row.url,
            finalUrl: row.url,
            title: row.source || row.url,
            domain: (() => {
              try {
                return new URL(row.url).hostname;
              } catch {
                return null;
              }
            })(),
            extractionStatus: 'extracted',
            error: null,
          }));
        if (crossSources.length === 0) {
          const seenUrls = new Set();
          crossSources = nodeResults
            .filter(
              (r) =>
                r.status === 'COMPLETED' &&
                (r.toolId === 'browser.extract_content' || r.toolId === 'browser.read_page') &&
                r.output?.url
            )
            .filter((r) => {
              const key = String(r.output.url).replace(/\/$/, '').toLowerCase();
              if (seenUrls.has(key)) return false;
              seenUrls.add(key);
              return true;
            })
            .map((r, idx) => ({
              sourceId: `SRC-${idx + 1}`,
              url: r.output.url,
              finalUrl: r.output.url,
              title: r.output.title || r.output.url,
              domain: (() => {
                try {
                  return new URL(r.output.url).hostname;
                } catch {
                  return null;
                }
              })(),
              extractionStatus: 'extracted',
              error: null,
            }));
        }
        const crossUrls = crossSources.map((s) => s.url);
        finalResponse = {
          answer: out.summary || 'Cross-source workflow completed.',
          sourceUrl: crossUrls[0] || null,
          sourceUrls: crossUrls,
          searchSummary,
          workflowTabs,
          sources: crossSources,
          comparisonTable: out.comparisonTable || null,
          differences: out.differences || [],
          findings: out.findings || [],
          conflicts: [],
          missingInformation: [],
          recommendation: null,
          foundRequestedInfo: true,
          missingDetails: null,
          selectedVariant: null,
          availableOptions: [],
          evidenceSnippets: [],
          groundedInExecution: true,
          generatedAt: new Date().toISOString(),
        };
      } else if (
        nodeResults.some(
          (r) =>
            r.status === 'COMPLETED' &&
            (r.toolId.startsWith('data.') || r.toolId.startsWith('report.'))
        ) &&
        !nodeResults.some(
          (r) =>
            r.status === 'COMPLETED' &&
            (r.toolId === 'browser.read_page' || r.toolId === 'browser.extract_content')
        )
      ) {
        const terminalBackend = [...nodeResults]
          .reverse()
          .find(
            (r) =>
              r.status === 'COMPLETED' &&
              (r.toolId.startsWith('data.') || r.toolId.startsWith('report.'))
          );
        const out = terminalBackend.output;
        const count =
          out.count ??
          out.artifact?.recordCount ??
          (Array.isArray(out.records) ? out.records.length : 0);
        finalResponse = {
          answer: out.artifact
            ? `Generated ${out.artifact.format || 'json'} report (${out.artifact.recordCount ?? 0} record(s)).`
            : `Executed ${terminalBackend.toolId} (${count} result(s)).`,
          sourceUrl: null,
          sourceUrls: [],
          searchSummary,
          workflowTabs,
          sources: [],
          backendData: out,
          comparisonTable: null,
          differences: [],
          conflicts: [],
          missingInformation: [],
          recommendation: null,
          foundRequestedInfo: true,
          missingDetails: null,
          selectedVariant: null,
          availableOptions: [],
          evidenceSnippets: [],
          groundedInExecution: true,
          generatedAt: new Date().toISOString(),
        };
      } else {
        const pageData = collectPageEvidence(nodeResults, browserContext);
        finalResponse = await synthesizeBrowserWorkflowAnswer(
          { command, pageData },
          { client: options.client, synthesizer: options.synthesizer }
        );
      }
    } catch (synthError) {
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();
      const errInfo = {
        code: synthError.code || 'RESPONSE_SYNTHESIS_FAILED',
        message: synthError.message || 'Failed to generate final answer from extracted webpage content.',
        failedNodeId: null,
      };
      await persistExecutionUpdate(
        executionId,
        {
          executionStatus: 'FAILED',
          nodeResults,
          finalResponse: null,
          error: errInfo,
          completedAt,
          durationMs,
        },
        executionStore
      );
      await recordAuditEvent(
        {
          actorId: principal?.principalId || 'anonymous',
          actorRole: principal?.role || null,
          eventType: 'WORKFLOW_EXECUTION_FAILED',
          targetId: workflow.workflowId,
          targetType: 'workflow',
          reason: errInfo.message,
          result: 'ERROR',
          metadata: { executionId, errorCode: errInfo.code },
        },
        { auditStore }
      );
      return {
        executed: true,
        executionStatus: 'FAILED',
        executionId,
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        nodeResults,
        finalResponse: null,
        error: errInfo,
        startedAt,
        completedAt,
        durationMs,
      };
    }

    // Phase 7 & 8: Final response consistency check & rich execution status (COMPLETED/VALIDATED vs PARTIAL vs FAILED)
    if (
      structuredNodeRes?.output &&
      Array.isArray(structuredNodeRes.output.structuredSources) &&
      structuredNodeRes.output.structuredSources.length === 0
    ) {
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();
      const errInfo = {
        code: 'EVIDENCE_CONSISTENCY_FAILED',
        message: `None of the extracted pages matched the requested research objective (${researchContext.originalCommand || command}).`,
        failedNodeId: structuredNodeRes.nodeId,
      };
      await persistExecutionUpdate(
        executionId,
        {
          executionStatus: 'FAILED',
          nodeResults,
          finalResponse: null,
          error: errInfo,
          completedAt,
          durationMs,
        },
        executionStore
      );
      await recordAuditEvent(
        {
          actorId: principal?.principalId || 'anonymous',
          actorRole: principal?.role || null,
          eventType: 'WORKFLOW_EXECUTION_FAILED',
          targetId: workflow.workflowId,
          targetType: 'workflow',
          reason: errInfo.message,
          result: 'ERROR',
          metadata: { executionId, errorCode: errInfo.code },
        },
        { auditStore }
      );
      return {
        executed: true,
        executionStatus: 'FAILED',
        goalStatus: 'EXECUTION_FAILED',
        validationStatus: 'FAILED',
        executionId,
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        nodeResults,
        searchSummary,
        workflowTabs,
        finalResponse: null,
        error: errInfo,
        startedAt,
        completedAt,
        durationMs,
      };
    }

    const crossCompareRes = nodeResults.find(
      (r) => r.status === 'COMPLETED' && (r.toolId === 'data.compare' || r.toolId === 'data.correlate')
    );
    const expectedCount = researchContext?.expectedCount || null;
    const verifiedCount =
      compareNodeRes?.output?.comparisonValidation?.foundCount ??
      crossCompareRes?.output?.sourceCount ??
      structuredNodeRes?.output?.structuredSources?.length ??
      multiReadRes?.output?.succeededCount ??
      (finalResponse?.sourceUrl ? 1 : 0);
    const countShortfall = Boolean(
      expectedCount && typeof verifiedCount === 'number' && verifiedCount < expectedCount
    );
    const missingRequestedInfo = finalResponse?.foundRequestedInfo === false;

    const hasPartialEvidence =
      Boolean(workflowFailure) ||
      countShortfall ||
      missingRequestedInfo ||
      compareNodeRes?.output?.comparisonValidation?.status === 'PARTIAL' ||
      (multiReadRes?.output?.failedCount || 0) > 0 ||
      (structuredNodeRes?.output?.rejectedSources?.length || 0) > 0 ||
      Boolean(searchSummary?.officialDocsUnavailable);

    const objectiveValidation = {
      passed: !hasPartialEvidence,
      status: hasPartialEvidence ? 'PARTIAL' : 'PASSED',
      verifiedSourceCount: verifiedCount,
      expectedCount,
      reason: countShortfall
        ? `Verified ${verifiedCount} of ${expectedCount} requested sources.`
        : missingRequestedInfo
          ? 'Extracted sources did not fully satisfy the requested objective.'
          : null,
    };

    const finalExecutionStatus = hasPartialEvidence ? 'PARTIAL' : 'COMPLETED';
    const goalStatus = hasPartialEvidence ? 'PARTIALLY_COMPLETED' : 'GOAL_COMPLETED';
    const validationStatus = hasPartialEvidence ? 'PARTIAL' : 'VALIDATED';
    if (finalResponse) {
      finalResponse.validationStatus = validationStatus;
      finalResponse.goalStatus = goalStatus;
      finalResponse.verifiedSourceCount = verifiedCount;
      finalResponse.objectiveValidation = objectiveValidation;
      finalResponse.researchObjective = researchContext.objective;
    }

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();
    await persistExecutionUpdate(
      executionId,
      {
        executionStatus: finalExecutionStatus,
        nodeResults,
        finalResponse,
        error: null,
        completedAt,
        durationMs,
      },
      executionStore
    );
    await recordAuditEvent(
      {
        actorId: principal?.principalId || 'anonymous',
        actorRole: principal?.role || null,
        eventType: 'WORKFLOW_EXECUTED',
        targetId: workflow.workflowId,
        targetType: 'workflow',
        reason: `Completed browser workflow execution (${goalStatus} / ${validationStatus}).`,
        result: 'SUCCESS',
        metadata: {
          executionId,
          durationMs,
          executionStatus: finalExecutionStatus,
          goalStatus,
          validationStatus,
          sourceUrl: finalResponse.sourceUrl,
          foundRequestedInfo: finalResponse.foundRequestedInfo,
        },
      },
      { auditStore }
    );

    return {
      executed: true,
      executionStatus: finalExecutionStatus,
      goalStatus,
      validationStatus,
      objectiveValidation,
      executionId,
      workflowId: workflow.workflowId,
      workflowVersion: workflow.workflowVersion,
      nodeResults,
      searchSummary,
      workflowTabs,
      finalResponse,
      error: null,
      startedAt,
      completedAt,
      durationMs,
    };
  } finally {
    inFlightExecutionKeys.delete(executionKey);
    activeExecutionControllers.delete(executionId);
  }
}

export async function executeWorkflow(input, options = {}) {
  return executeReadOnlyBrowserWorkflow(input, {
    allowBackendTools: true,
    ...options,
  });
}
