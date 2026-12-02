import Customer from '../../models/Customer.js';
import Order from '../../models/Order.js';
import Payment from '../../models/Payment.js';

export const OPERATOR_BY_TYPE = Object.freeze({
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
});

const MODEL_DESCRIPTORS = Object.freeze([
  {
    entity: 'customers',
    modelName: 'Customer',
    model: Customer,
    primaryIdentifier: 'customerId',
    displayFields: ['customerId', 'name', 'email', 'accountStatus'],
  },
  {
    entity: 'orders',
    modelName: 'Order',
    model: Order,
    primaryIdentifier: 'orderId',
    displayFields: ['orderId', 'customer', 'totalAmount', 'status', 'createdAt'],
  },
  {
    entity: 'payments',
    modelName: 'Payment',
    model: Payment,
    primaryIdentifier: 'transactionId',
    displayFields: [
      'transactionId',
      'customer',
      'order',
      'amount',
      'currency',
      'status',
      'paymentMethod',
      'bankName',
      'failureReason',
      'transactionDate',
    ],
  },
]);

function allowedAggregationsForType(instance) {
  if (instance === 'Number') {
    return Object.freeze(['sum', 'avg', 'min', 'max', 'count']);
  }
  if (instance === 'Date') {
    return Object.freeze(['min', 'max', 'count']);
  }
  if (instance === 'Array') {
    return Object.freeze([]);
  }
  return Object.freeze(['count']);
}

function buildFieldDescriptor(pathName, schemaType) {
  const instance = schemaType.instance;
  const operators = OPERATOR_BY_TYPE[instance] ? Array.from(OPERATOR_BY_TYPE[instance]) : [];
  const enums =
    Array.isArray(schemaType.enumValues) && schemaType.enumValues.length > 0
      ? Object.freeze([...schemaType.enumValues])
      : null;
  const refModel = schemaType.options?.ref || null;

  return Object.freeze({
    path: pathName,
    instance,
    enums,
    isReference: Boolean(refModel),
    refModel,
    supportedOperators: Object.freeze(operators),
    sortable: instance !== 'Array',
    groupable: instance !== 'Array',
    aggregatableFunctions: allowedAggregationsForType(instance),
  });
}

function extractEntityFields(model) {
  const fieldMap = new Map();

  for (const [pathName, schemaType] of Object.entries(model.schema.paths)) {
    if (pathName === '__v') continue;

    fieldMap.set(pathName, buildFieldDescriptor(pathName, schemaType));

    if (schemaType.schema?.paths) {
      for (const [subPath, subType] of Object.entries(schemaType.schema.paths)) {
        if (subPath === '__v' || subPath === '_id') continue;
        const fullPath = `${pathName}.${subPath}`;
        fieldMap.set(fullPath, buildFieldDescriptor(fullPath, subType));
      }
    }
  }

  return fieldMap;
}

function buildRelationships(entitiesByName, modelNameToEntity) {
  const relationships = [];

  for (const [entityName, entityDef] of entitiesByName.entries()) {
    for (const fieldDef of entityDef.fields.values()) {
      if (!fieldDef.isReference || !fieldDef.refModel) continue;

      const targetEntity = modelNameToEntity.get(fieldDef.refModel);
      if (!targetEntity) continue;

      relationships.push(
        Object.freeze({
          name: `${entityName}_to_${targetEntity}`,
          fromEntity: entityName,
          toEntity: targetEntity,
          foreignKey: fieldDef.path,
          localKey: '_id',
          cardinality: 'many_to_one',
        })
      );

      relationships.push(
        Object.freeze({
          name: `${targetEntity}_to_${entityName}`,
          fromEntity: targetEntity,
          toEntity: entityName,
          foreignKey: fieldDef.path,
          localKey: '_id',
          inverse: true,
          cardinality: 'one_to_many',
        })
      );
    }
  }

  return Object.freeze(relationships);
}

