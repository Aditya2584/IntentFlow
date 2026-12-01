import mongoose from 'mongoose';

const customerSchema = new mongoose.Schema(
  {
    customerId: {
      type: String,
      required: [true, 'customerId is required'],
      unique: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address'],
    },
    accountStatus: {
      type: String,
      required: true,
      enum: {
        values: ['active', 'inactive', 'suspended'],
        message: 'accountStatus must be active, inactive, or suspended',
      },
      default: 'active',
      index: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

customerSchema.index({ createdAt: -1 });

const Customer = mongoose.model('Customer', customerSchema);

export default Customer;
