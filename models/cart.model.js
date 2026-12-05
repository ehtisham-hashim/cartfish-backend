import mongoose, { Schema } from "mongoose";

const cartItemSubSchema = new Schema(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    title: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    image: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, default: 1 },
  },
  { _id: false }, // Subitems are already uniquely identified by productId
);

const cartSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true, // Guarantees at most 1 active cart per user
    },
    products: [cartItemSubSchema],
    totalProducts: { type: Number, default: 0, min: 0 },
    totalCartPrice: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

const Cart = mongoose.model("Cart", cartSchema);

export default Cart;
