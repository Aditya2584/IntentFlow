import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    transactionId: {
      type: String,
      required: [true, 'transactionId is required'],
      unique: true,
      trim: true,
      index: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      required: [true, 'customer reference is required'],
      index: true,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: [true, 'order reference is required'],
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'amount is required'],
      min: [0, 'amount cannot be negative'],
    },
    currency: {
      type: String,
      required: true,
      default: 'INR',
      uppercase: true,
      trim: true,
    },
    status: {
      type: String,
      required: [true, 'status is required'],
      enum: {
        values: ['successful', 'failed', 'pending'],
        message: 'status must be successful, failed, or pending',
      },
      index: true,
    },
    paymentMethod: {
      type: String,
      required: [true, 'paymentMethod is required'],
      enum: {
        values: ['UPI', 'card', 'net_banking', 'wallet'],
        message: 'paymentMethod must be UPI, card, net_banking, or wallet',
      },
      index: true,
    },
    bankName: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },
    failureReason: {
      type: String,
      trim: true,
      default: null,
    },
    transactionDate: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

paymentSchema.index({ status: 1, bankName: 1 });
paymentSchema.index({ customer: 1, transactionDate: -1 });

const Payment = mongoose.model('Payment', paymentSchema);

export default Payment;
