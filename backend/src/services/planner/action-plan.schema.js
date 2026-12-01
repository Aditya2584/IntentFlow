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

export const ACTION_TYPES = [
  'fetch_data',
  'sort_data',
  'group_data',
  'aggregate_data',
  'generate_report',
  'format_report',
  'deliver_report',
];

const PLANNABLE_ENTITIES = ENTITY_NAMES.filter((entity) => entity !== 'unknown');
const PLANNABLE_INTENTS = INTENT_TYPES.filter((intent) => intent !== 'unsupported');

const stepOutputSchema = z
  .object({
    ref: z.string().trim().min(1),
    kind: z.enum([
      'dataset',
      'sorted_dataset',
      'grouped_dataset',
      'aggregated_dataset',
      'report_artifact',
      'formatted_report',
      'delivery_request',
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
        entity: z.enum(PLANNABLE_ENTITIES),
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

export const actionStepZodSchema = z.discriminatedUnion('action', [
  fetchDataStepSchema,
  sortDataStepSchema,
  groupDataStepSchema,
  aggregateDataStepSchema,
  generateReportStepSchema,
  formatReportStepSchema,
  deliverReportStepSchema,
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
