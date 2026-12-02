import mongoose from 'mongoose';
import Payment from '../../models/Payment.js';
import Order from '../../models/Order.js';
import Customer from '../../models/Customer.js';

export const READ_ONLY_BACKEND_TOOL_IDS = Object.freeze([
  'data.fetch',
  'data.sort',
  'data.group',
  'data.aggregate',
  'data.compare',
  'data.correlate',
  'report.generate',
  'report.format',
]);

const READ_ONLY_BACKEND_TOOL_SET = new Set(READ_ONLY_BACKEND_TOOL_IDS);

export function isReadOnlyBackendTool(toolId) {
  return typeof toolId === 'string' && READ_ONLY_BACKEND_TOOL_SET.has(toolId);
}

const ENTITY_MODEL_MAP = Object.freeze({
  payments: Payment,
  orders: Order,
  customers: Customer,
});

function createBackendToolError(message, code = 'BACKEND_TOOL_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function buildMongoFilter(filters = []) {
  const query = {};
  for (const f of Array.isArray(filters) ? filters : []) {
    if (!f?.field) continue;
    const op = f.operator || 'equals';
    if (op === 'eq' || op === 'equals') query[f.field] = f.value;
    else if (op === 'ne' || op === 'not_equals') query[f.field] = { $ne: f.value };
    else if (op === 'gt' || op === 'greater_than') query[f.field] = { $gt: f.value };
    else if (op === 'gte' || op === 'greater_than_or_equal') query[f.field] = { $gte: f.value };
    else if (op === 'lt' || op === 'less_than') query[f.field] = { $lt: f.value };
    else if (op === 'lte' || op === 'less_than_or_equal') query[f.field] = { $lte: f.value };
    else if (op === 'in' && Array.isArray(f.value)) query[f.field] = { $in: f.value };
    else if (op === 'contains' && typeof f.value === 'string') {
      query[f.field] = { $regex: f.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }
  }
  return query;
}

function applyInMemoryFilters(records = [], filters = []) {
  return records.filter((rec) => {
    for (const f of Array.isArray(filters) ? filters : []) {
      if (!f?.field) continue;
      const val = rec?.[f.field];
      const op = f.operator || 'equals';
      if ((op === 'eq' || op === 'equals') && val !== f.value) return false;
      if ((op === 'ne' || op === 'not_equals') && val === f.value) return false;
      if ((op === 'gt' || op === 'greater_than') && !(Number(val) > Number(f.value))) return false;
      if ((op === 'gte' || op === 'greater_than_or_equal') && !(Number(val) >= Number(f.value))) return false;
      if ((op === 'lt' || op === 'less_than') && !(Number(val) < Number(f.value))) return false;
      if ((op === 'lte' || op === 'less_than_or_equal') && !(Number(val) <= Number(f.value))) return false;
      if (op === 'in' && Array.isArray(f.value) && !f.value.includes(val)) return false;
      if (op === 'contains' && !String(val || '').toLowerCase().includes(String(f.value || '').toLowerCase())) {
        return false;
      }
    }
    return true;
  });
}

function getFieldValue(record, field) {
  if (!record || typeof record !== 'object' || !field) return undefined;
  if (Object.prototype.hasOwnProperty.call(record, field)) return record[field];
  if (field.includes('.')) {
    return field.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), record);
  }
  return undefined;
}

function extractRecordsFromUpstream(upstream) {
  if (Array.isArray(upstream)) return upstream;
  if (Array.isArray(upstream?.records)) return upstream.records;
  if (Array.isArray(upstream?.groups)) return upstream.groups;
  if (Array.isArray(upstream?.aggregates)) return upstream.aggregates;
  if (Array.isArray(upstream?.structuredSources)) return upstream.structuredSources;
  if (upstream?.extracted && typeof upstream.extracted === 'object') return [upstream.extracted];
  if (upstream && typeof upstream === 'object' && (upstream.url || upstream.title || upstream.content)) {
    return [upstream];
  }
  return [];
}

async function executeDataFetch({ node, options }) {
  const entity = node.inputs?.entity;
  const filters = Array.isArray(node.inputs?.filters) ? node.inputs.filters : [];
  if (!ENTITY_MODEL_MAP[entity]) {
    throw createBackendToolError(`Unsupported entity "${entity}" for data.fetch.`, 'UNSUPPORTED_ENTITY');
  }

  let records;
  if (typeof options?.dataProvider === 'function') {
    const raw = await options.dataProvider({ entity, filters, node });
    if (!Array.isArray(raw)) {
      throw createBackendToolError('dataProvider must return an array of records.', 'INVALID_DATA_PROVIDER_RESPONSE');
    }
    records = applyInMemoryFilters(raw, filters);
  } else {
    if (mongoose.connection.readyState !== 1) {
      throw createBackendToolError(
        'Database connection is not active and no dataProvider was configured.',
        'DATABASE_UNAVAILABLE'
      );
    }
    const Model = ENTITY_MODEL_MAP[entity];
    records = await Model.find(buildMongoFilter(filters)).limit(100).select('-__v').lean();
  }

  return {
    entity,
    records,
    count: records.length,
  };
}

