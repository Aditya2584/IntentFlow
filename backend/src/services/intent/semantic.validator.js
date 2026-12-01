import Customer from '../../models/Customer.js';
import Order from '../../models/Order.js';
import Payment from '../../models/Payment.js';
import {
  AGGREGATION_TYPES,
  DELIVERY_DESTINATIONS,
  OPERATION_TYPES,
  REPORT_FORMATS,
} from './intent.schema.js';

const ENTITY_MODELS = {
  customers: Customer,
  orders: Order,
  payments: Payment,
};

const OPERATOR_BY_TYPE = {
  Number: new Set([
    'equals',
    'not_equals',
    'greater_than',
    'less_than',
    'greater_than_or_equal',
    'less_than_or_equal',
    'between',
  ]),
  String: new Set(['equals', 'not_equals', 'contains']),
  Date: new Set([
    'equals',
    'not_equals',
    'greater_than',
    'less_than',
    'greater_than_or_equal',
    'less_than_or_equal',
    'between',
  ]),
  ObjectId: new Set(['equals', 'not_equals']),
  Boolean: new Set(['equals', 'not_equals']),
};

const VAGUE_DATE_PATTERN = /\b(recent|recently|lately|soon|sometime|earlier|a while ago)\b/i;
const MEANINGFUL_DATE_PATTERN =
  /(\d|today|yesterday|tomorrow|last|past|this|next|week|month|year|day|hour|minute|am|pm|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|between|since|before|after)/i;

const SUPPORTED_OPERATIONS = new Set(OPERATION_TYPES);
const SUPPORTED_FORMATS = new Set(REPORT_FORMATS);
const SUPPORTED_DESTINATIONS = new Set(DELIVERY_DESTINATIONS);
const SUPPORTED_AGGREGATIONS = new Set(AGGREGATION_TYPES);

/**
 * Introspect a Mongoose model schema into a lookup map of allowed fields and metadata.
 */
function buildFieldMap(model) {
  const fieldMap = new Map();

  for (const [pathName, schemaType] of Object.entries(model.schema.paths)) {
    if (pathName === '__v') {
      continue;
    }

    fieldMap.set(pathName, {
      path: pathName,
      instance: schemaType.instance,
      enums: Array.isArray(schemaType.enumValues) && schemaType.enumValues.length > 0
        ? schemaType.enumValues
        : null,
    });

    if (schemaType.schema?.paths) {
      for (const [subPath, subType] of Object.entries(schemaType.schema.paths)) {
        if (subPath === '__v' || subPath === '_id') {
          continue;
        }
        const fullPath = `${pathName}.${subPath}`;
        fieldMap.set(fullPath, {
          path: fullPath,
          instance: subType.instance,
          enums: Array.isArray(subType.enumValues) && subType.enumValues.length > 0
            ? subType.enumValues
            : null,
        });
      }
    }
  }

  return fieldMap;
}

const ENTITY_FIELD_MAPS = Object.fromEntries(
  Object.entries(ENTITY_MODELS).map(([entity, model]) => [entity, buildFieldMap(model)])
);

function normalizeString(val) {
  return typeof val === 'string' ? val.trim().toLowerCase() : val;
}

function validateDateExpression(expr) {
  if (typeof expr !== 'string' || expr.trim().length === 0) {
    return { valid: false, vague: false };
  }

  if (VAGUE_DATE_PATTERN.test(expr)) {
    return { valid: false, vague: true };
  }

  if (!MEANINGFUL_DATE_PATTERN.test(expr)) {
    return { valid: false, vague: false };
  }

  return { valid: true, vague: false };
}

