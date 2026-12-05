import express from "express";
import {
  addToCart,
  decreaseCartItem,
  getCartCount,
  getUserCart,
  increaseCartItem,
  removeCartItem,
} from "../controllers/cart.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = express.Router();

// Every single cart route requires a logged-in user
router.use(verifyJWT);

router.get("/", getUserCart);
router.get("/count", getCartCount);
router.post("/:productId", addToCart);
router.patch("/increase/:productId", increaseCartItem);
router.patch("/decrease/:productId", decreaseCartItem);
router.delete("/item/:productId", removeCartItem);

export default router;
