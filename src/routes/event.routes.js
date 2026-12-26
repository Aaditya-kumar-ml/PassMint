import { Router } from "express";
import {
  createEvent,
  getEventBySlug,
  getEventById,
  getMyEvents,
  updateEvent,
  deleteEvent,
} from "../controller/event.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/slug/:slug").get(getEventBySlug);

// Protected routes
router.route("/my-events").get(verifyJWT, getMyEvents);
router.route("/").post(verifyJWT, createEvent);

router
  .route("/:eventId")
  .get(getEventById)
  .patch(verifyJWT, updateEvent)
  .delete(verifyJWT, deleteEvent);

export default router;