function validateFilterValue(filter, fieldMeta, errors, vagueDateFilters) {
  const { field, operator, value, raw_expression: rawExpression } = filter;
  const fieldType = fieldMeta.instance;

  if (fieldType === 'Number') {
    if (operator === 'between') {
      if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        typeof value[0] !== 'number' ||
        typeof value[1] !== 'number' ||
        !Number.isFinite(value[0]) ||
        !Number.isFinite(value[1])
      ) {
        errors.push({
          field,
          message: `Filter on numeric field "${field}" with operator "between" requires two numeric bounds.`,
        });
      }
      return;
    }

    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push({
        field,
        message: `Filter on numeric field "${field}" requires a numeric value.`,
      });
    }
    return;
  }

  if (fieldType === 'String') {
    if (typeof value !== 'string' || value.trim().length === 0) {
      errors.push({
        field,
        message: `Filter on string field "${field}" requires a non-empty string value.`,
      });
      return;
    }

    if (fieldMeta.enums && (operator === 'equals' || operator === 'not_equals')) {
      const matched = fieldMeta.enums.some(
        (allowed) => allowed.toLowerCase() === value.trim().toLowerCase()
      );
      if (!matched) {
        errors.push({
          field,
          message: `Invalid value "${value}" for "${field}". Allowed values: ${fieldMeta.enums.join(', ')}.`,
        });
      }
    }
    return;
  }

  if (fieldType === 'Date') {
    const expressions = operator === 'between' && Array.isArray(value) ? value : [value];
    const allStrings = expressions.every((v) => typeof v === 'string' && v.trim().length > 0);

    if (!allStrings && !rawExpression) {
      errors.push({
        field,
        message: `Date filter on "${field}" requires a valid date or time expression.`,
      });
      return;
    }

    const candidates = rawExpression ? [rawExpression, ...expressions] : expressions;
    for (const candidate of candidates) {
      if (typeof candidate !== 'string') continue;
      const check = validateDateExpression(candidate);
      if (check.vague) {
        vagueDateFilters.push({
          field,
          expression: candidate,
          message: `Date expression "${candidate}" on "${field}" is too ambiguous.`,
        });
        return;
      }
    }

    const hasMeaningful = candidates.some(
      (candidate) => typeof candidate === 'string' && validateDateExpression(candidate).valid
    );
    if (!hasMeaningful) {
      errors.push({
        field,
        message: `Date filter on "${field}" does not contain a recognizable date or time expression.`,
      });
    }
    return;
  }

  if (fieldType === 'ObjectId' && (typeof value !== 'string' || value.trim().length === 0)) {
    errors.push({
      field,
      message: `Reference filter on "${field}" requires a string identifier.`,
    });
  }
}

