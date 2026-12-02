import { z } from 'zod';
import {
  AGGREGATION_TYPES,
  DELIVERY_DESTINATIONS,
  ENTITY_NAMES,
  REPORT_FORMATS,
  SORT_DIRECTIONS,
  filterZodSchema,
  reportFormattingZodSchema,
} from '../intent/intent.schema.js';
import { safeWebUrlSchema } from '../browser/browser-context.schema.js';

const PLANNABLE_ENTITIES = ENTITY_NAMES.filter((entity) => entity !== 'unknown');

export const TOOL_CATEGORIES = ['BROWSER', 'BACKEND_DATA', 'REPORT', 'COMMUNICATION'];

export const SIDE_EFFECT_TYPES = ['READ_ONLY', 'REVERSIBLE', 'CONSEQUENTIAL'];

export const OUTPUT_DATA_TYPES = [
  'dataset',
  'sorted_dataset',
  'grouped_dataset',
  'aggregated_dataset',
  'comparison_result',
  'investigation_summary',
  'report_artifact',
  'formatted_report',
  'delivery_receipt',
  'browser_tab',
  'browser_tab_list',
  'search_results',
  'navigation_result',
  'page_content',
  'extracted_content',
  'page_metadata',
  'interaction_result',
  'email_draft',
  'communication_receipt',
];