function executeDataSort({ node, resolvedInputs }) {
  const upstream = resolvedInputs?.inputDataRef ?? resolvedInputs?.inputRef;
  if (upstream === undefined || upstream === null) {
    throw createBackendToolError('Missing upstream records for data.sort.', 'MISSING_UPSTREAM_OUTPUT');
  }
  const records = [...extractRecordsFromUpstream(upstream)];
  const field = node.inputs?.field;
  const dir = node.inputs?.direction === 'asc' ? 1 : -1;

  records.sort((a, b) => {
    const va = getFieldValue(a, field);
    const vb = getFieldValue(b, field);
    if (va === vb) return 0;
    if (va === undefined || va === null) return 1;
    if (vb === undefined || vb === null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb)) * dir;
  });

  const limited = Number.isInteger(node.inputs?.limit) ? records.slice(0, node.inputs.limit) : records;
  return {
    records: limited,
    count: limited.length,
  };
}

function executeDataGroup({ node, resolvedInputs }) {
  const upstream = resolvedInputs?.inputDataRef ?? resolvedInputs?.inputRef;
  if (upstream === undefined || upstream === null) {
    throw createBackendToolError('Missing upstream records for data.group.', 'MISSING_UPSTREAM_OUTPUT');
  }
  const records = extractRecordsFromUpstream(upstream);
  const field = node.inputs?.field;
  const buckets = new Map();

  for (const rec of records) {
    const keyVal = getFieldValue(rec, field);
    const key = keyVal === undefined || keyVal === null ? 'unknown' : String(keyVal);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(rec);
  }

  const groups = Array.from(buckets.entries()).map(([groupKey, items]) => ({
    groupKey,
    count: items.length,
    records: items,
  }));

  return {
    groups,
    count: groups.length,
  };
}

