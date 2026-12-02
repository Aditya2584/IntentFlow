import { resolveToolForAction } from './tool-registry.js';
import { workflowDefinitionSchema } from './workflow.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

function computeTopologicalOrder(nodes, edges) {
  const inDegree = new Map();
  const adjacency = new Map();

  for (const node of nodes) {
    inDegree.set(node.nodeId, 0);
    adjacency.set(node.nodeId, []);
  }

  for (const edge of edges) {
    if (!adjacency.has(edge.sourceNodeId) || !inDegree.has(edge.targetNodeId)) {
      continue;
    }
    adjacency.get(edge.sourceNodeId).push(edge.targetNodeId);
    inDegree.set(edge.targetNodeId, inDegree.get(edge.targetNodeId) + 1);
  }

  const queue = [];
  for (const [nodeId, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(nodeId);
    }
  }

  const order = [];
  while (queue.length > 0) {
    const current = queue.shift();
    order.push(current);

    for (const neighbor of adjacency.get(current) || []) {
      const nextDeg = inDegree.get(neighbor) - 1;
      inDegree.set(neighbor, nextDeg);
      if (nextDeg === 0) {
        queue.push(neighbor);
      }
    }
  }

  return {
    hasCycle: order.length !== nodes.length,
    order,
  };
}

function findReachableNodes(entryNodeIds, edges) {
  const adjacency = new Map();
  for (const edge of edges) {
    if (!adjacency.has(edge.sourceNodeId)) {
      adjacency.set(edge.sourceNodeId, []);
    }
    adjacency.get(edge.sourceNodeId).push(edge.targetNodeId);
  }

  const visited = new Set();
  const queue = [...entryNodeIds];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);

    for (const next of adjacency.get(current) || []) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }

  return visited;
}

/**
 * Independently validate a constructed workflow definition:
 * - Zod schema & strict object contracts
 * - Allowlisted tool registry mapping & tool input schema validation
 * - Node/edge uniqueness and referential integrity
 * - DAG acyclicity, topological order, and entry-point reachability
 * - Explicit input/output data-flow reference and type compatibility
 */
