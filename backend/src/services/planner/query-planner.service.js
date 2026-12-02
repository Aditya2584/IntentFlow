import {
  getEntityFieldMap,
  getRelationshipFilterTemplate,
  getRelationshipPath,
  resolveDerivedMetric,
} from '../schema/schema-registry.js';
import { REPORT_FORMATS } from '../intent/intent.schema.js';

const REPORT_OP_SET = new Set(['generate_report', 'format_report']);

const WORD_NUMBERS = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
});

/**
 * Extract explicit positive top-N limit from command text only when paired with a
 * verified ranking/metric objective (never invents an unrequested metric).
 */
export function extractExplicitTopLimit(command = '') {
  if (typeof command !== 'string' || !command.trim()) return null;

  const digitMatch = command.match(/\btop\s+(\d{1,3})\b/i);
  if (digitMatch) {
    const parsed = Number.parseInt(digitMatch[1], 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000) {
      return parsed;
    }
  }

  const wordMatch = command.match(/\btop\s+(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty)\b/i);
  if (wordMatch) {
    return WORD_NUMBERS[wordMatch[1].toLowerCase()] || null;
  }

  return null;
}

function buildReportTail(intentOperations = []) {
  return intentOperations
    .filter((op) => REPORT_OP_SET.has(op.type))
    .map((op) => ({
      ...op,
      format: op.format && REPORT_FORMATS.includes(op.format) ? op.format : op.format ?? null,
    }));
}

function isMonthlyComparison(objective, command = '') {
  const dim = objective?.comparison_dimension?.toLowerCase();
  if (dim === 'month' || dim === 'monthly') return true;
  if (objective?.metric?.toLowerCase() === 'monthly_revenue') return true;
  return /\bmonthly\b/i.test(command) && /\brevenue\b/i.test(command);
}

/**
 * Translate a structured query_objective into deterministic, schema-validated operations
 * using the Mongoose-derived Schema and Relationship Registry.
 */
export function buildQueryPlanFromObjective({ intent, command = '' }) {
  const objective = intent?.query_objective;
  if (!objective) {
    return null;
  }

  const reportTail = buildReportTail(intent.operations);
  const explicitLimit = objective.limit ?? extractExplicitTopLimit(command);
  const targetEntity = objective.group_by_entity || (['customers', 'orders', 'payments'].includes(intent.entity) ? intent.entity : null);

  // 1. Relationship filter template (e.g. customers with no orders / failed payments)
  if (objective.relationship_filter) {
    const relTemplate = getRelationshipFilterTemplate(objective.relationship_filter);
    if (!relTemplate) {
      return {
        supported: false,
        errors: [
          {
            field: 'query_objective.relationship_filter',
            message: `Relationship filter "${objective.relationship_filter}" is not supported by the schema registry.`,
          },
        ],
      };
    }

    const relationship = getRelationshipPath(relTemplate.relatedEntity, relTemplate.targetEntity);
    return {
      supported: true,
      queryPlan: {
        mode: 'relationship_filter',
        templateId: relTemplate.id,
        targetEntity: relTemplate.targetEntity,
        sourceEntity: relTemplate.targetEntity,
        relatedEntity: relTemplate.relatedEntity,
        relationship: {
          sourceEntity: relTemplate.relatedEntity,
          targetEntity: relTemplate.targetEntity,
          foreignKey: relTemplate.foreignKey,
          localKey: relTemplate.localKey,
          joinType: relTemplate.joinType,
          name: relationship?.name || `${relTemplate.relatedEntity}_to_${relTemplate.targetEntity}`,
        },
        relatedFilters: relTemplate.relatedFilters.map((f) => ({ ...f })),
        primaryFilters: (intent.filters || []).map((f) => ({ ...f })),
        operations: [...reportTail],
        derivedMetric: null,
        relationshipFilter: relTemplate.id,
        limit: explicitLimit,
        sortDirection: objective.sort_direction || null,
        recoveryApplied: false,
        corrections: [],
      },
    };
  }

  // 2. Derived metric / analytics objective (e.g. customer total spending, order count, total/monthly revenue)
  if (objective.metric) {
    const metricDef = resolveDerivedMetric(objective.metric, targetEntity);
    if (!metricDef) {
      return {
        supported: false,
        errors: [
          {
            field: 'query_objective.metric',
            message: `Business metric "${objective.metric}" is not registered for entity "${targetEntity || intent.entity}".`,
          },
        ],
      };
    }

    const sourceEntity = metricDef.sourceEntity;
    const sourceFields = getEntityFieldMap(sourceEntity);
    const operations = [];

    const monthly = metricDef.id === 'total_revenue' && isMonthlyComparison(objective, command);
    const groupByField = monthly
      ? 'createdAt'
      : objective.comparison_dimension && sourceFields?.has(objective.comparison_dimension)
        ? objective.comparison_dimension
        : metricDef.groupByField;

    if (groupByField) {
      operations.push({
        type: 'group',
        field: groupByField,
        ...(monthly ? { granularity: 'month' } : {}),
      });
    }

    const alias = monthly ? 'monthly_revenue' : metricDef.outputAlias;
    operations.push({
      type: 'aggregate',
      field: metricDef.sourceField,
      aggregation: metricDef.aggregation,
      alias,
    });

    const sortDir = objective.sort_direction || (explicitLimit ? metricDef.defaultSortDirection : null);
    if (monthly) {
      operations.push({
        type: 'sort',
        field: 'createdAt',
        direction: sortDir || 'asc',
        limit: explicitLimit,
      });
    } else if (groupByField && (sortDir || explicitLimit)) {
      operations.push({
        type: 'sort',
        field: alias,
        direction: sortDir || metricDef.defaultSortDirection || 'desc',
        limit: explicitLimit,
        is_derived_metric: true,
      });
    }

    operations.push(...reportTail);

    const relationship =
      metricDef.targetEntity !== sourceEntity
        ? getRelationshipPath(sourceEntity, metricDef.targetEntity)
        : null;

    // Preserve filters only if compatible with sourceEntity schema (e.g., status/date filters on orders/payments)
    const validSourceFilters = (intent.filters || []).filter((f) => sourceFields?.has(f.field));

    return {
      supported: true,
      queryPlan: {
        mode: 'derived_metric',
        templateId: metricDef.id,
        targetEntity: metricDef.targetEntity,
        sourceEntity,
        relatedEntity: relationship ? metricDef.targetEntity : null,
        relationship: relationship
          ? {
              sourceEntity: relationship.fromEntity,
              targetEntity: relationship.toEntity,
              foreignKey: relationship.foreignKey,
              localKey: relationship.localKey,
              joinType: 'inner',
              name: relationship.name,
            }
          : null,
        relatedFilters: [],
        primaryFilters: validSourceFilters,
        operations,
        derivedMetric: metricDef.id,
        relationshipFilter: null,
        limit: explicitLimit,
        sortDirection: sortDir,
        granularity: monthly ? 'month' : null,
        recoveryApplied: false,
        corrections: [],
      },
    };
  }

  return null;
}