function detectFilterConflicts(filters, fieldMap) {
  const conflicts = [];
  const filtersByField = new Map();

  for (const filter of filters) {
    if (!filtersByField.has(filter.field)) {
      filtersByField.set(filter.field, []);
    }
    filtersByField.get(filter.field).push(filter);
  }

  for (const [field, fieldFilters] of filtersByField.entries()) {
    const fieldMeta = fieldMap.get(field);
    if (!fieldMeta) continue;

    // 1. Contradictory equality / inequality conditions on the same field
    const equalsValues = fieldFilters
      .filter((f) => f.operator === 'equals')
      .map((f) => f.value);
    const notEqualsValues = fieldFilters
      .filter((f) => f.operator === 'not_equals')
      .map((f) => f.value);

    const uniqueEquals = new Map();
    for (const val of equalsValues) {
      const key = String(normalizeString(val));
      if (!uniqueEquals.has(key)) {
        uniqueEquals.set(key, val);
      }
    }

    if (uniqueEquals.size > 1) {
      conflicts.push({
        type: 'conflicting_equals',
        field,
        values: Array.from(uniqueEquals.values()),
        message: `Conflicting equality conditions on "${field}": ${Array.from(uniqueEquals.values()).join(' and ')}.`,
      });
    }

    for (const eqVal of equalsValues) {
      for (const neqVal of notEqualsValues) {
        if (normalizeString(eqVal) === normalizeString(neqVal)) {
          conflicts.push({
            type: 'equals_and_not_equals',
            field,
            values: [eqVal, neqVal],
            message: `Contradictory conditions on "${field}": both equals and not_equals "${eqVal}".`,
          });
        }
      }
    }

    // 2. Numeric range contradictions (e.g., amount > 5000 AND amount < 1000, or between [max, min])
    if (fieldMeta.instance === 'Number') {
      let lowerBound = -Infinity;
      let lowerInclusive = true;
      let upperBound = Infinity;
      let upperInclusive = true;

      for (const filter of fieldFilters) {
        const { operator, value } = filter;

        if (operator === 'between' && Array.isArray(value)) {
          if (value[0] > value[1]) {
            conflicts.push({
              type: 'invalid_numeric_range',
              field,
              values: value,
              message: `Invalid numeric range on "${field}": lower bound (${value[0]}) exceeds upper bound (${value[1]}).`,
            });
          } else {
            if (value[0] > lowerBound) {
              lowerBound = value[0];
              lowerInclusive = true;
            }
            if (value[1] < upperBound) {
              upperBound = value[1];
              upperInclusive = true;
            }
          }
        } else if (typeof value === 'number') {
          if (operator === 'greater_than' && (value > lowerBound || (value === lowerBound && lowerInclusive))) {
            lowerBound = value;
            lowerInclusive = false;
          } else if (operator === 'greater_than_or_equal' && value > lowerBound) {
            lowerBound = value;
            lowerInclusive = true;
          } else if (operator === 'less_than' && (value < upperBound || (value === upperBound && upperInclusive))) {
            upperBound = value;
            upperInclusive = false;
          } else if (operator === 'less_than_or_equal' && value < upperBound) {
            upperBound = value;
            upperInclusive = true;
          } else if (operator === 'equals') {
            if (value > lowerBound) {
              lowerBound = value;
              lowerInclusive = true;
            }
            if (value < upperBound) {
              upperBound = value;
              upperInclusive = true;
            }
          }
        }
      }

      if (lowerBound > upperBound || (lowerBound === upperBound && (!lowerInclusive || !upperInclusive))) {
        conflicts.push({
          type: 'conflicting_numeric_range',
          field,
          message: `Conflicting numeric conditions on "${field}" leave no valid matching range.`,
        });
      }
    }
  }

  return conflicts;
}

function validateOperations(operations, fieldMap, errors) {
  for (const op of operations) {
    if (!SUPPORTED_OPERATIONS.has(op.type)) {
      errors.push({
        operation: op.type,
        message: `Operation "${op.type}" is not supported.`,
      });
      continue;
    }

    if (op.type === 'sort' || op.type === 'group') {
      if (!op.field) {
        errors.push({
          operation: op.type,
          field: null,
          message: `Cannot ${op.type} because no valid field was specified or the requested field is unsupported.`,
        });
        continue;
      }

      const fieldMeta = fieldMap.get(op.field);
      if (!fieldMeta) {
        errors.push({
          operation: op.type,
          field: op.field,
          message: `Cannot ${op.type} by unknown field "${op.field}".`,
        });
      } else if (op.type === 'group' && fieldMeta.instance === 'Array') {
        errors.push({
          operation: op.type,
          field: op.field,
          message: `Cannot group directly by array field "${op.field}".`,
        });
      }
      continue;
    }

    if (op.type === 'aggregate') {
      if (!SUPPORTED_AGGREGATIONS.has(op.aggregation)) {
        errors.push({
          operation: op.type,
          message: `Aggregation "${op.aggregation}" is not supported.`,
        });
        continue;
      }

      if (op.aggregation === 'count') {
        if (op.field !== null && !fieldMap.has(op.field)) {
          errors.push({
            operation: op.type,
            field: op.field,
            message: `Cannot aggregate unknown field "${op.field}".`,
          });
        }
        continue;
      }

      if (!op.field) {
        errors.push({
          operation: op.type,
          message: `Aggregation "${op.aggregation}" requires a target field.`,
        });
        continue;
      }

      const fieldMeta = fieldMap.get(op.field);
      if (!fieldMeta) {
        errors.push({
          operation: op.type,
          field: op.field,
          message: `Cannot aggregate unknown field "${op.field}".`,
        });
        continue;
      }

      if ((op.aggregation === 'sum' || op.aggregation === 'avg') && fieldMeta.instance !== 'Number') {
        errors.push({
          operation: op.type,
          field: op.field,
          message: `Aggregation "${op.aggregation}" is only supported on numeric fields, not "${op.field}" (${fieldMeta.instance}).`,
        });
      }

      if (
        (op.aggregation === 'min' || op.aggregation === 'max') &&
        fieldMeta.instance !== 'Number' &&
        fieldMeta.instance !== 'Date'
      ) {
        errors.push({
          operation: op.type,
          field: op.field,
          message: `Aggregation "${op.aggregation}" is only supported on numeric or date fields, not "${op.field}".`,
        });
      }
      continue;
    }

    if (op.type === 'generate_report' || op.type === 'format_report') {
      if (op.format !== null && !SUPPORTED_FORMATS.has(op.format)) {
        errors.push({
          operation: op.type,
          message: `Report format "${op.format}" is not supported.`,
        });
      }
      if (op.formatting?.output_format && !SUPPORTED_FORMATS.has(op.formatting.output_format)) {
        errors.push({
          operation: op.type,
          message: `Output report format "${op.formatting.output_format}" is not supported.`,
        });
      }
    }
  }
}