export const dataRefZodSchema = z
  .object({
    sourceNodeId: z.string().trim().min(1),
    outputField: z.string().trim().min(1),
    expectedType: z.enum(OUTPUT_DATA_TYPES),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Tool Input Schemas                                                         */
/* -------------------------------------------------------------------------- */

const fetchInputSchema = z
  .object({
    entity: z.enum(PLANNABLE_ENTITIES),
    filters: z.array(filterZodSchema),
  })
  .strict();

const sortInputSchema = z
  .object({
    field: z.string().trim().min(1),
    direction: z.enum(SORT_DIRECTIONS).nullable(),
    limit: z.number().int().min(1).max(1000).nullable().optional(),
    isDerivedMetric: z.boolean().optional(),
    inputDataRef: dataRefZodSchema,
  })
  .strict();

const groupInputSchema = z
  .object({
    field: z.string().trim().min(1),
    granularity: z.enum(['day', 'week', 'month', 'year']).nullable().optional(),
    inputDataRef: dataRefZodSchema,
  })
  .strict();

const aggregateInputSchema = z
  .object({
    function: z.enum(AGGREGATION_TYPES),
    field: z.string().trim().min(1).nullable(),
    alias: z.string().nullable(),
    inputDataRef: dataRefZodSchema,
  })
  .strict();

const compareDataInputSchema = z
  .object({
    comparisonDimensions: z.array(z.string().trim().min(1)).default([]),
    objective: z.string().trim().min(1),
    inputRefs: z.array(dataRefZodSchema).min(2),
  })
  .strict();

const relationshipInputRefSchema = z
  .object({
    sourceEntity: z.string().trim().min(1),
    targetEntity: z.string().trim().min(1),
    foreignKey: z.string().trim().min(1),
    localKey: z.string().trim().min(1),
    joinType: z.enum(['inner', 'left_anti', 'correlate']),
    name: z.string().trim().min(1).optional(),
  })
  .strict();

const correlateDataInputSchema = z
  .object({
    objective: z.string().trim().min(1),
    targetIdentifier: z.string().trim().min(1).nullable(),
    relationship: relationshipInputRefSchema.nullable().optional(),
    inputRefs: z.array(dataRefZodSchema).min(1),
  })
  .strict();

const generateReportInputSchema = z
  .object({
    format: z.enum(REPORT_FORMATS).nullable(),
    inputDataRef: dataRefZodSchema,
  })
  .strict();

const formatReportInputSchema = z
  .object({
    format: z.enum(REPORT_FORMATS).nullable(),
    formatting: reportFormattingZodSchema.nullable(),
    inputArtifactRef: dataRefZodSchema,
  })
  .strict();

const deliverReportInputSchema = z
  .object({
    destination: z.enum(DELIVERY_DESTINATIONS).nullable(),
    recipient: z.string().nullable(),
    destinationLabel: z.string().nullable(),
    configurationRequired: z.boolean(),
    inputArtifactRef: dataRefZodSchema,
  })
  .strict();

const getActiveTabInputSchema = z
  .object({
    includeMetadata: z.boolean().default(true),
  })
  .strict();

const listTabsInputSchema = z
  .object({
    selectedOnly: z.literal(true),
  })
  .strict();

const getSelectedTabsInputSchema = z
  .object({
    minCount: z.number().int().min(1).default(1),
  })
  .strict();

const openTabInputSchema = z
  .object({
    url: safeWebUrlSchema.nullable(),
    purpose: z.string().trim().min(1),
    active: z.boolean().default(true),
    inputRef: dataRefZodSchema.optional(),
  })
  .strict();

const searchWebInputSchema = z
  .object({
    query: z.string().trim().min(1).max(300),
    maxResults: z.number().int().min(1).max(10).default(5),
    preferOfficialDocs: z.boolean().optional(),
    needsFreshInfo: z.boolean().optional(),
  })
  .strict();

const openUrlInputSchema = z
  .object({
    url: safeWebUrlSchema.nullable(),
    purpose: z.string().trim().min(1).default('Open target research page'),
    active: z.boolean().default(false),
    includeActiveTab: z.boolean().default(false),
    inputRef: dataRefZodSchema.optional(),
  })
  .strict();

const getTabsInputSchema = z
  .object({
    workflowOnly: z.boolean().default(true),
  })
  .strict();

const closeTabInputSchema = z
  .object({
    tabId: z.string().trim().min(1).nullable().optional(),
    cleanupPolicy: z.enum(['close_workflow_tabs', 'keep_open']).default('close_workflow_tabs'),
    inputRef: dataRefZodSchema.optional(),
  })
  .strict();

const navigateInputSchema = z
  .object({
    url: safeWebUrlSchema.nullable(),
    targetDescription: z.string().trim().min(1).optional(),
    inputRef: dataRefZodSchema,
  })
  .strict();

const extractContentInputSchema = z
  .object({
    extractionGoal: z.string().trim().min(1),
    selectors: z.array(z.string().trim().min(1)).default([]),
    inputRef: dataRefZodSchema,
  })
  .strict();

const readPageInputSchema = z
  .object({
    maxChars: z.number().int().min(100).max(50000).default(12000),
    inputRef: dataRefZodSchema,
  })
  .strict();

const getSelectedTextInputSchema = z
  .object({
    maxChars: z.number().int().min(50).max(8000).default(4000),
    inputRef: dataRefZodSchema,
  })
  .strict();

const getMultipleSourcesInputSchema = z
  .object({
    urls: z.array(safeWebUrlSchema).max(20).default([]),
    includeActiveTab: z.boolean().default(true),
    includeSelectedTabs: z.boolean().default(true),
  })
  .strict();

const readMultiplePagesInputSchema = z
  .object({
    maxCharsPerSource: z.number().int().min(500).max(25000).default(10000),
    concurrency: z.number().int().min(1).max(5).default(3),
    timeoutMs: z.number().int().min(1000).max(30000).default(10000),
    inputRef: dataRefZodSchema,
  })
  .strict();

const extractStructuredInfoInputSchema = z
  .object({
    criteria: z.array(z.string().trim().min(1)).max(20).default([]),
    objective: z.string().trim().min(1),
    inputRef: dataRefZodSchema,
  })
  .strict();

const compareSourcesInputSchema = z
  .object({
    criteria: z.array(z.string().trim().min(1)).max(20).default([]),
    objective: z.string().trim().min(1),
    recommend: z.boolean().default(false),
    inputRef: dataRefZodSchema.optional(),
    inputRefs: z.array(dataRefZodSchema).min(1).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.inputRef || (Array.isArray(v.inputRefs) && v.inputRefs.length > 0)), {
    message: 'compare_sources requires inputRef or inputRefs.',
  });

const clickInputSchema = z
  .object({
    targetDescription: z.string().trim().min(1),
    selector: z.string().trim().min(1).nullable(),
    isConsequential: z.boolean().default(true),
    inputRef: dataRefZodSchema,
  })
  .strict();

const filterPageInputSchema = z
  .object({
    criteria: z.string().trim().min(1),
    selector: z.string().trim().min(1).nullable(),
    inputRef: dataRefZodSchema,
  })
  .strict();

const getPageMetadataInputSchema = z
  .object({
    inputRef: dataRefZodSchema,
  })
  .strict();

const composeEmailInputSchema = z
  .object({
    recipient: z.string().trim().email(),
    subject: z.string().trim().min(1).max(200),
    bodyHint: z.string().trim().min(1).max(2000),
    includeSourceUrl: z.boolean().default(false),
    attachmentLabels: z.array(z.string().trim().min(1)).default([]),
    inputRef: dataRefZodSchema.optional(),
  })
  .strict();

const sendEmailInputSchema = z
  .object({
    recipient: z.string().trim().email(),
    confirmationRequired: z.literal(true),
    providerConfigured: z.boolean(),
    inputDraftRef: dataRefZodSchema,
  })
  .strict();

const sendSlackInputSchema = z
  .object({
    channel: z.string().trim().min(1),
    confirmationRequired: z.literal(true),
    providerConfigured: z.boolean(),
    inputRef: dataRefZodSchema,
  })
  .strict();

const uploadDriveInputSchema = z
  .object({
    folderName: z.string().trim().min(1).nullable(),
    confirmationRequired: z.literal(true),
    providerConfigured: z.boolean(),
    inputArtifactRef: dataRefZodSchema,
  })
  .strict();

const createCalendarInputSchema = z
  .object({
    title: z.string().trim().min(1),
    timeExpression: z.string().trim().min(1),
    confirmationRequired: z.literal(true),
    providerConfigured: z.boolean(),
    inputRef: dataRefZodSchema.optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Generic Output Schema Helper                                               */
/* -------------------------------------------------------------------------- */

function buildOutputSchema(outputType, outputFields) {
  return z
    .object({
      outputType: z.literal(outputType),
      outputFields: z.array(z.enum(outputFields)).min(1),
    })
    .strict();
}

/**
 * Server-side allowlisted Unified Tool Registry.
 * Maps deterministic action types to predefined backend/browser/report/communication tools
 * with strict I/O contracts, permissions, risk classification, and side-effect metadata.
 */
const RAW_TOOL_REGISTRY = {
  /* -------------------------- BACKEND DATA TOOLS -------------------------- */
  fetch_data: Object.freeze({
    toolId: 'data.fetch',
    category: 'BACKEND_DATA',
    actionType: 'fetch_data',
    description: 'Retrieve authorized business records matching validated filters.',
    supportedOperations: ['filter', 'relationship_source_fetch'],
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'dataset',
    outputFields: ['records', 'count', 'entity'],
    inputSchema: fetchInputSchema,
    outputSchema: buildOutputSchema('dataset', ['records', 'count', 'entity']),
    requiredPermissions: ['data:read'],
    riskClassification: 'MEDIUM',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  sort_data: Object.freeze({
    toolId: 'data.sort',
    category: 'BACKEND_DATA',
    actionType: 'sort_data',
    description: 'Sort an in-memory dataset by a validated field or derived metric alias with optional top-N limit.',
    supportedOperations: ['sort', 'derived_metric_sort', 'top_n_limit'],
    isEntryPoint: false,
    acceptedInputTypes: ['dataset', 'grouped_dataset', 'aggregated_dataset'],
    requiredRefKey: 'inputDataRef',
    defaultSourceField: 'records',
    outputType: 'sorted_dataset',
    outputFields: ['records', 'count'],
    inputSchema: sortInputSchema,
    outputSchema: buildOutputSchema('sorted_dataset', ['records', 'count']),
    requiredPermissions: ['data:read'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  group_data: Object.freeze({
    toolId: 'data.group',
    category: 'BACKEND_DATA',
    actionType: 'group_data',
    description: 'Group dataset records by a validated entity attribute, relationship key, or calendar granularity.',
    supportedOperations: ['group', 'relationship_key_group', 'time_bucket_group'],
    isEntryPoint: false,
    acceptedInputTypes: ['dataset', 'sorted_dataset'],
    requiredRefKey: 'inputDataRef',
    defaultSourceField: 'records',
    outputType: 'grouped_dataset',
    outputFields: ['records', 'groups', 'groupCount'],
    inputSchema: groupInputSchema,
    outputSchema: buildOutputSchema('grouped_dataset', ['records', 'groups', 'groupCount']),
    requiredPermissions: ['data:analyze'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  aggregate_data: Object.freeze({
    toolId: 'data.aggregate',
    category: 'BACKEND_DATA',
    actionType: 'aggregate_data',
    description: 'Compute deterministic aggregations (sum, count, avg, min, max) and derived metrics over records.',
    supportedOperations: ['aggregate', 'relationship_aggregation', 'derived_metric'],
    isEntryPoint: false,
    acceptedInputTypes: ['dataset', 'sorted_dataset', 'grouped_dataset'],
    requiredRefKey: 'inputDataRef',
    defaultSourceField: 'records',
    outputType: 'aggregated_dataset',
    outputFields: ['records', 'aggregates', 'count'],
    inputSchema: aggregateInputSchema,
    outputSchema: buildOutputSchema('aggregated_dataset', ['records', 'aggregates', 'count']),
    requiredPermissions: ['data:analyze'],
    riskClassification: 'MEDIUM',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  compare_data: Object.freeze({
    toolId: 'data.compare',
    category: 'BACKEND_DATA',
    actionType: 'compare_data',
    description: 'Compare structured entities or extracted webpage items across multiple sources.',
    supportedOperations: ['compare', 'multi_entity_compare', 'cross_source_compare'],
    isEntryPoint: false,
    acceptedInputTypes: ['dataset', 'extracted_content', 'page_content', 'aggregated_dataset'],
    requiredRefKey: 'inputRefs',
    isMultiInput: true,
    defaultSourceField: 'content',
    outputType: 'comparison_result',
    outputFields: ['comparisonTable', 'summary', 'differences'],
    inputSchema: compareDataInputSchema,
    outputSchema: buildOutputSchema('comparison_result', ['comparisonTable', 'summary', 'differences']),
    requiredPermissions: ['data:analyze'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  correlate_data: Object.freeze({
    toolId: 'data.correlate',
    category: 'BACKEND_DATA',
    actionType: 'correlate_data',
    description: 'Correlate related database entities or cross-source backend and browser evidence.',
    supportedOperations: ['correlate', 'relationship_join', 'relationship_anti_join', 'cross_source_correlate'],
    isEntryPoint: false,
    acceptedInputTypes: ['dataset', 'sorted_dataset', 'extracted_content', 'page_content', 'search_results', 'aggregated_dataset', 'grouped_dataset'],
    requiredRefKey: 'inputRefs',
    isMultiInput: true,
    defaultSourceField: 'records',
    outputType: 'investigation_summary',
    outputFields: ['findings', 'missingEvidence', 'summary'],
    inputSchema: correlateDataInputSchema,
    outputSchema: buildOutputSchema('investigation_summary', ['findings', 'missingEvidence', 'summary']),
    requiredPermissions: ['data:analyze'],
    riskClassification: 'MEDIUM',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),

  /* ----------------------------- REPORT TOOLS ----------------------------- */
  generate_report: Object.freeze({
    toolId: 'report.generate',
    category: 'REPORT',
    actionType: 'generate_report',
    description: 'Materialize a portable report artifact from validated data or analysis outputs.',
    isEntryPoint: false,
    acceptedInputTypes: [
      'dataset',
      'sorted_dataset',
      'grouped_dataset',
      'aggregated_dataset',
      'comparison_result',
      'investigation_summary',
      'extracted_content',
    ],
    requiredRefKey: 'inputDataRef',
    defaultSourceField: 'records',
    outputType: 'report_artifact',
    outputFields: ['artifact', 'format', 'mimeType', 'byteSize'],
    inputSchema: generateReportInputSchema,
    outputSchema: buildOutputSchema('report_artifact', ['artifact', 'format', 'mimeType', 'byteSize']),
    requiredPermissions: ['report:generate'],
    riskClassification: 'HIGH',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 20000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 1000, strategy: 'exponential' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  format_report: Object.freeze({
    toolId: 'report.format',
    category: 'REPORT',
    actionType: 'format_report',
    description: 'Apply non-destructive styling and layout preferences to a generated report artifact.',
    isEntryPoint: false,
    acceptedInputTypes: ['report_artifact'],
    requiredRefKey: 'inputArtifactRef',
    defaultSourceField: 'artifact',
    outputType: 'formatted_report',
    outputFields: ['artifact', 'format', 'mimeType', 'appliedFormatting'],
    inputSchema: formatReportInputSchema,
    outputSchema: buildOutputSchema('formatted_report', ['artifact', 'format', 'mimeType', 'appliedFormatting']),
    requiredPermissions: ['report:generate'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  deliver_report: Object.freeze({
    toolId: 'report.deliver',
    category: 'REPORT',
    actionType: 'deliver_report',
    description: 'Deliver a generated report artifact to an authorized destination.',
    isEntryPoint: false,
    acceptedInputTypes: ['report_artifact', 'formatted_report'],
    requiredRefKey: 'inputArtifactRef',
    defaultSourceField: 'artifact',
    outputType: 'delivery_receipt',
    outputFields: ['deliveryStatus', 'destination', 'deliveredAt'],
    inputSchema: deliverReportInputSchema,
    outputSchema: buildOutputSchema('delivery_receipt', ['deliveryStatus', 'destination', 'deliveredAt']),
    requiredPermissions: ['report:deliver'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: false,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 1000, strategy: 'exponential' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),

  /* ---------------------------- BROWSER TOOLS ----------------------------- */
  get_active_tab: Object.freeze({
    toolId: 'browser.get_active_tab',
    category: 'BROWSER',
    actionType: 'get_active_tab',
    description: 'Inspect the explicitly permitted active browser tab metadata and handle.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab',
    outputFields: ['tabId', 'url', 'title', 'metadata'],
    inputSchema: getActiveTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab', ['tabId', 'url', 'title', 'metadata']),
    requiredPermissions: ['browser:read_active_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  list_tabs: Object.freeze({
    toolId: 'browser.list_tabs',
    category: 'BROWSER',
    actionType: 'list_tabs',
    description: 'List user-selected browser tabs within granted extension permissions.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: listTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_selected_tabs: Object.freeze({
    toolId: 'browser.get_selected_tabs',
    category: 'BROWSER',
    actionType: 'get_selected_tabs',
    description: 'Retrieve details for explicitly user-selected browser tabs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: getSelectedTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  open_tab: Object.freeze({
    toolId: 'browser.open_tab',
    category: 'BROWSER',
    actionType: 'open_tab',
    description: 'Open a new browser tab for autonomous public-web research or navigation.',
    isEntryPoint: true,
    acceptedInputTypes: ['search_results', 'browser_tab', 'page_metadata', 'dataset'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'urls',
    outputType: 'browser_tab',
    outputFields: ['tabId', 'url', 'title'],
    inputSchema: openTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab', ['tabId', 'url', 'title']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  open_url: Object.freeze({
    toolId: 'browser.open_url',
    category: 'BROWSER',
    actionType: 'open_url',
    description: 'Open one or more validated public HTTP/HTTPS URLs in controlled workflow tabs.',
    isEntryPoint: true,
    acceptedInputTypes: ['search_results', 'browser_tab', 'page_metadata', 'dataset'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'urls',
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'sources', 'sourceUrls', 'urls'],
    inputSchema: openUrlInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'sources', 'sourceUrls', 'urls']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_tabs: Object.freeze({
    toolId: 'browser.get_tabs',
    category: 'BROWSER',
    actionType: 'get_tabs',
    description: 'Inspect tracked workflow tabs and explicitly user-selected tabs without reading unrelated tabs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: getTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  close_tab: Object.freeze({
    toolId: 'browser.close_tab',
    category: 'BROWSER',
    actionType: 'close_tab',
    description: 'Close only tabs created by the current IntentFlow workflow under explicit cleanup policy.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'extracted_content', 'comparison_result'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'tabs',
    outputType: 'browser_tab_list',
    outputFields: ['closedTabs', 'count'],
    inputSchema: closeTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['closedTabs', 'count']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  search_web: Object.freeze({
    toolId: 'browser.search_web',
    category: 'BROWSER',
    actionType: 'search_web',
    description: 'Search public websites for relevant pages and product/reference URLs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'search_results',
    outputFields: ['results', 'urls', 'query'],
    inputSchema: searchWebInputSchema,
    outputSchema: buildOutputSchema('search_results', ['results', 'urls', 'query']),
    requiredPermissions: ['browser:search_web'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  open_url: Object.freeze({
    toolId: 'browser.open_url',
    category: 'BROWSER',
    actionType: 'open_url',
    description: 'Open one or more validated public HTTP/HTTPS URLs in controlled workflow tabs.',
    isEntryPoint: true,
    acceptedInputTypes: ['search_results', 'browser_tab', 'page_metadata', 'dataset'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'urls',
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'sources', 'sourceUrls', 'urls'],
    inputSchema: openUrlInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'sources', 'sourceUrls', 'urls']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_tabs: Object.freeze({
    toolId: 'browser.get_tabs',
    category: 'BROWSER',
    actionType: 'get_tabs',
    description: 'Inspect tracked workflow tabs and explicitly user-selected tabs without reading unrelated tabs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: getTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  close_tab: Object.freeze({
    toolId: 'browser.close_tab',
    category: 'BROWSER',
    actionType: 'close_tab',
    description: 'Close only tabs created by the current IntentFlow workflow under explicit cleanup policy.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'extracted_content', 'comparison_result'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'tabs',
    outputType: 'browser_tab_list',
    outputFields: ['closedTabs', 'count'],
    inputSchema: closeTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['closedTabs', 'count']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  navigate: Object.freeze({
    toolId: 'browser.navigate',
    category: 'BROWSER',
    actionType: 'navigate',
    description: 'Navigate a permitted browser tab to a validated http/https URL.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'search_results'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'navigation_result',
    outputFields: ['tabId', 'url', 'title', 'status'],
    inputSchema: navigateInputSchema,
    outputSchema: buildOutputSchema('navigation_result', ['tabId', 'url', 'title', 'status']),
    requiredPermissions: ['browser:navigate'],
    riskClassification: 'MEDIUM',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  extract_content: Object.freeze({
    toolId: 'browser.extract_content',
    category: 'BROWSER',
    actionType: 'extract_content',
    description: 'Extract structured untrusted text/fields from a permitted webpage.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'navigation_result', 'page_content'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'extracted_content',
    outputFields: ['content', 'records', 'sourceUrls'],
    inputSchema: extractContentInputSchema,
    outputSchema: buildOutputSchema('extracted_content', ['content', 'records', 'sourceUrls']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  open_url: Object.freeze({
    toolId: 'browser.open_url',
    category: 'BROWSER',
    actionType: 'open_url',
    description: 'Open one or more validated public HTTP/HTTPS URLs in controlled workflow tabs.',
    isEntryPoint: true,
    acceptedInputTypes: ['search_results', 'browser_tab', 'page_metadata', 'dataset'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'urls',
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'sources', 'sourceUrls', 'urls'],
    inputSchema: openUrlInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'sources', 'sourceUrls', 'urls']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_tabs: Object.freeze({
    toolId: 'browser.get_tabs',
    category: 'BROWSER',
    actionType: 'get_tabs',
    description: 'Inspect tracked workflow tabs and explicitly user-selected tabs without reading unrelated tabs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: getTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  close_tab: Object.freeze({
    toolId: 'browser.close_tab',
    category: 'BROWSER',
    actionType: 'close_tab',
    description: 'Close only tabs created by the current IntentFlow workflow under explicit cleanup policy.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'extracted_content', 'comparison_result'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'tabs',
    outputType: 'browser_tab_list',
    outputFields: ['closedTabs', 'count'],
    inputSchema: closeTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['closedTabs', 'count']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  read_page: Object.freeze({
    toolId: 'browser.read_page',
    category: 'BROWSER',
    actionType: 'read_page',
    description: 'Read visible text content from a permitted browser tab.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'navigation_result'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'page_content',
    outputFields: ['content', 'url', 'title'],
    inputSchema: readPageInputSchema,
    outputSchema: buildOutputSchema('page_content', ['content', 'url', 'title']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 2, backoffMs: 500, strategy: 'fixed' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  open_url: Object.freeze({
    toolId: 'browser.open_url',
    category: 'BROWSER',
    actionType: 'open_url',
    description: 'Open one or more validated public HTTP/HTTPS URLs in controlled workflow tabs.',
    isEntryPoint: true,
    acceptedInputTypes: ['search_results', 'browser_tab', 'page_metadata', 'dataset'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'urls',
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'sources', 'sourceUrls', 'urls'],
    inputSchema: openUrlInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'sources', 'sourceUrls', 'urls']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_tabs: Object.freeze({
    toolId: 'browser.get_tabs',
    category: 'BROWSER',
    actionType: 'get_tabs',
    description: 'Inspect tracked workflow tabs and explicitly user-selected tabs without reading unrelated tabs.',
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: null,
    outputType: 'browser_tab_list',
    outputFields: ['tabs', 'count'],
    inputSchema: getTabsInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['tabs', 'count']),
    requiredPermissions: ['browser:read_selected_tabs'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  close_tab: Object.freeze({
    toolId: 'browser.close_tab',
    category: 'BROWSER',
    actionType: 'close_tab',
    description: 'Close only tabs created by the current IntentFlow workflow under explicit cleanup policy.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'extracted_content', 'comparison_result'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'tabs',
    outputType: 'browser_tab_list',
    outputFields: ['closedTabs', 'count'],
    inputSchema: closeTabInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['closedTabs', 'count']),
    requiredPermissions: ['browser:open_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  click_element: Object.freeze({
    toolId: 'browser.click',
    category: 'BROWSER',
    actionType: 'click_element',
    description: 'Click an interactive element on a permitted webpage (consequential operation).',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'navigation_result', 'page_content'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'interaction_result',
    outputFields: ['clicked', 'resultingUrl'],
    inputSchema: clickInputSchema,
    outputSchema: buildOutputSchema('interaction_result', ['clicked', 'resultingUrl']),
    requiredPermissions: ['browser:interact'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  filter_page: Object.freeze({
    toolId: 'browser.filter_page',
    category: 'BROWSER',
    actionType: 'filter_page',
    description: 'Apply a reversible UI filter on an active or navigated webpage.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'navigation_result', 'page_content'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'page_content',
    outputFields: ['content', 'url', 'title'],
    inputSchema: filterPageInputSchema,
    outputSchema: buildOutputSchema('page_content', ['content', 'url', 'title']),
    requiredPermissions: ['browser:interact'],
    riskClassification: 'LOW',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 10000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_page_metadata: Object.freeze({
    toolId: 'browser.get_page_metadata',
    category: 'BROWSER',
    actionType: 'get_page_metadata',
    description: 'Read URL, title, and safe metadata of a permitted browser tab.',
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'browser_tab_list', 'navigation_result'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'page_metadata',
    outputFields: ['url', 'title', 'domain', 'description'],
    inputSchema: getPageMetadataInputSchema,
    outputSchema: buildOutputSchema('page_metadata', ['url', 'title', 'domain', 'description']),
    requiredPermissions: ['browser:read_active_tab'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_selected_text: Object.freeze({
    toolId: 'browser.get_selected_text',
    category: 'BROWSER',
    actionType: 'get_selected_text',
    description: 'Read user-highlighted text selection from a permitted active webpage.',
    supportedOperations: ['get_selected_text', 'extract_selection'],
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab', 'page_content', 'navigation_result'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'tabId',
    outputType: 'extracted_content',
    outputFields: ['content', 'records', 'sourceUrls'],
    inputSchema: getSelectedTextInputSchema,
    outputSchema: buildOutputSchema('extracted_content', ['content', 'records', 'sourceUrls']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  get_multiple_sources: Object.freeze({
    toolId: 'browser.get_multiple_sources',
    category: 'BROWSER',
    actionType: 'get_multiple_sources',
    description: 'Collect and validate user-provided URLs, active tab, and selected tabs as distinct research sources.',
    supportedOperations: ['get_multiple_sources'],
    isEntryPoint: true,
    acceptedInputTypes: [],
    requiredRefKey: null,
    defaultSourceField: 'sources',
    outputType: 'browser_tab_list',
    outputFields: ['sources', 'sourceUrls', 'records'],
    inputSchema: getMultipleSourcesInputSchema,
    outputSchema: buildOutputSchema('browser_tab_list', ['sources', 'sourceUrls', 'records']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  read_multiple_pages: Object.freeze({
    toolId: 'browser.read_multiple_pages',
    category: 'BROWSER',
    actionType: 'read_multiple_pages',
    description: 'Independently extract readable content from multiple validated HTTP/HTTPS sources with bounded concurrency.',
    supportedOperations: ['read_multiple_pages'],
    isEntryPoint: false,
    acceptedInputTypes: ['browser_tab_list'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'sources',
    outputType: 'extracted_content',
    outputFields: ['pages', 'sourceUrls', 'records', 'content'],
    inputSchema: readMultiplePagesInputSchema,
    outputSchema: buildOutputSchema('extracted_content', ['pages', 'sourceUrls', 'records', 'content']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 25000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  extract_structured_information: Object.freeze({
    toolId: 'browser.extract_structured_information',
    category: 'BROWSER',
    actionType: 'extract_structured_information',
    description: 'Extract source-attributed structured attributes and criteria from multiple extracted webpages.',
    supportedOperations: ['extract_structured_information'],
    isEntryPoint: false,
    acceptedInputTypes: ['extracted_content', 'page_content'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'pages',
    outputType: 'extracted_content',
    outputFields: ['structuredSources', 'criteria', 'sourceUrls', 'records'],
    inputSchema: extractStructuredInfoInputSchema,
    outputSchema: buildOutputSchema('extracted_content', ['structuredSources', 'criteria', 'sourceUrls', 'records']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 20000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  compare_sources: Object.freeze({
    toolId: 'browser.compare_sources',
    category: 'BROWSER',
    actionType: 'compare_sources',
    description: 'Compare structured attributes across multiple sources, surfacing differences, conflicts, and missing fields.',
    supportedOperations: ['compare_sources'],
    isEntryPoint: false,
    acceptedInputTypes: ['extracted_content'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'structuredSources',
    outputType: 'comparison_result',
    outputFields: ['comparison', 'table', 'conflicts', 'missingInfo', 'sourceUrls'],
    inputSchema: compareSourcesInputSchema,
    outputSchema: buildOutputSchema('comparison_result', ['comparison', 'table', 'conflicts', 'missingInfo', 'sourceUrls']),
    requiredPermissions: ['browser:read_page'],
    riskClassification: 'LOW',
    sideEffectType: 'READ_ONLY',
    isReadOnly: true,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),

  /* ------------------- COMMUNICATION TOOLS (FUTURE) ----------------------- */
  compose_email: Object.freeze({
    toolId: 'email.compose',
    category: 'COMMUNICATION',
    actionType: 'compose_email',
    description: 'Prepare a provider-independent email draft from validated dataset, report, or browser inputs without sending it.',
    supportedOperations: ['compose_email_draft', 'data_to_email_draft', 'report_to_email_draft'],
    isEntryPoint: true,
    acceptedInputTypes: [
      'dataset',
      'sorted_dataset',
      'grouped_dataset',
      'aggregated_dataset',
      'browser_tab',
      'page_metadata',
      'page_content',
      'extracted_content',
      'comparison_result',
      'investigation_summary',
      'report_artifact',
      'formatted_report',
    ],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'url',
    outputType: 'email_draft',
    outputFields: ['draft', 'recipient', 'subject', 'body', 'attachments'],
    inputSchema: composeEmailInputSchema,
    outputSchema: buildOutputSchema('email_draft', ['draft', 'recipient', 'subject', 'body', 'attachments']),
    requiredPermissions: ['communication:compose'],
    riskClassification: 'MEDIUM',
    sideEffectType: 'REVERSIBLE',
    isReadOnly: false,
    hasExternalSideEffects: false,
    configured: true,
    timeoutMs: 5000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  send_email: Object.freeze({
    toolId: 'email.send',
    category: 'COMMUNICATION',
    actionType: 'send_email',
    description: 'Send a composed email via an explicitly configured free-tier/user-authorized provider.',
    isEntryPoint: false,
    acceptedInputTypes: ['email_draft'],
    requiredRefKey: 'inputDraftRef',
    defaultSourceField: 'draft',
    outputType: 'communication_receipt',
    outputFields: ['deliveryStatus', 'provider', 'sentAt'],
    inputSchema: sendEmailInputSchema,
    outputSchema: buildOutputSchema('communication_receipt', ['deliveryStatus', 'provider', 'sentAt']),
    requiredPermissions: ['communication:send_email'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: false,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  send_slack_message: Object.freeze({
    toolId: 'slack.send_message',
    category: 'COMMUNICATION',
    actionType: 'send_slack_message',
    description: 'Post a message or summary to an authorized Slack channel.',
    isEntryPoint: false,
    acceptedInputTypes: ['extracted_content', 'report_artifact', 'formatted_report', 'comparison_result'],
    requiredRefKey: 'inputRef',
    defaultSourceField: 'content',
    outputType: 'communication_receipt',
    outputFields: ['deliveryStatus', 'provider', 'sentAt'],
    inputSchema: sendSlackInputSchema,
    outputSchema: buildOutputSchema('communication_receipt', ['deliveryStatus', 'provider', 'sentAt']),
    requiredPermissions: ['communication:send_slack'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: false,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  upload_drive_file: Object.freeze({
    toolId: 'drive.upload_file',
    category: 'COMMUNICATION',
    actionType: 'upload_drive_file',
    description: 'Upload a report artifact to Google Drive.',
    isEntryPoint: false,
    acceptedInputTypes: ['report_artifact', 'formatted_report'],
    requiredRefKey: 'inputArtifactRef',
    defaultSourceField: 'artifact',
    outputType: 'communication_receipt',
    outputFields: ['deliveryStatus', 'provider', 'sentAt'],
    inputSchema: uploadDriveInputSchema,
    outputSchema: buildOutputSchema('communication_receipt', ['deliveryStatus', 'provider', 'sentAt']),
    requiredPermissions: ['communication:upload_drive'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: false,
    timeoutMs: 20000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
  create_calendar_event: Object.freeze({
    toolId: 'calendar.create_event',
    category: 'COMMUNICATION',
    actionType: 'create_calendar_event',
    description: 'Create an external calendar event.',
    isEntryPoint: true,
    acceptedInputTypes: ['extracted_content', 'page_content', 'investigation_summary'],
    requiredRefKey: null,
    optionalRefKey: 'inputRef',
    defaultSourceField: 'content',
    outputType: 'communication_receipt',
    outputFields: ['deliveryStatus', 'provider', 'sentAt'],
    inputSchema: createCalendarInputSchema,
    outputSchema: buildOutputSchema('communication_receipt', ['deliveryStatus', 'provider', 'sentAt']),
    requiredPermissions: ['communication:calendar'],
    riskClassification: 'HIGH',
    sideEffectType: 'CONSEQUENTIAL',
    isReadOnly: false,
    hasExternalSideEffects: true,
    configured: false,
    timeoutMs: 15000,
    retryPolicy: Object.freeze({ maxAttempts: 1, backoffMs: 0, strategy: 'none' }),
    failureHandling: Object.freeze({ onFailure: 'FAIL_WORKFLOW', skipDownstream: true }),
  }),
};

export const TOOL_REGISTRY = Object.freeze(
  Object.fromEntries(
    Object.entries(RAW_TOOL_REGISTRY).map(([actionType, entry]) => [
      actionType,
      Object.freeze({
        ...entry,
        supportedOperations: Object.freeze(entry.supportedOperations || [entry.actionType]),
      }),
    ])
  )
);

export const ALLOWED_TOOL_IDS = Object.freeze(
  Object.values(TOOL_REGISTRY).map((entry) => entry.toolId)
);

export function resolveToolForAction(actionType) {
  return Object.hasOwn(TOOL_REGISTRY, actionType) ? TOOL_REGISTRY[actionType] : null;
}

export function resolveToolById(toolId) {
  return Object.values(TOOL_REGISTRY).find((entry) => entry.toolId === toolId) || null;
}
