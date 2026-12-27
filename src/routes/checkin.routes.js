import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js";
import {
  scanTicket,
  getScannedBy,
} from "../controller/checkin.controller.js";

const router = Router();

router.use(verifyJWT);

router.post("/:eventId/scan", scanTicket);
router.post("/:eventId/:registrationId/scanned-by", getScannedBy);

export default router;
