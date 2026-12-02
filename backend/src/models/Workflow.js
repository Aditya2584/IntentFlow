import mongoose from 'mongoose';

export const WORKFLOW_STATES = ['DRAFT', 'VALIDATING', 'BLOCKED', 'READY', 'FAILED_VALIDATION'];

const workflowSchema = new mongoose.Schema(
  {
    workflowId: {
      type: String,
      required: [true, 'workflowId is required'],
      trim: true,
      index: true,
    },
    workflowVersion: {
      type: Number,
      required: true,
      min: 1,
      default: 1,
    },
    workflowStatus: {
      type: String,
      required: true,
      enum: WORKFLOW_STATES,
      default: 'DRAFT',
      index: true,
    },
    sourceActionPlanId: {
      type: String,
      required: true,
      trim: true,
    },
    planHash: {
      type: String,
      required: true,
      trim: true,
    },
    workflowHash: {
      type: String,
      required: true,
      trim: true,
    },
    requesterId: {
      type: String,
      required: [true, 'requesterId is required'],
      trim: true,
      index: true,
    },
    requesterRole: {
      type: String,
      required: true,
      enum: ['ADMIN', 'MANAGER', 'ANALYST', 'VIEWER'],
    },
    policyVersion: {
      type: String,
      required: true,
      trim: true,
    },
    nodes: {
      type: [mongoose.Schema.Types.Mixed],
      required: true,
    },
    edges: {
      type: [mongoose.Schema.Types.Mixed],
      required: true,
    },
    executionConfig: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    actionPlanSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    riskAssessmentSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    approvalSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    blockedReasons: {
      type: [String],
      default: [],
    },
    validationErrors: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    immutable: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    minimize: false,
  }
);

workflowSchema.index({ workflowId: 1, workflowVersion: 1 }, { unique: true });
workflowSchema.index({ requesterId: 1, workflowStatus: 1, createdAt: -1 });
workflowSchema.index({ createdAt: -1 });

const Workflow = mongoose.model('Workflow', workflowSchema);

export default Workflow;
