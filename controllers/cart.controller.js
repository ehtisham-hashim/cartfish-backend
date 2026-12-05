import Joi from "joi";
import mongoose from "mongoose";
import Cart from "../models/cart.model.js";
import Product from "../models/product.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";

const addToCartSchema = Joi.object({
  quantity: Joi.number().integer().min(1).max(99).default(1),
}).options({ stripUnknown: true });

// Single source of truth: avoids += / -= drift and IEEE-754 floating-point bugs
const recalculateCart = (cart) => {
  cart.totalProducts = cart.products.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  const rawTotal = cart.products.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  cart.totalCartPrice = Math.round(rawTotal * 100) / 100;
};

// POST /api/v1/cart/:productId — Add item or increment existing quantity
export const addToCart = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.isValidObjectId(productId)) {
    throw new ApiError(400, "Invalid product ID format");
  }

  const { error, value } = addToCartSchema.validate(req.body || {});
  if (error) throw new ApiError(400, error.details[0].message);
  const { quantity } = value;

  const product = await Product.findById(productId)
    .select("title price stock images")
    .lean();
  if (!product) throw new ApiError(404, "Product not found");

  let cart = await Cart.findOne({ user: req.user._id });
  if (!cart) {
    cart = new Cart({ user: req.user._id, products: [] });
  }

  const existingIdx = cart.products.findIndex((item) =>
    item.productId.equals(productId),
  );

  const nextQty =
    existingIdx !== -1
      ? cart.products[existingIdx].quantity + quantity
      : quantity;

  // Strictly ">" (not ">=") so customers can buy the exact remaining stock
  if (nextQty > product.stock) {
    throw new ApiError(400, `Only ${product.stock} item(s) available in stock`);
  }

  if (existingIdx !== -1) {
    cart.products[existingIdx].quantity = nextQty;
    cart.products[existingIdx].price = product.price; // Refresh snapshot price
  } else {
    cart.products.push({
      productId: product._id,
      title: product.title,
      price: product.price,
      image: product.images?.[0] || "",
      quantity,
    });
  }

  recalculateCart(cart);
  await cart.save();

  return res
    .status(200)
    .json(new ApiResponse(200, cart, "Product added to cart successfully"));
});

// GET /api/v1/cart — Always returns clean cart shape (even when empty)
export const getUserCart = asyncHandler(async (req, res) => {
  const cart = await Cart.findOne({ user: req.user._id }).select("-__v").lean();
  const payload = cart || {
    products: [],
    totalProducts: 0,
    totalCartPrice: 0,
  };

  return res
    .status(200)
    .json(new ApiResponse(200, payload, "User cart fetched successfully"));
});

// GET /api/v1/cart/count — Lightweight endpoint for navbar cart badge
export const getCartCount = asyncHandler(async (req, res) => {
  const cart = await Cart.findOne({ user: req.user._id })
    .select("totalProducts")
    .lean();

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { totalProducts: cart?.totalProducts || 0 },
        "Cart count fetched",
      ),
    );
});
// PATCH /api/v1/cart/increase/:productId
export const increaseCartItem = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.isValidObjectId(productId)) {
    throw new ApiError(400, "Invalid product ID format");
  }

  const [product, cart] = await Promise.all([
    Product.findById(productId).select("price stock").lean(),
    Cart.findOne({ user: req.user._id }),
  ]);

  if (!product) throw new ApiError(404, "Product not found");
  if (!cart) throw new ApiError(404, "Cart not found");

  const idx = cart.products.findIndex((item) =>
    item.productId.equals(productId),
  );
  if (idx === -1) throw new ApiError(404, "Product not found in cart");

  if (cart.products[idx].quantity + 1 > product.stock) {
    throw new ApiError(
      400,
      `Product out of stock (only ${product.stock} left)`,
    );
  }

  cart.products[idx].quantity += 1;
  cart.products[idx].price = product.price;
  recalculateCart(cart);
  await cart.save();

  return res
    .status(200)
    .json(new ApiResponse(200, cart, "Product quantity increased"));
});

// PATCH /api/v1/cart/decrease/:productId
export const decreaseCartItem = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.isValidObjectId(productId)) {
    throw new ApiError(400, "Invalid product ID format");
  }

  const cart = await Cart.findOne({ user: req.user._id });
  if (!cart) throw new ApiError(404, "Cart not found");

  const idx = cart.products.findIndex((item) =>
    item.productId.equals(productId),
  );
  if (idx === -1) throw new ApiError(404, "Product not found in cart");

  if (cart.products[idx].quantity > 1) {
    cart.products[idx].quantity -= 1;
  } else {
    cart.products.splice(idx, 1);
  }

  if (cart.products.length === 0) {
    await cart.deleteOne();
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { products: [], totalProducts: 0, totalCartPrice: 0 },
          "Cart cleared",
        ),
      );
  }

  recalculateCart(cart);
  await cart.save();

  return res
    .status(200)
    .json(new ApiResponse(200, cart, "Product quantity decreased"));
});

// DELETE /api/v1/cart/item/:productId
export const removeCartItem = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.isValidObjectId(productId)) {
    throw new ApiError(400, "Invalid product ID format");
  }

  const cart = await Cart.findOne({ user: req.user._id });
  if (!cart) throw new ApiError(404, "Cart not found");

  const idx = cart.products.findIndex((item) =>
    item.productId.equals(productId),
  );
  if (idx === -1) throw new ApiError(404, "Product not found in cart");

  cart.products.splice(idx, 1);

  if (cart.products.length === 0) {
    await cart.deleteOne();
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { products: [], totalProducts: 0, totalCartPrice: 0 },
          "Cart removed successfully",
        ),
      );
  }

  recalculateCart(cart);
  await cart.save();

  return res
    .status(200)
    .json(new ApiResponse(200, cart, "Product removed from cart"));
});
