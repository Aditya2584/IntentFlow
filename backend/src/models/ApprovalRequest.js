import mongoose from 'mongoose';

const approvalRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      required: [true, 'requestId is required'],
      unique: true,
      trim: true,
      index: true,
    },
    workflowId: {
      type: String,
      required: [true, 'workflowId is required'],
      trim: true,
      index: true,
    },
    requesterId: {
      type: String,
      required: [true, 'requesterId is required'],
      trim: true,
      index: true,
    },
    requesterRole: {
      type: String,
      required: [true, 'requesterRole is required'],
      enum: ['ADMIN', 'MANAGER', 'ANALYST', 'VIEWER'],
    },
    approverId: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },
    approverRole: {
      type: String,
      enum: ['ADMIN', 'MANAGER', 'ANALYST', 'VIEWER', null],
      default: null,
    },
    requiredApproverRole: {
      type: [String],
      required: true,
      validate: {
        validator: (roles) =>
          Array.isArray(roles) &&
          roles.length > 0 &&
          roles.every((r) => ['ADMIN', 'MANAGER'].includes(r)),
        message: 'requiredApproverRole must contain eligible approver roles (ADMIN or MANAGER)',
      },
    },
    actionPlan: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    riskAssessment: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'],
      default: 'PENDING',
      index: true,
    },
    reason: {
      type: String,
      required: [true, 'reason is required'],
      trim: true,
    },
    expiresAt: {
      type: Date,
      required: [true, 'expiresAt is required'],
      index: true,
    },
    decidedAt: {
      type: Date,
      default: null,
    },
    decisionComment: {
      type: String,
      trim: true,
      default: null,
    },
    policyVersion: {
      type: String,
      required: [true, 'policyVersion is required'],
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    minimize: false,
  }
);

approvalRequestSchema.index({ requesterId: 1, status: 1, createdAt: -1 });
approvalRequestSchema.index({ status: 1, expiresAt: 1 });

const ApprovalRequest = mongoose.model('ApprovalRequest', approvalRequestSchema);

export default ApprovalRequest;
