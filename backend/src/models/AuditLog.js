import mongoose from 'mongoose';

export const AUDIT_EVENT_TYPES = [
  'PERMISSION_GRANTED',
  'PERMISSION_DENIED',
  'APPROVAL_REQUESTED',
  'APPROVAL_APPROVED',
  'APPROVAL_REJECTED',
  'APPROVAL_EXPIRED',
  'INVALID_APPROVAL_ATTEMPT',
  'SELF_APPROVAL_ATTEMPT',
  'WORKFLOW_CONSTRUCTION_REQUESTED',
  'WORKFLOW_CONSTRUCTED',
  'WORKFLOW_BLOCKED',
  'WORKFLOW_VALIDATION_FAILED',
  'WORKFLOW_VERSION_CREATED',
  'WORKFLOW_EXECUTION_STARTED',
  'WORKFLOW_EXECUTED',
  'WORKFLOW_EXECUTION_FAILED',
  'WORKFLOW_EXECUTION_SKIPPED',
  'WORKFLOW_EXECUTION_CANCELLED',
];

const auditLogSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    actorId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    actorRole: {
      type: String,
      trim: true,
      default: null,
    },
    eventType: {
      type: String,
      required: true,
      enum: AUDIT_EVENT_TYPES,
      index: true,
    },
    targetId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    targetType: {
      type: String,
      required: true,
      enum: ['workflow', 'approval_request'],
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    result: {
      type: String,
      required: true,
      enum: ['SUCCESS', 'DENIED', 'BLOCKED', 'ERROR'],
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

auditLogSchema.index({ targetId: 1, timestamp: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

export default AuditLog;
