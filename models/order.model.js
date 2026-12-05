import mongoose, { Schema } from "mongoose";

const orderItemSubSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    title: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    image: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    products: { type: [orderItemSubSchema], required: true },
    totalProducts: { type: Number, required: true, min: 1 },
    totalPrice: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "USD", uppercase: true },
    shippingAddress: { type: String, required: true, trim: true, minlength: 6 },
    paymentProvider: {
      type: String,
      enum: ["razorpay", "paypal", "stripe"],
      required: true,
    },
    paymentId: { type: String, required: true, unique: true }, // Idempotency guard
    gatewayOrderId: { type: String },
    paymentStatus: {
      type: String,
      enum: ["paid", "failed", "refunded"],
      default: "paid",
    },
    orderStatus: {
      type: String,
      enum: ["pending", "processing", "shipped", "delivered", "cancelled"],
      default: "pending",
      index: true,
    },
    deliveredAt: { type: Date },
  },
  { timestamps: true },
);

// Fast user order history sorted newest-first
orderSchema.index({ user: 1, createdAt: -1 });

const Order = mongoose.model("Order", orderSchema);

export default Order;
