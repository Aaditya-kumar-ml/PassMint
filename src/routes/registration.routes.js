import { Router } from "express";
import { getMyPasses , verifyPayment } from "../controller/registration.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/my-passes").get(verifyJWT, getMyPasses);
router.route("/verify-payment").post(verifyJWT, verifyPayment);

export default router;
