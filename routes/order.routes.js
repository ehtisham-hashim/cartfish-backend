import express from "express";
import {
  capturePayPalOrder,
  createPayPalOrder,
  getUserOrders,
  updateOrderStatus,
} from "../controllers/order.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";

const router = express.Router();
router.use(verifyJWT);

// User order history
router.get("/", getUserOrders);

// PayPal international checkout & capture
router.post("/paypal/create-order", createPayPalOrder);
router.post("/paypal/capture-order", capturePayPalOrder);

// Admin fulfillment status update
router.patch("/:orderId/status", authorizeRoles("admin"), updateOrderStatus);

export default router;
