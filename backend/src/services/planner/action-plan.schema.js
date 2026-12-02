import { z } from 'zod';
import {
  AGGREGATION_TYPES,
  DELIVERY_DESTINATIONS,
  ENTITY_NAMES,
  INTENT_TYPES,
  REPORT_FORMATS,
  SORT_DIRECTIONS,
  filterZodSchema,
  reportFormattingZodSchema,
} from '../intent/intent.schema.js';
import { safeWebUrlSchema } from '../browser/browser-context.schema.js';

export const ACTION_TYPES = [
  'fetch_data',
  'sort_data',
  'group_data',
  'aggregate_data',
  'compare_data',
  'correlate_data',
  'generate_report',
  'format_report',
  'deliver_report',
  'get_active_tab',
  'list_tabs',
  'get_selected_tabs',
  'open_tab',
  'open_url',
  'get_tabs',
  'close_tab',
  'search_web',
  'navigate',
  'extract_content',
  'read_page',
  'click_element',
  'filter_page',
  'get_page_metadata',
  'get_selected_text',
  'get_multiple_sources',
  'read_multiple_pages',
  'extract_structured_information',
  'compare_sources',
  'compose_email',
  'send_email',
  'send_slack_message',
  'upload_drive_file',
  'create_calendar_event',
];

const PLANNABLE_ENTITIES = [
  ...ENTITY_NAMES.filter((entity) => entity !== 'unknown'),
  'browser',
  'cross_source',
  'none',
];

const PLANNABLE_INTENTS = [
  ...INTENT_TYPES.filter((intent) => intent !== 'unsupported'),
  'browser_task',
  'cross_source',
  'external_communication',
];

const stepOutputSchema = z
  .object({
    ref: z.string().trim().min(1),
    kind: z.enum([
      'dataset',
      'sorted_dataset',
      'grouped_dataset',
      'aggregated_dataset',
      'comparison_result',
      'investigation_summary',
      'report_artifact',
      'formatted_report',
      'delivery_request',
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
    ]),
  })
  .strict();

const baseStepFields = {
  stepId: z.string().trim().regex(/^step_\d+_[a-z_]+$/, 'stepId must follow step_<index>_<action> format'),
  description: z.string().trim().min(1),
  dependsOn: z.array(z.string().trim().min(1)),
  output: stepOutputSchema,
};

const fetchDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('fetch_data'),
    inputs: z
      .object({
        entity: z.enum(ENTITY_NAMES.filter((e) => e !== 'unknown')),
        filters: z.array(filterZodSchema),
      })
      .strict(),
  })
  .strict();

const sortDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('sort_data'),
    inputs: z
      .object({
        field: z.string().trim().min(1),
        direction: z.enum(SORT_DIRECTIONS).nullable(),
        limit: z.number().int().min(1).max(1000).nullable().optional(),
        isDerivedMetric: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

const groupDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('group_data'),
    inputs: z
      .object({
        field: z.string().trim().min(1),
        granularity: z.enum(['day', 'week', 'month', 'year']).nullable().optional(),
      })
      .strict(),
  })
  .strict();

const aggregateDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('aggregate_data'),
    inputs: z
      .object({
        function: z.enum(AGGREGATION_TYPES),
        field: z.string().trim().min(1).nullable(),
        alias: z.string().nullable(),
      })
      .strict(),
  })
  .strict();

const compareDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('compare_data'),
    inputs: z
      .object({
        comparisonDimensions: z.array(z.string().trim().min(1)).default([]),
        objective: z.string().trim().min(1),
      })
      .strict(),
  })
  .strict();

const relationshipRefSchema = z
  .object({
    sourceEntity: z.string().trim().min(1),
    targetEntity: z.string().trim().min(1),
    foreignKey: z.string().trim().min(1),
    localKey: z.string().trim().min(1),
    joinType: z.enum(['inner', 'left_anti', 'correlate']),
    name: z.string().trim().min(1).optional(),
  })
  .strict();

const correlateDataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('correlate_data'),
    inputs: z
      .object({
        objective: z.string().trim().min(1),
        targetIdentifier: z.string().trim().min(1).nullable(),
        relationship: relationshipRefSchema.nullable().optional(),
      })
      .strict(),
  })
  .strict();

const generateReportStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('generate_report'),
    inputs: z
      .object({
        format: z.enum(REPORT_FORMATS).nullable(),
      })
      .strict(),
  })
  .strict();

const formatReportStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('format_report'),
    inputs: z
      .object({
        format: z.enum(REPORT_FORMATS).nullable(),
        formatting: reportFormattingZodSchema.nullable(),
      })
      .strict(),
  })
  .strict();

const deliverReportStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('deliver_report'),
    inputs: z
      .object({
        destination: z.enum(DELIVERY_DESTINATIONS).nullable(),
        recipient: z.string().nullable(),
        destinationLabel: z.string().nullable(),
        configurationRequired: z.boolean(),
      })
      .strict(),
  })
  .strict();

const getActiveTabStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_active_tab'),
    inputs: z.object({ includeMetadata: z.boolean().default(true) }).strict(),
  })
  .strict();

const listTabsStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('list_tabs'),
    inputs: z.object({ selectedOnly: z.literal(true) }).strict(),
  })
  .strict();

const getSelectedTabsStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_selected_tabs'),
    inputs: z.object({ minCount: z.number().int().min(1).default(1) }).strict(),
  })
  .strict();

const openTabStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('open_tab'),
    inputs: z
      .object({
        url: safeWebUrlSchema.nullable(),
        purpose: z.string().trim().min(1),
        active: z.boolean().default(true),
      })
      .strict(),
  })
  .strict();

const searchWebStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('search_web'),
    inputs: z
      .object({
        query: z.string().trim().min(1).max(300),
        maxResults: z.number().int().min(1).max(10).default(5),
        preferOfficialDocs: z.boolean().optional(),
        needsFreshInfo: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

const openUrlStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('open_url'),
    inputs: z
      .object({
        url: safeWebUrlSchema.nullable(),
        purpose: z.string().trim().min(1).default('Open target research page'),
        active: z.boolean().default(false),
        includeActiveTab: z.boolean().default(false),
      })
      .strict(),
  })
  .strict();

const getTabsStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_tabs'),
    inputs: z
      .object({
        workflowOnly: z.boolean().default(true),
      })
      .strict(),
  })
  .strict();

const closeTabStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('close_tab'),
    inputs: z
      .object({
        tabId: z.string().trim().min(1).nullable().optional(),
        cleanupPolicy: z.enum(['close_workflow_tabs', 'keep_open']).default('close_workflow_tabs'),
      })
      .strict(),
  })
  .strict();

const navigateStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('navigate'),
    inputs: z
      .object({
        url: safeWebUrlSchema.nullable(),
        targetDescription: z.string().trim().min(1).optional(),
      })
      .strict(),
  })
  .strict();

const extractContentStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('extract_content'),
    inputs: z
      .object({
        extractionGoal: z.string().trim().min(1),
        selectors: z.array(z.string().trim().min(1)).default([]),
      })
      .strict(),
  })
  .strict();

const readPageStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('read_page'),
    inputs: z
      .object({
        maxChars: z.number().int().min(100).max(50000).default(12000),
      })
      .strict(),
  })
  .strict();

const getSelectedTextStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_selected_text'),
    inputs: z
      .object({
        maxChars: z.number().int().min(50).max(8000).default(4000),
      })
      .strict(),
  })
  .strict();

const getMultipleSourcesStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_multiple_sources'),
    inputs: z
      .object({
        urls: z.array(z.string().trim().min(1)).max(20).default([]),
        includeActiveTab: z.boolean().default(true),
        includeSelectedTabs: z.boolean().default(true),
      })
      .strict(),
  })
  .strict();

const readMultiplePagesStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('read_multiple_pages'),
    inputs: z
      .object({
        maxCharsPerSource: z.number().int().min(500).max(25000).default(10000),
        concurrency: z.number().int().min(1).max(5).default(3),
        timeoutMs: z.number().int().min(1000).max(30000).default(10000),
      })
      .strict(),
  })
  .strict();

const extractStructuredInfoStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('extract_structured_information'),
    inputs: z
      .object({
        criteria: z.array(z.string().trim().min(1)).max(20).default([]),
        objective: z.string().trim().min(1),
      })
      .strict(),
  })
  .strict();

const compareSourcesStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('compare_sources'),
    inputs: z
      .object({
        criteria: z.array(z.string().trim().min(1)).max(20).default([]),
        objective: z.string().trim().min(1),
        recommend: z.boolean().default(false),
      })
      .strict(),
  })
  .strict();

const clickElementStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('click_element'),
    inputs: z
      .object({
        targetDescription: z.string().trim().min(1),
        selector: z.string().trim().min(1).nullable(),
        isConsequential: z.boolean().default(true),
      })
      .strict(),
  })
  .strict();

const filterPageStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('filter_page'),
    inputs: z
      .object({
        criteria: z.string().trim().min(1),
        selector: z.string().trim().min(1).nullable(),
      })
      .strict(),
  })
  .strict();

const getPageMetadataStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('get_page_metadata'),
    inputs: z.object({}).strict(),
  })
  .strict();

const composeEmailStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('compose_email'),
    inputs: z
      .object({
        recipient: z.string().trim().email(),
        subject: z.string().trim().min(1).max(200),
        bodyHint: z.string().trim().min(1).max(2000),
        includeSourceUrl: z.boolean().default(false),
        attachmentLabels: z.array(z.string().trim().min(1)).default([]),
      })
      .strict(),
  })
  .strict();

const sendEmailStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('send_email'),
    inputs: z
      .object({
        recipient: z.string().trim().email(),
        confirmationRequired: z.literal(true),
        providerConfigured: z.boolean(),
      })
      .strict(),
  })
  .strict();

const sendSlackStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('send_slack_message'),
    inputs: z
      .object({
        channel: z.string().trim().min(1),
        confirmationRequired: z.literal(true),
        providerConfigured: z.boolean(),
      })
      .strict(),
  })
  .strict();

const uploadDriveStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('upload_drive_file'),
    inputs: z
      .object({
        folderName: z.string().trim().min(1).nullable(),
        confirmationRequired: z.literal(true),
        providerConfigured: z.boolean(),
      })
      .strict(),
  })
  .strict();

const createCalendarStepSchema = z
  .object({
    ...baseStepFields,
    action: z.literal('create_calendar_event'),
    inputs: z
      .object({
        title: z.string().trim().min(1),
        timeExpression: z.string().trim().min(1),
        confirmationRequired: z.literal(true),
        providerConfigured: z.boolean(),
      })
      .strict(),
  })
  .strict();

export const actionStepZodSchema = z.discriminatedUnion('action', [
  fetchDataStepSchema,
  sortDataStepSchema,
  groupDataStepSchema,
  aggregateDataStepSchema,
  compareDataStepSchema,
  correlateDataStepSchema,
  generateReportStepSchema,
  formatReportStepSchema,
  deliverReportStepSchema,
  getActiveTabStepSchema,
  listTabsStepSchema,
  getSelectedTabsStepSchema,
  openTabStepSchema,
  openUrlStepSchema,
  getTabsStepSchema,
  closeTabStepSchema,
  searchWebStepSchema,
  navigateStepSchema,
  extractContentStepSchema,
  readPageStepSchema,
  clickElementStepSchema,
  filterPageStepSchema,
  getPageMetadataStepSchema,
  getSelectedTextStepSchema,
  getMultipleSourcesStepSchema,
  readMultiplePagesStepSchema,
  extractStructuredInfoStepSchema,
  compareSourcesStepSchema,
  composeEmailStepSchema,
  sendEmailStepSchema,
  sendSlackStepSchema,
  uploadDriveStepSchema,
  createCalendarStepSchema,
]);

export const actionPlanZodSchema = z
  .object({
    planVersion: z.literal('1.0'),
    intent: z.enum(PLANNABLE_INTENTS),
    entity: z.enum(PLANNABLE_ENTITIES),
    totalSteps: z.number().int().min(1),
    steps: z.array(actionStepZodSchema).min(1),
    summary: z.string().trim().min(1),
  })
  .strict();
