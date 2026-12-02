import { z } from 'zod';

/**
 * Shared constants and schemas for structured intent extraction (Gemini JSON Schema)
 * and runtime validation (Zod) across backend data, browser automation,
 * cross-source workflows, and communication requests.
 */
export const INTENT_TYPES = [
  'query_data',
  'generate_report',
  'browser_task',
  'cross_source',
  'external_communication',
  'unsupported',
];

export const TASK_CATEGORIES = [
  'BROWSER_RESEARCH',
  'BROWSER_NAVIGATION',
  'BROWSER_INTERACTION',
  'BACKEND_DATA_QUERY',
  'DATA_ANALYSIS',
  'REPORT_GENERATION',
  'CROSS_SOURCE_WORKFLOW',
  'EXTERNAL_COMMUNICATION',
  'UNSUPPORTED',
];

export const EXPECTED_RESULT_TYPES = [
  'data_records',
  'comparison',
  'root_cause_explanation',
  'report',
  'navigation_result',
  'page_summary',
  'communication_draft',
  'unsupported',
];

export const ENTITY_NAMES = [
  'payments',
  'orders',
  'customers',
  'browser',
  'cross_source',
  'none',
  'unknown',
];

export const FILTER_OPERATORS = [
  'equals',
  'not_equals',
  'greater_than',
  'less_than',
  'greater_than_or_equal',
  'less_than_or_equal',
  'between',
  'contains',
];

export const OPERATION_TYPES = [
  'sort',
  'group',
  'aggregate',
  'compare',
  'correlate',
  'generate_report',
  'format_report',
];

export const SORT_DIRECTIONS = ['asc', 'desc'];

export const AGGREGATION_TYPES = ['sum', 'count', 'avg', 'min', 'max'];

export const REPORT_FORMATS = ['csv', 'pdf', 'json', 'xlsx', 'html'];

export const DELIVERY_DESTINATIONS = [
  'download',
  'email',
  'google_drive',
  'slack',
  'other',
];

export const COMMUNICATION_CHANNELS = ['email', 'slack', 'google_drive', 'calendar', 'other'];

/* -------------------------------------------------------------------------- */
/* Gemini Structured Outputs JSON Schema                                      */
/* -------------------------------------------------------------------------- */