/**
 * Inspect semantic validation errors and determine whether an exact, deterministic
 * schema-relationship correction exists without guessing unknown fields.
 */
export function attemptControlledRecovery({ intent, semanticResult, command = '' }) {
  if (semanticResult.valid) {
    return { recovered: false, intent, queryPlan: null, corrections: [] };
  }

  // Never recover when unsupported_requirements exist or entity itself is invalid/unsupported
  if (
    intent.unsupported_requirements?.length > 0 ||
    !['customers', 'orders', 'payments'].includes(intent.entity)
  ) {
    return { recovered: false, intent, queryPlan: null, corrections: [] };
  }

  // Refuse recovery if any filter itself fails validation on an unknown field
  const filterError = semanticResult.errors.some((err) => err.field && !err.operation);
  if (filterError) {
    return { recovered: false, intent, queryPlan: null, corrections: [] };
  }

  // Case 1: Cross-entity aggregation on customers using verified Order/Payment fields (Defect 1 pattern)
  if (intent.entity === 'customers') {
    const aggOps = intent.operations.filter((op) => op.type === 'aggregate');
    const sortOps = intent.operations.filter((op) => op.type === 'sort');

    const touchesOrderAmount = aggOps.some(
      (op) => op.field === 'totalAmount' || resolveDerivedMetric(op.alias || '', 'customers')?.id === 'customer_total_spending'
    );
    const touchesOrderCount = aggOps.some(
      (op) =>
        (op.aggregation === 'count' && (!op.field || op.field === 'orderId' || op.field === 'orders')) ||
        resolveDerivedMetric(op.alias || '', 'customers')?.id === 'customer_order_count'
    );
    const touchesPaymentAmount = aggOps.some(
      (op) => op.field === 'amount' || resolveDerivedMetric(op.alias || '', 'customers')?.id === 'customer_payment_volume'
    );

    const matchedMetric = touchesOrderAmount
      ? resolveDerivedMetric('total_spending', 'customers')
      : touchesPaymentAmount
        ? resolveDerivedMetric('payment_volume', 'customers')
        : touchesOrderCount
          ? resolveDerivedMetric('order_count', 'customers')
          : null;

    if (matchedMetric) {
      // Ensure every failing sort field corresponds to the derived metric alias or an aggregate alias
      const allowedDerivedSort = sortOps.every((op) => {
        if (!op.field) return false;
        if (aggOps.some((a) => a.alias && a.alias === op.field)) return true;
        return resolveDerivedMetric(op.field, 'customers')?.id === matchedMetric.id;
      });

      if (allowedDerivedSort) {
        const limit = sortOps.find((op) => op.limit)?.limit ?? extractExplicitTopLimit(command);
        const sortDir = sortOps[0]?.direction || matchedMetric.defaultSortDirection;

        const recoveredIntent = {
          ...intent,
          task_category: intent.task_category || 'DATA_ANALYSIS',
          query_objective: {
            metric: matchedMetric.id,
            group_by_entity: 'customers',
            relationship_filter: null,
            limit: limit ?? null,
            sort_direction: sortDir,
            comparison_dimension: null,
          },
        };

        const built = buildQueryPlanFromObjective({ intent: recoveredIntent, command });
        if (built?.supported) {
          const corrections = [
            `Mapped cross-entity "${matchedMetric.id}" aggregation from "customers" to verified source entity "${matchedMetric.sourceEntity}" grouped by "${matchedMetric.groupByField}".`,
          ];
          built.queryPlan.recoveryApplied = true;
          built.queryPlan.corrections = corrections;
          return {
            recovered: true,
            intent: {
              ...recoveredIntent,
              operations: built.queryPlan.operations,
            },
            queryPlan: built.queryPlan,
            corrections,
          };
        }
      }
    }
  }

  return { recovered: false, intent, queryPlan: null, corrections: [] };
}

