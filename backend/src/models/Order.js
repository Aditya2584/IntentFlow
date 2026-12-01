import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema(
  {
    productName: {
      type: String,
      required: [true, 'productName is required'],
      trim: true,
    },
    quantity: {
      type: Number,
      required: [true, 'quantity is required'],
      min: [1, 'quantity must be at least 1'],
    },
    unitPrice: {
      type: Number,
      required: [true, 'unitPrice is required'],
      min: [0, 'unitPrice cannot be negative'],
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: [true, 'orderId is required'],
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
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items) => Array.isArray(items) && items.length > 0,
        message: 'Order must contain at least one item',
      },
    },
    totalAmount: {
      type: Number,
      required: [true, 'totalAmount is required'],
      min: [0, 'totalAmount cannot be negative'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: ['pending', 'processing', 'completed', 'cancelled'],
        message: 'status must be pending, processing, completed, or cancelled',
      },
      default: 'pending',
      index: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

orderSchema.index({ customer: 1, createdAt: -1 });

const Order = mongoose.model('Order', orderSchema);

export default Order;