export const intentSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    intent: {
      type: 'string',
      enum: INTENT_TYPES,
      description: 'Primary high-level objective category.',
    },
    task_category: {
      type: 'string',
      enum: TASK_CATEGORIES,
      description: 'Fine-grained unified task category distinguishing browser, backend, cross-source, and communication workflows.',
    },
    entity: {
      type: 'string',
      enum: ENTITY_NAMES,
      description: 'Target business entity, or browser/cross_source/none for non-database objectives.',
    },
    filters: {
      type: 'array',
      description: 'List of filter conditions extracted from the user command.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          field: {
            type: 'string',
            description: 'Target entity field name (e.g., status, amount, bankName, transactionDate, accountStatus).',
          },
          operator: {
            type: 'string',
            enum: FILTER_OPERATORS,
            description: 'Comparison operator for the filter condition.',
          },
          value: {
            description: 'Filter value preserving number, string, boolean, or two-item [start, end] range for between.',
            anyOf: [
              { type: 'string' },
              { type: 'number' },
              { type: 'boolean' },
              {
                type: 'array',
                minItems: 2,
                maxItems: 2,
                items: {
                  anyOf: [{ type: 'string' }, { type: 'number' }],
                },
              },
            ],
          },
          raw_expression: {
            type: ['string', 'null'],
            description: 'Original relative date/time or user expression when applicable.',
          },
        },
        required: ['field', 'operator', 'value', 'raw_expression'],
      },
    },
    operations: {
      type: 'array',
      description: 'Ordered list of data processing, comparison, correlation, and report operations.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: {
            type: 'string',
            enum: OPERATION_TYPES,
            description: 'Type of operation requested.',
          },
          field: {
            type: ['string', 'null'],
            description: 'Field used for sort, group, or aggregate operations.',
          },
          direction: {
            anyOf: [{ type: 'string', enum: SORT_DIRECTIONS }, { type: 'null' }],
            description: 'Sort direction when type is sort.',
          },
          aggregation: {
            anyOf: [{ type: 'string', enum: AGGREGATION_TYPES }, { type: 'null' }],
            description: 'Aggregation function when type is aggregate.',
          },
          alias: {
            type: ['string', 'null'],
            description: 'Optional output label for an aggregated field.',
          },
          format: {
            anyOf: [{ type: 'string', enum: REPORT_FORMATS }, { type: 'null' }],
            description: 'Output file format when type is generate_report or format_report.',
          },
          formatting: {
            description: 'Report styling and layout preferences when requested.',
            anyOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  title_text: { type: ['string', 'null'] },
                  title_color: { type: ['string', 'null'] },
                  text_color: { type: ['string', 'null'] },
                  output_format: {
                    anyOf: [{ type: 'string', enum: REPORT_FORMATS }, { type: 'null' }],
                  },
                },
                required: ['title_text', 'title_color', 'text_color', 'output_format'],
              },
              { type: 'null' },
            ],
          },
        },
        required: ['type', 'field', 'direction', 'aggregation', 'alias', 'format', 'formatting'],
      },
    },
    delivery: {
      type: 'object',
      additionalProperties: false,
      description: 'Requested report delivery destination kept separate from report generation.',
      properties: {
        requested: { type: 'boolean' },
        destination: {
          anyOf: [{ type: 'string', enum: DELIVERY_DESTINATIONS }, { type: 'null' }],
        },
        recipient: { type: ['string', 'null'] },
        destination_label: { type: ['string', 'null'] },
        destination_configured: { type: 'boolean' },
      },
      required: ['requested', 'destination', 'recipient', 'destination_label', 'destination_configured'],
    },
    source_requirements: {
      type: 'object',
      additionalProperties: false,
      description: 'Context and data sources required to fulfill the objective.',
      properties: {
        requires_existing_tab: { type: 'boolean' },
        requires_selected_tabs: { type: 'boolean' },
        requires_new_tab: { type: 'boolean' },
        requires_web_search: { type: 'boolean' },
        requires_backend_data: { type: 'boolean' },
        requires_multiple_sources: { type: 'boolean' },
      },
      required: [
        'requires_existing_tab',
        'requires_selected_tabs',
        'requires_new_tab',
        'requires_web_search',
        'requires_backend_data',
        'requires_multiple_sources',
      ],
    },
    browser_plan_hints: {
      type: 'object',
      additionalProperties: false,
      description: 'Structured browser task hints (never executable code or selectors invented without basis).',
      properties: {
        target_urls: { type: 'array', items: { type: 'string' } },
        search_queries: { type: 'array', items: { type: 'string' } },
        extraction_goal: { type: ['string', 'null'] },
        interaction_actions: {
          type: 'array',
          items: { type: 'string', enum: ['click', 'filter', 'read', 'extract', 'navigate'] },
        },
        comparison_targets: { type: ['number', 'null'] },
      },
      required: [
        'target_urls',
        'search_queries',
        'extraction_goal',
        'interaction_actions',
        'comparison_targets',
      ],
    },
    communication: {
      type: 'object',
      additionalProperties: false,
      description: 'External communication request details (kept separate from sending).',
      properties: {
        requested: { type: 'boolean' },
        channel: {
          anyOf: [{ type: 'string', enum: COMMUNICATION_CHANNELS }, { type: 'null' }],
        },
        recipient: { type: ['string', 'null'] },
        subject_hint: { type: ['string', 'null'] },
        include_active_url: { type: 'boolean' },
        include_summary: { type: 'boolean' },
        confirmation_required: { type: 'boolean' },
      },
      required: [
        'requested',
        'channel',
        'recipient',
        'subject_hint',
        'include_active_url',
        'include_summary',
        'confirmation_required',
      ],
    },
    expected_result_type: {
      type: 'string',
      enum: EXPECTED_RESULT_TYPES,
      description: 'Expected output artifact or response kind.',
    },
    missing_information: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific missing details or context gaps needed before execution.',
    },
    clarification_needed: {
      type: 'boolean',
      description: 'True when ambiguity or missing required details exist.',
    },
    clarification_question: {
      type: ['string', 'null'],
      description: 'Concise follow-up question when clarification_needed is true, otherwise null.',
    },
    unsupported_requirements: {
      type: 'array',
      items: { type: 'string' },
      description: 'List of requested features, actions, or external integrations that are unsupported or unverified.',
    },
    query_objective: {
      description: 'High-level business analytics or relationship query objective (leave null for simple queries/browser tasks; never invent database fields).',
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            metric: {
              type: ['string', 'null'],
              description: 'Business metric requested, such as total_spending, order_count, total_revenue, payment_volume, failed_payment_count, or null.',
            },
            group_by_entity: {
              anyOf: [{ type: 'string', enum: ['customers', 'orders', 'payments'] }, { type: 'null' }],
              description: 'Primary business entity being ranked, grouped, or evaluated (e.g., customers).',
            },
            relationship_filter: {
              type: ['string', 'null'],
              description: 'Cross-entity relationship condition such as no_orders, has_orders, failed_payments, successful_payments, pending_orders, or null.',
            },
            limit: {
              type: ['integer', 'null'],
              description: 'Top-N result count when specified (e.g., 5 for top five), otherwise null.',
            },
            sort_direction: {
              anyOf: [{ type: 'string', enum: SORT_DIRECTIONS }, { type: 'null' }],
              description: 'Requested ranking direction (desc for highest/top/biggest, asc for lowest), or null.',
            },
            comparison_dimension: {
              type: ['string', 'null'],
              description: 'Time or attribute dimension for comparison/grouping (e.g., month, bankName, paymentMethod, failureReason, status), or null.',
            },
          },
          required: [
            'metric',
            'group_by_entity',
            'relationship_filter',
            'limit',
            'sort_direction',
            'comparison_dimension',
          ],
        },
        { type: 'null' },
      ],
    },
    interpretation_summary: {
      type: 'string',
      description: 'Short, accurate summary of the interpreted user objective.',
    },
  },
  required: [
    'intent',
    'task_category',
    'entity',
    'filters',
    'operations',
    'delivery',
    'source_requirements',
    'browser_plan_hints',
    'communication',
    'expected_result_type',
    'missing_information',
    'clarification_needed',
    'clarification_question',
    'unsupported_requirements',
    'query_objective',
    'interpretation_summary',
  ],
};