function detectDroppedRelationshipFilter(intent, command = '') {
  if (
    intent.entity !== 'customers' ||
    intent.filters.length > 0 ||
    intent.operations.length > 0 ||
    intent.query_objective?.metric ||
    intent.query_objective?.relationship_filter ||
    intent.unsupported_requirements?.length > 0
  ) {
    return null;
  }

  const evidence = `${intent.interpretation_summary || ''} ${command}`.toLowerCase();
  if (/\bfailed\b/.test(evidence) && /\bpayments?\b/.test(evidence)) {
    return 'failed_payments';
  }
  if (/\bsuccessful\b/.test(evidence) && /\bpayments?\b/.test(evidence)) {
    return 'successful_payments';
  }
  if (/\b(no|without|zero)\b/.test(evidence) && /\borders?\b/.test(evidence)) {
    return 'no_orders';
  }
  if (/\bpending\b/.test(evidence) && /\borders?\b/.test(evidence)) {
    return 'pending_orders';
  }
  return null;
}

/**
 * Deterministic Query Planner entrypoint invoked before action planning.
 * Translates structured business objectives into validated query plans and applies
 * strictly schema-verified recovery when needed.
 */
export function resolveQueryPlan({ intent, semanticResult, command = '' }) {
  let effectiveIntent = intent;
  const droppedRel = detectDroppedRelationshipFilter(intent, command);
  if (droppedRel) {
    effectiveIntent = {
      ...intent,
      task_category: intent.task_category === 'BACKEND_DATA_QUERY' ? 'DATA_ANALYSIS' : intent.task_category,
      query_objective: {
        metric: null,
        group_by_entity: 'customers',
        relationship_filter: droppedRel,
        limit: intent.query_objective?.limit ?? null,
        sort_direction: intent.query_objective?.sort_direction ?? null,
        comparison_dimension: null,
      },
    };
  }

  if (effectiveIntent.query_objective) {
    const built = buildQueryPlanFromObjective({ intent: effectiveIntent, command });
    if (built && !built.supported) {
      return {
        valid: false,
        errors: built.errors,
        intent: effectiveIntent,
        queryPlan: null,
      };
    }
    if (built?.supported) {
      return {
        valid: true,
        errors: [],
        intent: {
          ...effectiveIntent,
          operations: built.queryPlan.operations,
        },
        queryPlan: built.queryPlan,
      };
    }
  }

  if (semanticResult && !semanticResult.valid) {
    const recovered = attemptControlledRecovery({ intent, semanticResult, command });
    if (recovered.recovered) {
      return {
        valid: true,
        errors: [],
        intent: recovered.intent,
        queryPlan: recovered.queryPlan,
        corrections: recovered.corrections,
      };
    }
  }

  return {
    valid: semanticResult ? semanticResult.valid : true,
    errors: semanticResult ? semanticResult.errors : [],
    intent,
    queryPlan: null,
  };
}
