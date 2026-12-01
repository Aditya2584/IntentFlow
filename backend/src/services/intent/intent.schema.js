/**
 * JSON Schema for Gemini Structured Outputs (responseJsonSchema).
 * Designed to represent a complete user objective across filters,
 * operations, delivery preferences, ambiguity detection, and unsupported requirements.
 */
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

export const DELIVERY_DESTINATIONS = [
  'download',
  'email',
  'google_drive',
  'slack',
  'other',
];

export const intentSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    intent: {
      type: 'string',
      enum: ['query_data', 'generate_report', 'unsupported'],
      description: 'Primary high-level objective category.',
    },
    entity: {
      type: 'string',
      enum: ['payments', 'orders', 'customers', 'unknown'],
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
              { type: 'string', enum: ['asc', 'desc'] },
              { type: 'null' },
            ],
            description: 'Sort direction when type is sort.',
          },
          aggregation: {
            anyOf: [
              { type: 'string', enum: ['sum', 'count', 'avg', 'min', 'max'] },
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
              { type: 'string', enum: ['csv', 'pdf', 'json', 'xlsx', 'html'] },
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
                      { type: 'string', enum: ['csv', 'pdf', 'json', 'xlsx', 'html'] },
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
