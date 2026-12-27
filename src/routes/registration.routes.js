import { Router } from "express";
import { getMyPasses } from "../controller/registration.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/my-passes").get(verifyJWT, getMyPasses);

export default router;