function executeDataAggregate({ node, resolvedInputs }) {
  const upstream = resolvedInputs?.inputDataRef ?? resolvedInputs?.inputRef;
  if (upstream === undefined || upstream === null) {
    throw createBackendToolError('Missing upstream records for data.aggregate.', 'MISSING_UPSTREAM_OUTPUT');
  }
  const fn = node.inputs?.function || 'count';
  const field = node.inputs?.field || null;
  const alias = node.inputs?.alias || `${fn}_${field || 'records'}`;
  const raw = extractRecordsFromUpstream(upstream);

  const computeValue = (items) => {
    if (fn === 'count') return items.length;
    const nums = items.map((r) => Number(getFieldValue(r, field))).filter((n) => !Number.isNaN(n));
    if (nums.length === 0) return 0;
    if (fn === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (fn === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
    if (fn === 'min') return Math.min(...nums);
    if (fn === 'max') return Math.max(...nums);
    return nums.length;
  };

  let aggregates;
  if (raw.length > 0 && raw[0] && typeof raw[0] === 'object' && Array.isArray(raw[0].records)) {
    aggregates = raw.map((g) => ({
      groupKey: g.groupKey,
      [alias]: computeValue(g.records),
    }));
  } else {
    aggregates = [{ [alias]: computeValue(raw) }];
  }

  return {
    aggregates,
    count: aggregates.length,
  };
}

function executeDataCompare({ node, resolvedInputs }) {
  const inputsList = Array.isArray(resolvedInputs?.inputRefs)
    ? resolvedInputs.inputRefs
    : resolvedInputs?.inputRef
      ? [resolvedInputs.inputRef]
      : [];
  if (inputsList.length < 2) {
    throw createBackendToolError('data.compare requires at least 2 upstream inputs.', 'MISSING_UPSTREAM_OUTPUT');
  }

  const normalizedSources = inputsList.map((src, idx) => ({
    sourceIndex: idx + 1,
    items: extractRecordsFromUpstream(src),
    raw: src,
  }));

  const extractedUrls = normalizedSources
    .map((s) => s.items[0]?.url || s.items[0]?.sourceUrl || null)
    .filter(Boolean)
    .map((u) => u.replace(/\/$/, '').toLowerCase());
  if (extractedUrls.length >= 2 && new Set(extractedUrls).size < extractedUrls.length) {
    throw createBackendToolError(
      'Cannot compare duplicate product datasets from the same source URL.',
      'DUPLICATE_COMPARISON_SOURCE'
    );
  }

  const dimensions = Array.isArray(node.inputs?.comparisonDimensions) ? node.inputs.comparisonDimensions : [];

  return {
    comparisonTable: {
      columns: ['Source', 'Item Count', ...(dimensions.length > 0 ? dimensions : ['Preview'])],
      rows: normalizedSources.map((s) => ({
        source: s.items[0]?.title || s.items[0]?.subjectName || `Source ${s.sourceIndex}`,
        url: s.items[0]?.url || s.items[0]?.sourceUrl || null,
        itemCount: s.items.length,
        preview: s.items[0] || s.raw,
      })),
    },
    differences: normalizedSources.map((s) => {
      const label = s.items[0]?.title || s.items[0]?.subjectName || `Source ${s.sourceIndex}`;
      const snippet = s.items[0]?.content ? String(s.items[0].content).slice(0, 140) : `${s.items.length} record(s)`;
      return `${label}: ${snippet}`;
    }),
    summary: `Compared ${normalizedSources.length} distinct sources for "${node.inputs?.objective || 'comparison'}".`,
    sourceCount: normalizedSources.length,
  };
}

function executeDataCorrelate({ node, resolvedInputs }) {
  const inputsList = Array.isArray(resolvedInputs?.inputRefs)
    ? resolvedInputs.inputRefs
    : resolvedInputs?.inputRef
      ? [resolvedInputs.inputRef]
      : [];
  if (inputsList.length === 0) {
    throw createBackendToolError('data.correlate requires at least 1 upstream input.', 'MISSING_UPSTREAM_OUTPUT');
  }

  const targetId = node.inputs?.targetIdentifier || null;
  const findings = [];
  let totalItems = 0;

  inputsList.forEach((src, idx) => {
    const items = extractRecordsFromUpstream(src);
    totalItems += items.length;
    const matched = targetId
      ? items.filter((item) => JSON.stringify(item).toLowerCase().includes(targetId.toLowerCase()))
      : items;
    findings.push({
      sourceIndex: idx + 1,
      totalItems: items.length,
      matchedCount: matched.length,
      matchedItems: matched.slice(0, 10),
    });
  });

  return {
    findings,
    matches: findings.flatMap((f) => f.matchedItems),
    summary: `Correlated ${inputsList.length} source(s) (${totalItems} total items) for "${node.inputs?.objective || 'correlation'}".`,
    sourceCount: inputsList.length,
  };
}

function executeReportGenerate({ node, resolvedInputs }) {
  const upstream = resolvedInputs?.inputDataRef ?? resolvedInputs?.inputRef;
  if (upstream === undefined || upstream === null) {
    throw createBackendToolError('Missing upstream dataset for report.generate.', 'MISSING_UPSTREAM_OUTPUT');
  }
  const records = extractRecordsFromUpstream(upstream);
  const format = node.inputs?.format || 'json';
  const content =
    format === 'csv' && records.length > 0 && typeof records[0] === 'object'
      ? [
          Object.keys(records[0]).join(','),
          ...records.map((r) => Object.values(r).map((v) => JSON.stringify(v ?? '')).join(',')),
        ].join('\n')
      : JSON.stringify(records, null, 2);

  return {
    artifact: {
      format,
      recordCount: records.length,
      content,
      generatedAt: new Date().toISOString(),
    },
  };
}

function executeReportFormat({ node, resolvedInputs }) {
  const upstream = resolvedInputs?.inputArtifactRef ?? resolvedInputs?.inputDataRef ?? resolvedInputs?.inputRef;
  if (!upstream) {
    throw createBackendToolError('Missing upstream artifact for report.format.', 'MISSING_UPSTREAM_OUTPUT');
  }
  return {
    artifact: {
      ...(typeof upstream === 'object' ? upstream : { content: String(upstream) }),
      format: node.inputs?.format || upstream?.format || 'pdf',
      formatting: node.inputs?.formatting || null,
      formattedAt: new Date().toISOString(),
    },
  };
}

export const READ_ONLY_BACKEND_EXECUTORS = Object.freeze({
  'data.fetch': executeDataFetch,
  'data.sort': executeDataSort,
  'data.group': executeDataGroup,
  'data.aggregate': executeDataAggregate,
  'data.compare': executeDataCompare,
  'data.correlate': executeDataCorrelate,
  'report.generate': executeReportGenerate,
  'report.format': executeReportFormat,
});

export function executeReadOnlyBackendNode({ node, resolvedInputs = {}, options = {} }) {
  if (!isReadOnlyBackendTool(node?.toolId)) {
    throw createBackendToolError(
      `Tool "${node?.toolId || 'unknown'}" is not an allowlisted read-only backend tool.`,
      'UNSAFE_TOOL_EXECUTION_BLOCKED'
    );
  }
  const executor = READ_ONLY_BACKEND_EXECUTORS[node.toolId];
  return executor({ node, resolvedInputs, options });
}
