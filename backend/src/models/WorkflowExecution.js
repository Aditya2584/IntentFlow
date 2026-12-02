import mongoose from 'mongoose';

export const EXECUTION_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED'];
export const NODE_EXECUTION_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED'];

const nodeExecutionResultSchema = new mongoose.Schema(
  {
    nodeId: { type: String, required: true, trim: true },
    toolId: { type: String, required: true, trim: true },
    toolName: { type: String, required: true, trim: true },
    status: {
      type: String,
      required: true,
      enum: NODE_EXECUTION_STATUSES,
    },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    durationMs: { type: Number, min: 0, default: 0 },
    inputSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    output: { type: mongoose.Schema.Types.Mixed, default: null },
    error: {
      code: { type: String, default: null },
      message: { type: String, default: null },
    },
  },
  { _id: false }
);

const workflowExecutionSchema = new mongoose.Schema(
  {
    executionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    executionKey: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    workflowId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    workflowVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    requesterId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    executionStatus: {
      type: String,
      required: true,
      enum: EXECUTION_STATUSES,
      index: true,
    },
    nodeResults: {
      type: [nodeExecutionResultSchema],
      default: [],
    },
    finalResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    error: {
      code: { type: String, default: null },
      message: { type: String, default: null },
      failedNodeId: { type: String, default: null },
    },
    startedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

workflowExecutionSchema.index({ workflowId: 1, workflowVersion: 1, startedAt: -1 });
workflowExecutionSchema.index({ executionKey: 1, startedAt: -1 });

const WorkflowExecution = mongoose.model('WorkflowExecution', workflowExecutionSchema);

export default WorkflowExecution;