/**
 * Validate business semantics of a Zod-validated intent against Mongoose schemas.
 * Does not modify the database or execute user queries.
 */
export function validateSemantics(intentData) {
  const errors = [];
  const vagueDateFilters = [];
  const unsupportedRequirements = [...intentData.unsupported_requirements];

  const fieldMap = ENTITY_FIELD_MAPS[intentData.entity];

  if (!fieldMap) {
    if (intentData.intent === 'unsupported' || unsupportedRequirements.length > 0) {
      if (unsupportedRequirements.length === 0) {
        unsupportedRequirements.push(
          `Entity "${intentData.entity}" is not supported. Supported entities are: payments, orders, customers.`
        );
      }
      return {
        valid: true,
        errors: [],
        conflicts: [],
        vagueDateFilters: [],
        unsupportedRequirements,
      };
    }

    errors.push({
      field: 'entity',
      message: `Entity "${intentData.entity}" does not exist in IntentFlow. Supported entities: payments, orders, customers.`,
    });

    return {
      valid: false,
      errors,
      conflicts: [],
      vagueDateFilters: [],
      unsupportedRequirements,
    };
  }

  for (const filter of intentData.filters) {
    const fieldMeta = fieldMap.get(filter.field);
    if (!fieldMeta) {
      errors.push({
        field: filter.field,
        message: `Field "${filter.field}" does not exist on entity "${intentData.entity}".`,
      });
      continue;
    }

    const allowedOperators = OPERATOR_BY_TYPE[fieldMeta.instance];
    if (!allowedOperators || !allowedOperators.has(filter.operator)) {
      errors.push({
        field: filter.field,
        operator: filter.operator,
        message: `Operator "${filter.operator}" is not compatible with field "${filter.field}" (${fieldMeta.instance}).`,
      });
      continue;
    }

    validateFilterValue(filter, fieldMeta, errors, vagueDateFilters);
  }

  const conflicts = detectFilterConflicts(intentData.filters, fieldMap);

  validateOperations(intentData.operations, fieldMap, errors);

  const { delivery } = intentData;
  if (delivery.requested && delivery.destination) {
    if (!SUPPORTED_DESTINATIONS.has(delivery.destination)) {
      errors.push({
        field: 'delivery.destination',
        message: `Delivery destination "${delivery.destination}" is not recognized.`,
      });
    } else if (delivery.destination === 'other') {
      const label = delivery.destination_label || 'unspecified external system';
      const alreadyListed = unsupportedRequirements.some((item) =>
        item.toLowerCase().includes(label.toLowerCase())
      );
      if (!alreadyListed) {
        unsupportedRequirements.push(`Delivery destination "${label}" is not currently supported.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    conflicts,
    vagueDateFilters,
    unsupportedRequirements,
  };
}

export { ENTITY_FIELD_MAPS };
