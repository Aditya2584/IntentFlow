import crypto from 'node:crypto';
import mongoose from 'mongoose';
import WorkflowExecution from '../../models/WorkflowExecution.js';
import { resolveToolById } from '../workflow/tool-registry.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { executeReadOnlyBrowserNode, isReadOnlyBrowserTool } from './browser-tools.executor.js';
import { synthesizeBrowserWorkflowAnswer } from './response-synthesizer.service.js';

const inFlightExecutionKeys = new Set();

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

/**
 * Strict eligibility check: only READY, authorized, non-blocked, non-pending-approval
 * workflows whose EVERY node is an allowlisted read-only browser tool may auto-execute.
 */
export function canAutoExecuteReadOnlyBrowserWorkflow({ workflow, authorization, approval }) {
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

  for (const node of nodes) {
    const tool = resolveToolById(node.toolId);
    if (!tool) {
      return { eligible: false, reason: `Tool ${node.toolId} is not registered.` };
    }
    if (tool.category !== 'BROWSER' || tool.sideEffectType !== 'READ_ONLY' || !tool.isReadOnly) {
      return {
        eligible: false,
        reason: `Tool ${node.toolId} is not a read-only browser operation.`,
      };
    }
    if (!isReadOnlyBrowserTool(node.toolId)) {
      return {
        eligible: false,
        reason: `Tool ${node.toolId} is not enabled for Milestone 13.1 auto-execution.`,
      };
    }
  }

  return { eligible: true, reason: null };
}

function topologicalSortNodes(nodes) {
  const nodeMap = new Map(nodes.map((n) => [n.nodeId, n]));
  const inDegree = new Map();
  const dependents = new Map();

  for (const node of nodes) {
    inDegree.set(node.nodeId, 0);
    dependents.set(node.nodeId, []);
  }

  for (const node of nodes) {
    const deps = Array.isArray(node.dependsOn) ? node.dependsOn : [];
    for (const depId of deps) {
      if (!nodeMap.has(depId)) {
        throw new Error(`Node "${node.nodeId}" depends on missing node "${depId}".`);
      }
      inDegree.set(node.nodeId, inDegree.get(node.nodeId) + 1);
      dependents.get(depId).push(node.nodeId);
    }
  }

  const queue = [];
  for (const node of nodes) {
    if (inDegree.get(node.nodeId) === 0) {
      queue.push(node.nodeId);
    }
  }

  const ordered = [];
  while (queue.length > 0) {
    const currentId = queue.shift();
    ordered.push(nodeMap.get(currentId));
    for (const nextId of dependents.get(currentId)) {
      const nextDegree = inDegree.get(nextId) - 1;
      inDegree.set(nextId, nextDegree);
      if (nextDegree === 0) {
        queue.push(nextId);
      }
    }
  }

  if (ordered.length !== nodes.length) {
    throw new Error('Workflow dependency graph contains a cycle and cannot execute.');
  }

  return ordered;
}

function resolveNodeInputs(node, nodeOutputs) {
  const resolved = {};
  const ref = node?.inputs?.inputRef;
  if (ref && ref.sourceNodeId && ref.outputField) {
    const sourceOutput = nodeOutputs.get(ref.sourceNodeId);
    if (sourceOutput && Object.prototype.hasOwnProperty.call(sourceOutput, ref.outputField)) {
      resolved.inputRef = sourceOutput[ref.outputField];
    } else {
      resolved.inputRef = sourceOutput ?? null;
    }
  }
  return resolved;
}