/* -------------------------------------------------------------------------- */
/* Zod Runtime Validation Schemas                                             */
/* -------------------------------------------------------------------------- */

const filterValuePrimitiveSchema = z.union([z.string(), z.number().finite()]);

export const filterZodSchema = z
  .object({
    field: z.string().trim().min(1),
    operator: z.enum(FILTER_OPERATORS),
    value: z.union([
      z.string(),
      z.number().finite(),
      z.boolean(),
      z.tuple([filterValuePrimitiveSchema, filterValuePrimitiveSchema]),
    ]),
    raw_expression: z.string().nullable(),
  })
  .strict();

export const reportFormattingZodSchema = z
  .object({
    title_text: z.string().nullable(),
    title_color: z.string().nullable(),
    text_color: z.string().nullable(),
    output_format: z.enum(REPORT_FORMATS).nullable(),
  })
  .strict();

const sortOperationSchema = z
  .object({
    type: z.literal('sort'),
    field: z.string().trim().min(1).nullable(),
    direction: z.enum(SORT_DIRECTIONS).nullable(),
    limit: z.number().int().min(1).max(1000).nullable().optional(),
    is_derived_metric: z.boolean().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.null().optional(),
    formatting: z.null().optional(),
  })
  .strict();

const groupOperationSchema = z
  .object({
    type: z.literal('group'),
    field: z.string().trim().min(1).nullable(),
    granularity: z.enum(['day', 'week', 'month', 'year']).nullable().optional(),
    direction: z.null().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.null().optional(),
    formatting: z.null().optional(),
  })
  .strict();

const aggregateOperationSchema = z
  .object({
    type: z.literal('aggregate'),
    field: z.string().trim().min(1).nullable(),
    direction: z.null().optional(),
    aggregation: z.enum(AGGREGATION_TYPES),
    alias: z.string().nullable().optional(),
    format: z.null().optional(),
    formatting: z.null().optional(),
  })
  .strict();

