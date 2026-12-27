import { Router } from "express";
import {
  createEvent,
  getEventBySlug,
  getEventById,
  getMyEvents,
  updateEvent,
  deleteEvent,
  addScanner,
  removeScanner
} from "../controller/event.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/slug/:slug").get(getEventBySlug);// to find with slug

// Protected routes
router.route("/my-events").get(verifyJWT, getMyEvents); // get all events
router.route("/").post(verifyJWT, createEvent); // create events

router
  .route("/:eventId") // find event by id
  .get(getEventById) 
  .patch(verifyJWT, updateEvent) // update event
  .delete(verifyJWT, deleteEvent); // delete event


router.route("/:eventId/scanners").post(verifyJWT, addScanner); // addscanner
router.route("/:eventId/scanners/:userId").delete(verifyJWT, removeScanner); // remove scanner

import { registerForEvent } from "../controller/registration.controller.js";
router.route("/:eventId/register").post(verifyJWT , registerForEvent);

export default router;