const DERIVED_METRIC_DEFINITIONS = Object.freeze([
  {
    id: 'customer_total_spending',
    targetEntity: 'customers',
    sourceEntity: 'orders',
    groupByField: 'customer',
    aggregation: 'sum',
    sourceField: 'totalAmount',
    outputAlias: 'total_spending',
    defaultSortDirection: 'desc',
    aliases: Object.freeze([
      'total_spending',
      'customer_spending',
      'customer_total_spending',
      'spending',
      'purchase_value',
      'total_purchase_value',
      'customer_revenue',
      'total_sales_per_customer',
      'sales_per_customer',
      'spending_per_customer',
      'total_sales',
      'total_purchases',
      'lifetime_value',
      'biggest_customers',
      'highest_spending',
    ]),
    description: 'Total spending per customer computed by summing Order.totalAmount grouped by Order.customer.',
  },
  {
    id: 'customer_order_count',
    targetEntity: 'customers',
    sourceEntity: 'orders',
    groupByField: 'customer',
    aggregation: 'count',
    sourceField: null,
    outputAlias: 'order_count',
    defaultSortDirection: 'desc',
    aliases: Object.freeze([
      'order_count',
      'customer_order_count',
      'number_of_orders',
      'orders_per_customer',
      'total_orders',
      'highest_orders',
    ]),
    description: 'Order count per customer computed from Order records grouped by Order.customer.',
  },
  {
    id: 'customer_payment_volume',
    targetEntity: 'customers',
    sourceEntity: 'payments',
    groupByField: 'customer',
    aggregation: 'sum',
    sourceField: 'amount',
    outputAlias: 'payment_volume',
    defaultSortDirection: 'desc',
    aliases: Object.freeze([
      'payment_volume',
      'total_payment_volume',
      'total_payments_amount',
    ]),
    description: 'Total payment amount per customer computed by summing Payment.amount grouped by Payment.customer.',
  },
  {
    id: 'total_revenue',
    targetEntity: 'orders',
    sourceEntity: 'orders',
    groupByField: null,
    aggregation: 'sum',
    sourceField: 'totalAmount',
    outputAlias: 'total_revenue',
    defaultSortDirection: 'desc',
    aliases: Object.freeze([
      'revenue',
      'total_revenue',
      'monthly_revenue',
      'gross_revenue',
      'company_revenue',
      'sales_revenue',
    ]),
    description: 'Aggregate order revenue computed by summing Order.totalAmount.',
  },
  {
    id: 'failed_payment_count',
    targetEntity: 'payments',
    sourceEntity: 'payments',
    groupByField: 'failureReason',
    aggregation: 'count',
    sourceField: null,
    outputAlias: 'failed_payment_count',
    defaultSortDirection: 'desc',
    aliases: Object.freeze(['failed_payment_count', 'failure_count', 'failures_by_reason']),
    description: 'Count of Payment records matching failure criteria grouped by failureReason or dimension.',
  },
]);

const RELATIONSHIP_FILTER_TEMPLATES = Object.freeze({
  no_orders: Object.freeze({
    id: 'no_orders',
    targetEntity: 'customers',
    relatedEntity: 'orders',
    foreignKey: 'customer',
    localKey: '_id',
    joinType: 'left_anti',
    relatedFilters: Object.freeze([]),
    description: 'Customers with zero associated order records.',
  }),
  has_orders: Object.freeze({
    id: 'has_orders',
    targetEntity: 'customers',
    relatedEntity: 'orders',
    foreignKey: 'customer',
    localKey: '_id',
    joinType: 'inner',
    relatedFilters: Object.freeze([]),
    description: 'Customers with one or more associated order records.',
  }),
  pending_orders: Object.freeze({
    id: 'pending_orders',
    targetEntity: 'customers',
    relatedEntity: 'orders',
    foreignKey: 'customer',
    localKey: '_id',
    joinType: 'inner',
    relatedFilters: Object.freeze([
      Object.freeze({
        field: 'status',
        operator: 'equals',
        value: 'pending',
        raw_expression: null,
      }),
    ]),
    description: 'Customers with associated pending order records.',
  }),
  failed_payments: Object.freeze({
    id: 'failed_payments',
    targetEntity: 'customers',
    relatedEntity: 'payments',
    foreignKey: 'customer',
    localKey: '_id',
    joinType: 'inner',
    relatedFilters: Object.freeze([
      Object.freeze({
        field: 'status',
        operator: 'equals',
        value: 'failed',
        raw_expression: null,
      }),
    ]),
    description: 'Customers linked to failed payment transactions.',
  }),
  successful_payments: Object.freeze({
    id: 'successful_payments',
    targetEntity: 'customers',
    relatedEntity: 'payments',
    foreignKey: 'customer',
    localKey: '_id',
    joinType: 'inner',
    relatedFilters: Object.freeze([
      Object.freeze({
        field: 'status',
        operator: 'equals',
        value: 'successful',
        raw_expression: null,
      }),
    ]),
    description: 'Customers linked to successful payment transactions.',
  }),
});