const compareOperationSchema = z
  .object({
    type: z.literal('compare'),
    field: z.string().trim().min(1).nullable().optional(),
    direction: z.null().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.null().optional(),
    formatting: z.null().optional(),
  })
  .strict();

const correlateOperationSchema = z
  .object({
    type: z.literal('correlate'),
    field: z.string().trim().min(1).nullable().optional(),
    direction: z.null().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.null().optional(),
    formatting: z.null().optional(),
  })
  .strict();

const generateReportOperationSchema = z
  .object({
    type: z.literal('generate_report'),
    field: z.null().optional(),
    direction: z.null().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.enum(REPORT_FORMATS).nullable(),
    formatting: reportFormattingZodSchema.nullable(),
  })
  .strict();

const formatReportOperationSchema = z
  .object({
    type: z.literal('format_report'),
    field: z.null().optional(),
    direction: z.null().optional(),
    aggregation: z.null().optional(),
    alias: z.string().nullable().optional(),
    format: z.enum(REPORT_FORMATS).nullable(),
    formatting: reportFormattingZodSchema.nullable(),
  })
  .strict();

export const operationZodSchema = z.discriminatedUnion('type', [
  sortOperationSchema,
  groupOperationSchema,
  aggregateOperationSchema,
  compareOperationSchema,
  correlateOperationSchema,
  generateReportOperationSchema,
  formatReportOperationSchema,
]);

export const deliveryZodSchema = z
  .object({
    requested: z.boolean(),
    destination: z.enum(DELIVERY_DESTINATIONS).nullable(),
    recipient: z.string().nullable(),
    destination_label: z.string().nullable(),
    destination_configured: z.boolean(),
  })
  .strict();

export const sourceRequirementsZodSchema = z
  .object({
    requires_existing_tab: z.boolean(),
    requires_selected_tabs: z.boolean(),
    requires_new_tab: z.boolean(),
    requires_web_search: z.boolean(),
    requires_backend_data: z.boolean(),
    requires_multiple_sources: z.boolean(),
  })
  .strict();

export const browserPlanHintsZodSchema = z
  .object({
    target_urls: z.array(z.string()),
    search_queries: z.array(z.string()),
    extraction_goal: z.string().nullable(),
    interaction_actions: z.array(z.enum(['click', 'filter', 'read', 'extract', 'navigate'])),
    comparison_targets: z.number().finite().nullable(),
  })
  .strict();

export const communicationZodSchema = z
  .object({
    requested: z.boolean(),
    channel: z.enum(COMMUNICATION_CHANNELS).nullable(),
    recipient: z.string().nullable(),
    subject_hint: z.string().nullable(),
    include_active_url: z.boolean(),
    include_summary: z.boolean(),
    confirmation_required: z.boolean(),
  })
  .strict();

export const queryObjectiveZodSchema = z
  .object({
    metric: z.string().trim().min(1).nullable(),
    group_by_entity: z.enum(['customers', 'orders', 'payments']).nullable(),
    relationship_filter: z.string().trim().min(1).nullable(),
    limit: z.number().int().min(1).max(1000).nullable(),
    sort_direction: z.enum(SORT_DIRECTIONS).nullable(),
    comparison_dimension: z.string().trim().min(1).nullable(),
  })
  .strict();

export const intentZodSchema = z
  .object({
    intent: z.enum(INTENT_TYPES),
    task_category: z.enum(TASK_CATEGORIES).optional(),
    entity: z.enum(ENTITY_NAMES),
    filters: z.array(filterZodSchema),
    operations: z.array(operationZodSchema),
    delivery: deliveryZodSchema,
    source_requirements: sourceRequirementsZodSchema.optional(),
    browser_plan_hints: browserPlanHintsZodSchema.optional(),
    communication: communicationZodSchema.optional(),
    expected_result_type: z.enum(EXPECTED_RESULT_TYPES).optional(),
    missing_information: z.array(z.string()).optional(),
    clarification_needed: z.boolean(),
    clarification_question: z.string().nullable(),
    unsupported_requirements: z.array(z.string()),
    query_objective: queryObjectiveZodSchema.nullable().optional(),
    interpretation_summary: z.string().trim().min(1),
  })
  .strict();