function summarizeNodeInput(node) {
  const summary = {};
  if (node?.inputs && typeof node.inputs === 'object') {
    for (const [k, v] of Object.entries(node.inputs)) {
      if (k === 'inputRef' && v && typeof v === 'object') {
        summary.inputRef = `${v.sourceNodeId}.${v.outputField}`;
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

  const eligibility = canAutoExecuteReadOnlyBrowserWorkflow({ workflow, authorization, approval });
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

  let orderedNodes;
  try {
    orderedNodes = topologicalSortNodes(workflow.nodes);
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

  const executionId = `EXE-${crypto.randomUUID()}`;
  const startedAt = new Date();
  inFlightExecutionKeys.add(executionKey);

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
          nodeCount: orderedNodes.length,
        },
      },
      { auditStore }
    );

    const nodeOutputs = new Map();
    const failedNodeIds = new Set();
    const nodeResults = [];
    let workflowFailure = null;

    for (const node of orderedNodes) {
      const edgeDeps = Array.isArray(workflow.edges)
        ? workflow.edges.filter((e) => e.toNodeId === node.nodeId).map((e) => e.fromNodeId)
        : [];
      const refDep = node?.inputs?.inputRef?.sourceNodeId ? [node.inputs.inputRef.sourceNodeId] : [];
      const deps = Array.from(
        new Set([...(Array.isArray(node.dependsOn) ? node.dependsOn : []), ...edgeDeps, ...refDep])
      );
      const blockedBy = deps.find((d) => failedNodeIds.has(d));

      if (blockedBy) {
        failedNodeIds.add(node.nodeId);
        nodeResults.push({
          nodeId: node.nodeId,
          toolId: node.toolId,
          toolName: node.toolName,
          status: 'SKIPPED',
          startedAt: null,
          completedAt: null,
          durationMs: 0,
          inputSummary: summarizeNodeInput(node),
          output: null,
          error: {
            code: 'UPSTREAM_NODE_FAILED',
            message: `Skipped because upstream node ${blockedBy} did not complete.`,
          },
        });
        continue;
      }

      const nodeStart = new Date();
      try {
        const resolvedInputs = resolveNodeInputs(node, nodeOutputs);
        const output = await executeReadOnlyBrowserNode({
          node,
          browserContext,
          resolvedInputs,
          command,
          options,
        });
        const nodeEnd = new Date();
        nodeOutputs.set(node.nodeId, output);
        nodeResults.push({
          nodeId: node.nodeId,
          toolId: node.toolId,
          toolName: node.toolName,
          status: 'COMPLETED',
          startedAt: nodeStart,
          completedAt: nodeEnd,
          durationMs: nodeEnd.getTime() - nodeStart.getTime(),
          inputSummary: summarizeNodeInput(node),
          output,
          error: null,
        });
      } catch (nodeError) {
        const nodeEnd = new Date();
        failedNodeIds.add(node.nodeId);
        const errInfo = {
          code: nodeError.code || 'NODE_EXECUTION_FAILED',
          message: nodeError.message || 'Node execution failed.',
        };
        if (!workflowFailure) {
          workflowFailure = { ...errInfo, failedNodeId: node.nodeId };
        }
        nodeResults.push({
          nodeId: node.nodeId,
          toolId: node.toolId,
          toolName: node.toolName,
          status: 'FAILED',
          startedAt: nodeStart,
          completedAt: nodeEnd,
          durationMs: nodeEnd.getTime() - nodeStart.getTime(),
          inputSummary: summarizeNodeInput(node),
          output: null,
          error: errInfo,
        });
      }
    }

    if (workflowFailure) {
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

    let finalResponse = null;
    try {
      if (compareNodeRes?.output) {
        const cmp = compareNodeRes.output;
        const pages = multiReadRes?.output?.pages || [];
        finalResponse = {
          answer: cmp.answer,
          sourceUrl: cmp.sourceUrls?.[0] || pages.find((p) => p.extractionStatus === 'extracted')?.url || null,
          sourceUrls: cmp.sourceUrls || [],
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

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();
    await persistExecutionUpdate(
      executionId,
      {
        executionStatus: 'COMPLETED',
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
        reason: 'Completed read-only browser workflow execution and synthesized final response.',
        result: 'SUCCESS',
        metadata: {
          executionId,
          durationMs,
          sourceUrl: finalResponse.sourceUrl,
          foundRequestedInfo: finalResponse.foundRequestedInfo,
        },
      },
      { auditStore }
    );

    return {
      executed: true,
      executionStatus: 'COMPLETED',
      executionId,
      workflowId: workflow.workflowId,
      workflowVersion: workflow.workflowVersion,
      nodeResults,
      finalResponse,
      error: null,
      startedAt,
      completedAt,
      durationMs,
    };
  } finally {
    inFlightExecutionKeys.delete(executionKey);
  }
}