export function validateWorkflowDefinition(rawWorkflow) {
  const parsed = workflowDefinitionSchema.safeParse(rawWorkflow);
  if (!parsed.success) {
    return {
      valid: false,
      data: null,
      topologicalOrder: [],
      errors: formatZodIssues(parsed.error.issues),
    };
  }

  const workflow = parsed.data;
  const errors = [];

  const nodeMap = new Map();
  const stepIds = new Set();

  // 1. Validate node uniqueness, tool mappings, and tool-specific input contracts
  workflow.nodes.forEach((node, index) => {
    if (nodeMap.has(node.nodeId)) {
      errors.push({
        path: `nodes.${index}.nodeId`,
        code: 'duplicate_node_id',
        message: `Duplicate nodeId "${node.nodeId}".`,
      });
    } else {
      nodeMap.set(node.nodeId, node);
    }

    if (stepIds.has(node.sourceActionStepId)) {
      errors.push({
        path: `nodes.${index}.sourceActionStepId`,
        code: 'duplicate_source_step_id',
        message: `Duplicate sourceActionStepId "${node.sourceActionStepId}".`,
      });
    } else {
      stepIds.add(node.sourceActionStepId);
    }

    const tool = resolveToolForAction(node.actionType);
    if (!tool) {
      errors.push({
        path: `nodes.${index}.actionType`,
        code: 'unknown_tool_mapping',
        message: `No registered tool found for action "${node.actionType}".`,
      });
      return;
    }

    if (node.toolId !== tool.toolId) {
      errors.push({
        path: `nodes.${index}.toolId`,
        code: 'tool_id_mismatch',
        message: `Action "${node.actionType}" must map to tool "${tool.toolId}", got "${node.toolId}".`,
      });
    }

    if (node.expectedOutput.outputType !== tool.outputType) {
      errors.push({
        path: `nodes.${index}.expectedOutput.outputType`,
        code: 'output_type_mismatch',
        message: `Tool "${tool.toolId}" outputs "${tool.outputType}", got "${node.expectedOutput.outputType}".`,
      });
    }

    const toolInputCheck = tool.inputSchema.safeParse(node.inputs);
    if (!toolInputCheck.success) {
      for (const issue of toolInputCheck.error.issues) {
        errors.push({
          path: `nodes.${index}.inputs.${issue.path.join('.')}`,
          code: 'invalid_tool_input',
          message: issue.message,
        });
      }
    }
  });

  // 2. Validate edge uniqueness and node references
  const edgeIds = new Set();
  const edgePairSet = new Set();

  workflow.edges.forEach((edge, index) => {
    if (edgeIds.has(edge.edgeId)) {
      errors.push({
        path: `edges.${index}.edgeId`,
        code: 'duplicate_edge_id',
        message: `Duplicate edgeId "${edge.edgeId}".`,
      });
    } else {
      edgeIds.add(edge.edgeId);
    }

    if (!nodeMap.has(edge.sourceNodeId)) {
      errors.push({
        path: `edges.${index}.sourceNodeId`,
        code: 'missing_edge_node',
        message: `Edge "${edge.edgeId}" references unknown sourceNodeId "${edge.sourceNodeId}".`,
      });
    }

    if (!nodeMap.has(edge.targetNodeId)) {
      errors.push({
        path: `edges.${index}.targetNodeId`,
        code: 'missing_edge_node',
        message: `Edge "${edge.edgeId}" references unknown targetNodeId "${edge.targetNodeId}".`,
      });
    }

    if (edge.sourceNodeId === edge.targetNodeId) {
      errors.push({
        path: `edges.${index}`,
        code: 'self_loop_edge',
        message: `Edge "${edge.edgeId}" cannot connect node "${edge.sourceNodeId}" to itself.`,
      });
    }

    edgePairSet.add(`${edge.sourceNodeId}->${edge.targetNodeId}`);
  });

  // 3. Validate node dependencyRefs against existing nodes and edges
  workflow.nodes.forEach((node, index) => {
    const seenDeps = new Set();

    for (const depId of node.dependencyRefs) {
      if (seenDeps.has(depId)) {
        errors.push({
          path: `nodes.${index}.dependencyRefs`,
          code: 'duplicate_dependency_ref',
          message: `Node "${node.nodeId}" has duplicate dependency "${depId}".`,
        });
        continue;
      }
      seenDeps.add(depId);

      if (depId === node.nodeId) {
        errors.push({
          path: `nodes.${index}.dependencyRefs`,
          code: 'self_dependency',
          message: `Node "${node.nodeId}" cannot depend on itself.`,
        });
        continue;
      }

      if (!nodeMap.has(depId)) {
        errors.push({
          path: `nodes.${index}.dependencyRefs`,
          code: 'missing_dependency',
          message: `Node "${node.nodeId}" depends on unknown node "${depId}".`,
        });
        continue;
      }

      if (!edgePairSet.has(`${depId}->${node.nodeId}`)) {
        errors.push({
          path: `nodes.${index}.dependencyRefs`,
          code: 'missing_dependency_edge',
          message: `Missing workflow edge from "${depId}" to "${node.nodeId}".`,
        });
      }
    }
  });

  // Ensure every edge matches a declared dependencyRef on targetNode
  workflow.edges.forEach((edge, index) => {
    const targetNode = nodeMap.get(edge.targetNodeId);
    if (targetNode && !targetNode.dependencyRefs.includes(edge.sourceNodeId)) {
      errors.push({
        path: `edges.${index}`,
        code: 'undeclared_edge_dependency',
        message: `Edge "${edge.edgeId}" connects "${edge.sourceNodeId}" -> "${edge.targetNodeId}" without a matching dependencyRef.`,
      });
    }
  });

  // 4. Validate DAG acyclicity, topological order, and entry-point reachability
  const { hasCycle, order } = computeTopologicalOrder(workflow.nodes, workflow.edges);
  if (hasCycle) {
    errors.push({
      path: 'edges',
      code: 'circular_dependency',
      message: 'Workflow graph contains a circular dependency and cannot form a DAG.',
    });
  }

  const topoIndex = new Map(order.map((id, idx) => [id, idx]));

  const entryNodes = workflow.nodes.filter((n) => n.dependencyRefs.length === 0);
  if (entryNodes.length === 0) {
    errors.push({
      path: 'nodes',
      code: 'missing_entry_point',
      message: 'Workflow must have at least one entry-point node with no dependencies.',
    });
  } else if (!hasCycle) {
    const reachable = findReachableNodes(
      entryNodes.map((n) => n.nodeId),
      workflow.edges
    );
    for (const node of workflow.nodes) {
      if (!reachable.has(node.nodeId)) {
        errors.push({
          path: 'nodes',
          code: 'unreachable_node',
          message: `Node "${node.nodeId}" is not reachable from any workflow entry point.`,
        });
      }
    }
  }

  // 5. Validate explicit input/output data references and type contracts
  function validateSingleDataRef(node, index, refPath, dataRef, tool) {
    if (!dataRef || typeof dataRef !== 'object') {
      errors.push({
        path: refPath,
        code: 'missing_input_reference',
        message: `Node "${node.nodeId}" requires a valid input reference at "${refPath}".`,
      });
      return;
    }

    if (dataRef.sourceNodeId === node.nodeId) {
      errors.push({
        path: `${refPath}.sourceNodeId`,
        code: 'self_output_reference',
        message: `Node "${node.nodeId}" cannot reference its own output.`,
      });
      return;
    }

    const sourceNode = nodeMap.get(dataRef.sourceNodeId);
    if (!sourceNode) {
      errors.push({
        path: `${refPath}.sourceNodeId`,
        code: 'invalid_output_reference',
        message: `Node "${node.nodeId}" references unknown sourceNodeId "${dataRef.sourceNodeId}".`,
      });
      return;
    }

    if (!node.dependencyRefs.includes(dataRef.sourceNodeId)) {
      errors.push({
        path: `${refPath}.sourceNodeId`,
        code: 'unavailable_upstream_output',
        message: `Node "${node.nodeId}" references "${dataRef.sourceNodeId}" which is not in its dependencyRefs.`,
      });
    }

    if (!hasCycle && topoIndex.get(dataRef.sourceNodeId) >= topoIndex.get(node.nodeId)) {
      errors.push({
        path: `${refPath}.sourceNodeId`,
        code: 'invalid_dataflow_order',
        message: `Source node "${dataRef.sourceNodeId}" must precede "${node.nodeId}".`,
      });
    }

    if (!sourceNode.expectedOutput.outputFields.includes(dataRef.outputField)) {
      errors.push({
        path: `${refPath}.outputField`,
        code: 'invalid_output_field',
        message: `Source node "${sourceNode.nodeId}" does not expose output field "${dataRef.outputField}".`,
      });
    }

    if (dataRef.expectedType !== sourceNode.expectedOutput.outputType) {
      errors.push({
        path: `${refPath}.expectedType`,
        code: 'output_type_mismatch',
        message: `Expected output type "${dataRef.expectedType}" does not match "${sourceNode.nodeId}" output type "${sourceNode.expectedOutput.outputType}".`,
      });
    }

    if (!tool.acceptedInputTypes.includes(sourceNode.expectedOutput.outputType)) {
      errors.push({
        path: refPath,
        code: 'incompatible_input_type',
        message: `Tool "${tool.toolId}" does not accept input type "${sourceNode.expectedOutput.outputType}" from "${sourceNode.nodeId}".`,
      });
    }
  }

  workflow.nodes.forEach((node, index) => {
    const tool = resolveToolForAction(node.actionType);
    if (!tool) return;

    if (tool.isMultiInput && tool.requiredRefKey) {
      const refs = node.inputs?.[tool.requiredRefKey];
      if (!Array.isArray(refs) || refs.length === 0) {
        errors.push({
          path: `nodes.${index}.inputs.${tool.requiredRefKey}`,
          code: 'missing_input_reference',
          message: `Node "${node.nodeId}" requires non-empty array "${tool.requiredRefKey}".`,
        });
        return;
      }
      refs.forEach((ref, refIdx) => {
        validateSingleDataRef(
          node,
          index,
          `nodes.${index}.inputs.${tool.requiredRefKey}.${refIdx}`,
          ref,
          tool
        );
      });
      return;
    }

    if (tool.requiredRefKey) {
      const dataRef = node.inputs?.[tool.requiredRefKey];
      validateSingleDataRef(node, index, `nodes.${index}.inputs.${tool.requiredRefKey}`, dataRef, tool);
      return;
    }

    if (tool.optionalRefKey && node.inputs?.[tool.optionalRefKey] !== undefined) {
      validateSingleDataRef(
        node,
        index,
        `nodes.${index}.inputs.${tool.optionalRefKey}`,
        node.inputs[tool.optionalRefKey],
        tool
      );
    }
  });

  if (errors.length > 0) {
    return {
      valid: false,
      data: null,
      topologicalOrder: [],
      errors,
    };
  }

  return {
    valid: true,
    data: workflow,
    topologicalOrder: order,
    errors: [],
  };
}
