import { actionPlanZodSchema } from './action-plan.schema.js';

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'root',
    code: issue.code,
    message: issue.message,
  }));
}

function detectCycle(stepMap) {
  const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited

  function dfs(stepId) {
    const current = state.get(stepId);
    if (current === 1) return true;
    if (current === 2) return false;

    state.set(stepId, 1);
    const step = stepMap.get(stepId);
    if (step) {
      for (const depId of step.dependsOn) {
        if (stepMap.has(depId) && dfs(depId)) {
          return true;
        }
      }
    }
    state.set(stepId, 2);
    return false;
  }

  for (const stepId of stepMap.keys()) {
    if (dfs(stepId)) {
      return true;
    }
  }
  return false;
}

/**
 * Validate an action plan structurally with Zod and verify dependency graph integrity
 * (unique step IDs, existing dependency targets, no cycles, and topological ordering).
 * Never repairs invalid plans.
 */
export function validateActionPlan(rawPlan) {
  const parsed = actionPlanZodSchema.safeParse(rawPlan);

  if (!parsed.success) {
    return {
      valid: false,
      data: null,
      errors: formatZodIssues(parsed.error.issues),
    };
  }

  const plan = parsed.data;
  const errors = [];

  if (plan.totalSteps !== plan.steps.length) {
    errors.push({
      path: 'totalSteps',
      code: 'step_count_mismatch',
      message: `totalSteps (${plan.totalSteps}) does not match steps.length (${plan.steps.length}).`,
    });
  }

  const stepIndexById = new Map();
  const stepMap = new Map();

  plan.steps.forEach((step, index) => {
    if (stepIndexById.has(step.stepId)) {
      errors.push({
        path: `steps.${index}.stepId`,
        code: 'duplicate_step_id',
        message: `Duplicate stepId "${step.stepId}".`,
      });
    } else {
      stepIndexById.set(step.stepId, index);
      stepMap.set(step.stepId, step);
    }
  });

  if (detectCycle(stepMap)) {
    errors.push({
      path: 'steps',
      code: 'circular_dependency',
      message: 'Action plan contains a circular dependency.',
    });
  }

  plan.steps.forEach((step, index) => {
    const seenDeps = new Set();

    for (const depId of step.dependsOn) {
      if (seenDeps.has(depId)) {
        errors.push({
          path: `steps.${index}.dependsOn`,
          code: 'duplicate_dependency',
          message: `Step "${step.stepId}" lists duplicate dependency "${depId}".`,
        });
        continue;
      }
      seenDeps.add(depId);

      if (!stepIndexById.has(depId)) {
        errors.push({
          path: `steps.${index}.dependsOn`,
          code: 'missing_dependency',
          message: `Step "${step.stepId}" depends on unknown step "${depId}".`,
        });
        continue;
      }

      const depIndex = stepIndexById.get(depId);
      if (depIndex >= index) {
        errors.push({
          path: `steps.${index}.dependsOn`,
          code: 'invalid_dependency_order',
          message: `Dependency "${depId}" must appear before dependent step "${step.stepId}".`,
        });
      }
    }
  });

  if (errors.length > 0) {
    return {
      valid: false,
      data: null,
      errors,
    };
  }

  return {
    valid: true,
    data: plan,
    errors: [],
  };
}
