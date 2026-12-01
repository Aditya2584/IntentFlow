import { z } from 'zod';

/**
 * Shared constants and schemas for structured intent extraction (Gemini JSON Schema)
 * and runtime validation (Zod).
 */
export const INTENT_TYPES = ['query_data', 'generate_report', 'unsupported'];

export const ENTITY_NAMES = ['payments', 'orders', 'customers', 'unknown'];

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
    entity: {
      type: 'string',
      enum: ENTITY_NAMES,
      description: 'Target business entity for the request.',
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
            description: 'Original relative date/time or user expression when applicable (e.g., "yesterday", "last week", "between 3 PM and 4 PM").',
          },
        },
        required: ['field', 'operator', 'value', 'raw_expression'],
      },
    },
    operations: {
      type: 'array',
      description: 'Ordered list of data processing, report generation, and formatting operations.',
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
            anyOf: [
              { type: 'string', enum: SORT_DIRECTIONS },
              { type: 'null' },
            ],
            description: 'Sort direction when type is sort.',
          },
          aggregation: {
            anyOf: [
              { type: 'string', enum: AGGREGATION_TYPES },
              { type: 'null' },
            ],
            description: 'Aggregation function when type is aggregate.',
          },
          alias: {
            type: ['string', 'null'],
            description: 'Optional output label for an aggregated field (e.g., total_amount).',
          },
          format: {
            anyOf: [
              { type: 'string', enum: REPORT_FORMATS },
              { type: 'null' },
            ],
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
                    anyOf: [
                      { type: 'string', enum: REPORT_FORMATS },
                      { type: 'null' },
                    ],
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
      description: 'Requested delivery destination kept separate from report generation.',
      properties: {
        requested: {
          type: 'boolean',
          description: 'True if the user explicitly requested delivering/sending/uploading the output.',
        },
        destination: {
          anyOf: [
            { type: 'string', enum: DELIVERY_DESTINATIONS },
            { type: 'null' },
          ],
          description: 'Requested delivery channel, or null if no delivery was requested.',
        },
        recipient: {
          type: ['string', 'null'],
          description: 'Concrete recipient identifier (e.g., email address or channel) if provided, otherwise null.',
        },
        destination_label: {
          type: ['string', 'null'],
          description: 'Human description of target destination or recipient when concrete details are missing (e.g., "my manager", "internal company system").',
        },
        destination_configured: {
          type: 'boolean',
          description: 'Always false for external/unverified integrations unless explicitly verified; never assume an integration is configured.',
        },
      },
      required: ['requested', 'destination', 'recipient', 'destination_label', 'destination_configured'],
    },
    clarification_needed: {
      type: 'boolean',
      description: 'True when the command contains ambiguity or missing required details that should not be guessed.',
    },
    clarification_question: {
      type: ['string', 'null'],
      description: 'Concise follow-up question for the user when clarification_needed is true, otherwise null.',
    },
    unsupported_requirements: {
      type: 'array',
      items: { type: 'string' },
      description: 'List of requested features, actions, or external integrations that are unsupported or unverified.',
    },
    interpretation_summary: {
      type: 'string',
      description: 'Short, accurate summary of the interpreted user objective.',
    },
  },
  required: [
    'intent',
    'entity',
    'filters',
    'operations',
    'delivery',
    'clarification_needed',
    'clarification_question',
    'unsupported_requirements',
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

export const intentZodSchema = z
  .object({
    intent: z.enum(INTENT_TYPES),
    entity: z.enum(ENTITY_NAMES),
    filters: z.array(filterZodSchema),
    operations: z.array(operationZodSchema),
    delivery: deliveryZodSchema,
    clarification_needed: z.boolean(),
    clarification_question: z.string().nullable(),
    unsupported_requirements: z.array(z.string()),
    interpretation_summary: z.string().trim().min(1),
  })
  .strict();
