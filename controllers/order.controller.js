import mongoose from "mongoose";
import Cart from "../models/cart.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import { PAYPAL_BASE_URL, getPayPalAccessToken } from "../config/paypal.js";

const ALLOWED_TRANSITIONS = {
  pending: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [], // Terminal state — cannot revert a delivered order
  cancelled: [],
};

// Re-verify live DB prices & stock (never charge stale cart prices)
const loadVerifiedCartForCheckout = async (userId) => {
  const cart = await Cart.findOne({ user: userId });
  if (!cart || cart.products.length === 0) {
    throw new ApiError(404, "Your cart is empty");
  }

  const productIds = cart.products.map((i) => i.productId);
  const liveProducts = await Product.find({ _id: { $in: productIds } })
    .select("title price stock images")
    .lean();
  const productMap = new Map(liveProducts.map((p) => [p._id.toString(), p]));

  let liveTotal = 0;
  let totalProducts = 0;
  const verifiedItems = cart.products.map((item) => {
    const live = productMap.get(item.productId.toString());
    if (!live) {
      throw new ApiError(404, `Product "${item.title}" is no longer available`);
    }
    if (item.quantity > live.stock) {
      throw new ApiError(400, `Only ${live.stock} left for "${live.title}"`);
    }
    liveTotal += live.price * item.quantity;
    totalProducts += item.quantity;
    return {
      productId: live._id,
      title: live.title,
      price: live.price,
      image: live.images?.[0] || item.image,
      quantity: item.quantity,
    };
  });

  return {
    cart,
    verifiedItems,
    totalProducts,
    totalPrice: Math.round(liveTotal * 100) / 100,
  };
};

// Idempotent order creation + atomic stock deduction + cart clear
const finalizeOrder = async ({
  userId,
  shippingAddress,
  paymentProvider,
  paymentId,
  gatewayOrderId,
  currency = "USD",
}) => {
  const existingOrder = await Order.findOne({ paymentId }).lean();
  if (existingOrder) return existingOrder;

  const { cart, verifiedItems, totalProducts, totalPrice } =
    await loadVerifiedCartForCheckout(userId);

  // Atomically decrement stock for each item (prevents race-condition overselling)
  for (const item of verifiedItems) {
    const updated = await Product.findOneAndUpdate(
      { _id: item.productId, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } },
    );
    if (!updated) {
      throw new ApiError(
        409,
        `"${item.title}" just went out of stock during checkout`,
      );
    }
  }

  const newOrder = await Order.create({
    user: userId,
    products: verifiedItems,
    totalProducts,
    totalPrice,
    currency,
    shippingAddress: shippingAddress.trim(),
    paymentProvider,
    paymentId,
    gatewayOrderId,
    paymentStatus: "paid",
  });

  await cart.deleteOne();
  return newOrder;
};

// POST /api/v1/orders/paypal/create-order
export const createPayPalOrder = asyncHandler(async (req, res) => {
  const { shippingAddress } = req.body;
  if (!shippingAddress?.trim()) {
    throw new ApiError(400, "Please provide your delivery address");
  }

  const { totalPrice } = await loadVerifiedCartForCheckout(req.user._id);
  const accessToken = await getPayPalAccessToken();

  const ppRes = await fetch(`${PAYPAL_BASE_URL}/v2/checkout/orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          description: "CartFish E-Commerce Order",
          amount: { currency_code: "USD", value: totalPrice.toFixed(2) },
        },
      ],
      application_context: {
        return_url:
          process.env.PAYPAL_RETURN_URL ||
          "http://localhost:5173/checkout/success",
        cancel_url:
          process.env.PAYPAL_CANCEL_URL ||
          "http://localhost:5173/checkout/cancel",
      },
    }),
  });

  if (!ppRes.ok) {
    throw new ApiError(502, "Unable to create PayPal checkout order");
  }
  const data = await ppRes.json();
  const approvalUrl = data.links?.find((link) => link.rel === "approve")?.href;

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { paypalOrderId: data.id, approvalUrl },
        "PayPal order created",
      ),
    );
});

// POST /api/v1/orders/paypal/capture-order
export const capturePayPalOrder = asyncHandler(async (req, res) => {
  const { orderId, shippingAddress } = req.body;
  if (!orderId || !shippingAddress?.trim()) {
    throw new ApiError(400, "PayPal orderId and shippingAddress are required");
  }

  const accessToken = await getPayPalAccessToken();
  const ppRes = await fetch(
    `${PAYPAL_BASE_URL}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    },
  );

  const data = await ppRes.json();
  if (!ppRes.ok || data.status !== "COMPLETED") {
    throw new ApiError(400, "PayPal payment was not completed");
  }

  const order = await finalizeOrder({
    userId: req.user._id,
    shippingAddress,
    paymentProvider: "paypal",
    paymentId: data.id,
    gatewayOrderId: orderId,
    currency: "USD",
  });

  return res
    .status(201)
    .json(
      new ApiResponse(
        201,
        { status: data.status, order },
        "PayPal payment captured",
      ),
    );
});

// GET /api/v1/orders — Current user's order history (newest first)
export const getUserOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .select("-user -__v")
    .lean();

  return res
    .status(200)
    .json(new ApiResponse(200, orders, "Order history fetched successfully"));
});

// PATCH /api/v1/orders/:orderId/status — Admin only + State Machine + runValidators
export const updateOrderStatus = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { status } = req.body;
  if (!mongoose.isValidObjectId(orderId)) {
    throw new ApiError(400, "Invalid order ID");
  }
  if (!status) throw new ApiError(400, "New order status is required");

  const existing = await Order.findById(orderId).select("orderStatus");
  if (!existing) throw new ApiError(404, "Order not found");

  const legalNext = ALLOWED_TRANSITIONS[existing.orderStatus] || [];
  if (!legalNext.includes(status)) {
    throw new ApiError(
      400,
      `Cannot transition order from "${existing.orderStatus}" to "${status}"`,
    );
  }

  const updateFields = { orderStatus: status };
  if (status === "delivered") updateFields.deliveredAt = new Date();

  const updatedOrder = await Order.findByIdAndUpdate(orderId, updateFields, {
    new: true,
    runValidators: true,
  }).lean();

  return res
    .status(200)
    .json(
      new ApiResponse(200, updatedOrder, "Order status updated successfully"),
    );
});