function verifyRegistryAgainstModels(entitiesByName, relationships) {
  for (const metric of DERIVED_METRIC_DEFINITIONS) {
    const sourceDef = entitiesByName.get(metric.sourceEntity);
    if (!sourceDef) {
      throw new Error(`Schema registry integrity error: unknown sourceEntity "${metric.sourceEntity}" in metric "${metric.id}".`);
    }
    if (!entitiesByName.has(metric.targetEntity)) {
      throw new Error(`Schema registry integrity error: unknown targetEntity "${metric.targetEntity}" in metric "${metric.id}".`);
    }
    if (metric.groupByField && !sourceDef.fields.has(metric.groupByField)) {
      throw new Error(`Schema registry integrity error: unknown groupByField "${metric.groupByField}" on "${metric.sourceEntity}".`);
    }
    if (metric.sourceField && !sourceDef.fields.has(metric.sourceField)) {
      throw new Error(`Schema registry integrity error: unknown sourceField "${metric.sourceField}" on "${metric.sourceEntity}".`);
    }
    if (metric.targetEntity !== metric.sourceEntity) {
      const hasRel = relationships.some(
        (rel) => rel.fromEntity === metric.sourceEntity && rel.toEntity === metric.targetEntity && rel.foreignKey === metric.groupByField
      );
      if (!hasRel) {
        throw new Error(`Schema registry integrity error: missing relationship ${metric.sourceEntity}.${metric.groupByField} -> ${metric.targetEntity}.`);
      }
    }
  }

  for (const relFilter of Object.values(RELATIONSHIP_FILTER_TEMPLATES)) {
    const relatedDef = entitiesByName.get(relFilter.relatedEntity);
    if (!relatedDef || !relatedDef.fields.has(relFilter.foreignKey)) {
      throw new Error(`Schema registry integrity error: invalid relationship filter "${relFilter.id}".`);
    }
    for (const f of relFilter.relatedFilters) {
      if (!relatedDef.fields.has(f.field)) {
        throw new Error(`Schema registry integrity error: invalid relatedFilter field "${f.field}" on "${relFilter.relatedEntity}".`);
      }
    }
  }
}

function buildRegistry() {
  const entitiesByName = new Map();
  const modelNameToEntity = new Map();

  for (const descriptor of MODEL_DESCRIPTORS) {
    const fields = extractEntityFields(descriptor.model);
    const collectionName = descriptor.model.collection?.name || descriptor.entity;
    modelNameToEntity.set(descriptor.modelName, descriptor.entity);

    entitiesByName.set(
      descriptor.entity,
      Object.freeze({
        entity: descriptor.entity,
        modelName: descriptor.modelName,
        collection: collectionName,
        primaryIdentifier: descriptor.primaryIdentifier,
        displayFields: Object.freeze([...descriptor.displayFields]),
        fields,
      })
    );
  }

  const relationships = buildRelationships(entitiesByName, modelNameToEntity);
  verifyRegistryAgainstModels(entitiesByName, relationships);

  const entityFieldMaps = Object.fromEntries(
    Array.from(entitiesByName.entries()).map(([entity, def]) => [entity, def.fields])
  );

  return Object.freeze({
    entities: entitiesByName,
    entityFieldMaps,
    relationships,
    derivedMetrics: DERIVED_METRIC_DEFINITIONS,
    relationshipFilters: RELATIONSHIP_FILTER_TEMPLATES,
  });
}

const REGISTRY = buildRegistry();

function normalizeToken(value) {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export function getSchemaRegistry() {
  return REGISTRY;
}

export function getSupportedEntities() {
  return Array.from(REGISTRY.entities.keys());
}

export function getEntityDefinition(entity) {
  return REGISTRY.entities.get(entity) || null;
}

export function getEntityFieldMap(entity) {
  return REGISTRY.entityFieldMaps[entity] || null;
}

export function getFieldDefinition(entity, fieldName) {
  const fieldMap = getEntityFieldMap(entity);
  return fieldMap ? fieldMap.get(fieldName) || null : null;
}

export function getRelationshipPath(fromEntity, toEntity) {
  return REGISTRY.relationships.find(
    (rel) => rel.fromEntity === fromEntity && rel.toEntity === toEntity
  ) || null;
}

export function getRelationshipFilterTemplate(filterKey) {
  const normalized = normalizeToken(filterKey);
  return REGISTRY.relationshipFilters[normalized] || null;
}

export function resolveDerivedMetric(metricNameOrAlias, targetEntity = null) {
  const normalized = normalizeToken(metricNameOrAlias);
  if (!normalized) return null;

  for (const metric of REGISTRY.derivedMetrics) {
    const matchesAlias =
      metric.id === normalized ||
      metric.outputAlias === normalized ||
      metric.aliases.includes(normalized);
    if (!matchesAlias) continue;

    if (!targetEntity || metric.targetEntity === targetEntity || metric.sourceEntity === targetEntity) {
      return metric;
    }
  }

  return null;
}

export function isKnownDerivedOutputAlias(aliasName) {
  const normalized = normalizeToken(aliasName);
  if (!normalized) return false;
  return REGISTRY.derivedMetrics.some(
    (m) => m.outputAlias === normalized || m.id === normalized
  );
}

export function getOperatorSetForType(instanceType) {
  return OPERATOR_BY_TYPE[instanceType] || null;
}

export { REGISTRY as SCHEMA_REGISTRY };
