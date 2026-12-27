import mongoose from "mongoose";
import { Event } from "../models/event.models.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { User } from "../models/user.models.js";

// Helper to generate a URL-safe slug from title
const generateSlug = (title) => {
    return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
};

const createEvent = asyncHandler(async (req, res) => {
    const {
        title,
        slug,
        description,
        venue,
        category,
        startAt,
        endAt,
        registrationDeadline,
        capacity,
        fee,
        visibility,
        status,
        checkpoints,
        customFields,
    } = req.body;

    if (!title || !description || !venue || !startAt || !endAt || !registrationDeadline) {
        throw new ApiError(
        400,
        "title, description, venue, startAt, endAt, and registrationDeadline are required"
        );
    }

    const parsedStart = new Date(startAt);
    const parsedEnd = new Date(endAt);
    const parsedDeadline = new Date(registrationDeadline);

    if (isNaN(parsedStart.getTime()) || isNaN(parsedEnd.getTime()) || isNaN(parsedDeadline.getTime())) {
        throw new ApiError(400, "startAt, endAt, and registrationDeadline must be valid dates");
    }

    if (parsedEnd <= parsedStart) {
        throw new ApiError(400, "endAt must be after startAt");
    }

    if (parsedDeadline > parsedStart) {
        throw new ApiError(400, "registrationDeadline must be on or before startAt");
    }

    if (capacity !== undefined && capacity !== null && Number(capacity) < 1) {
        throw new ApiError(400, "capacity must be at least 1 or null for unlimited");
    }

    if (fee !== undefined && Number(fee) < 0) {
        throw new ApiError(400, "fee cannot be negative");
    }

    let finalSlug = slug ? generateSlug(slug) : generateSlug(title);
    const existingSlug = await Event.findOne({ slug: finalSlug }).lean();
    if (existingSlug) {
        finalSlug = `${finalSlug}-${Date.now().toString(36)}`;
    }

    const event = await Event.create({
        title: title.trim(),
        slug: finalSlug,
        description: description.trim(),
        venue: venue.trim(),
        category: category ? category.trim().toLowerCase() : "other",
        startAt: parsedStart,
        endAt: parsedEnd,
        registrationDeadline: parsedDeadline,
        capacity: capacity === null || capacity === undefined ? null : Number(capacity),
        registrationCount: 0,
        fee: fee !== undefined ? Number(fee) : 0,
        organizerId: req.user._id,
        scanners: [],
        visibility: visibility || "public",
        status: status || "published",
        checkpoints: Array.isArray(checkpoints) && checkpoints.length > 0 ? checkpoints : undefined,
        customFields: Array.isArray(customFields) ? customFields : [],
    });

    return res
    .status(201)
    .json(new ApiResponse(201, event, "Event created successfully"));
});

// @route   GET /api/v1/events/slug/:slug
// @access  Public
const getEventBySlug = asyncHandler(async (req, res) => {
    const { slug } = req.params;

    const event = await Event.findOne({ slug: slug.toLowerCase().trim() })
        .populate("organizerId", "name email")
        .lean();

    if (!event) {
        throw new ApiError(404, "Event not found");
    }

    return res
    .status(200)
    .json(new ApiResponse(200, event, "Event fetched successfully"));
});

// @route   GET /api/v1/events/:eventId
// @access  Public
const getEventById = asyncHandler(async (req, res) => {
    const { eventId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(eventId)) {
        throw new ApiError(400, "Invalid event ID");
    }

    const event = await Event.findById(eventId)
        .populate("organizerId", "name email")
        .lean();

    if (!event) {
        throw new ApiError(404, "Event not found");
    }

    return res
        .status(200)
        .json(new ApiResponse(200, event, "Event fetched successfully"));
});

// @route   GET /api/v1/events/my-events
// @access  Private (Organizer)
const getMyEvents = asyncHandler(async (req, res) => {
  const events = await Event.find({ organizerId: req.user._id })
    .sort({ createdAt: -1 })
    .lean();

  return res
    .status(200)
    .json(new ApiResponse(200, events, "Organizer events fetched successfully"));
});


// @route   PATCH /api/v1/events/:eventId
// @access  Private (Organizer only)
const updateEvent = asyncHandler(async (req, res) => {
    const { eventId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(eventId)) {
        throw new ApiError(400, "Invalid event ID");
    }

    const event = await Event.findById(eventId);
    if (!event) {
        throw new ApiError(404, "Event not found");
    }

    if (event.organizerId.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You are not authorized to update this event");
    }

    const allowedFields = [
        "title",
        "description",
        "venue",
        "category",
        "startAt",
        "endAt",
        "registrationDeadline",
        "capacity",
        "fee",
        "visibility",
        "status",
        "checkpoints",
        "customFields",
    ];

    if (
        req.body.capacity !== undefined &&
        req.body.capacity !== null &&
        Number(req.body.capacity) < event.registrationCount
    ) {
        throw new ApiError(
        400,
        `Capacity cannot be less than current registrationCount (${event.registrationCount})`
        );
    }

    if (req.body.fee !== undefined && Number(req.body.fee) < 0) {
        throw new ApiError(400, "fee cannot be negative");
    }

    for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
        event[field] = req.body[field];
        }
    }

    if (event.endAt <= event.startAt) {
        throw new ApiError(400, "endAt must be after startAt");
    }

    if (event.registrationDeadline > event.startAt) {
        throw new ApiError(400, "registrationDeadline must be on or before startAt");
    }

    await event.save();

    return res
        .status(200)
        .json(new ApiResponse(200, event, "Event updated successfully"));
});

// @route   DELETE /api/v1/events/:eventId
// @access  Private (Organizer only)
const deleteEvent = asyncHandler(async (req, res) => {
    const { eventId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(eventId)) {
        throw new ApiError(400, "Invalid event ID");
    }

    const event = await Event.findById(eventId);
    if (!event) {
        throw new ApiError(404, "Event not found");
    }

    if (event.organizerId.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You are not authorized to delete this event");
    }

    await Event.deleteOne({_id : eventId});

    return res
        .status(200)
        .json(new ApiResponse(200, null, "Event deleted successfully"));
});

// @route   POST /api/v1/events/:eventId/scanners
// @access  Private (Organizer only)
const addScanner = asyncHandler(async (req , res) => {
    const {eventId} = req.params;
    const {email} = req.body;
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
        throw new ApiError(400, "Invalid event ID");
    }
    if(!email || typeof email !== "string" || !email.trim()){
        throw new ApiError(400 , "provide scanner email");
    }

    const event = await Event.findById(eventId);
    if(!event){
        throw new ApiError(404 , "event not found");
    }

    if(event.organizerId.toString() !== req.user._id.toString()){
        throw new ApiError(403 , "you are not authorized to manage scanner for this event");
    }

    const scannerUser = await User.findOne({email : email.trim().toLowerCase()});
    if(!scannerUser){
        throw new ApiError(404 , "user not found");
    }

    if(event.scanners.some((id) => id.toString() === scannerUser._id.toString())){
        throw new ApiError(400 , "organizer already has scanner permission");
    };

    event.scanners.push(scannerUser._id);
    await event.save({ validateBeforeSave : false});

    const updatedScanner = await Event.findById(eventId)
                           .populate("scanners" , "name email");
    return res.status(200)
    .json(
        new ApiResponse(
            200,
            updatedScanner.scanners,
            "scanner added successfully"
        )
    );
});


// @route   DELETE /api/v1/events/:eventId/scanners/:userId
// @access  Private (Organizer only)
const removeScanner = asyncHandler(async (req, res) => {
    const { eventId, userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(eventId) || !mongoose.Types.ObjectId.isValid(userId)) {
        throw new ApiError(400, "Invalid event ID or user ID");
    }

    const event = await Event.findById(eventId);
    if (!event) {
        throw new ApiError(404, "event not found");
    }

    if (event.organizerId.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "you are not authorized to manage scanner for this event");
    }

    const normalizedUserId = userId.toLowerCase();
    const isScanner = event.scanners.some((id) => id.toString() === normalizedUserId);
    if (!isScanner) {
        throw new ApiError(404, "user is not a scanner for this event");
    }

    event.scanners = event.scanners.filter((id) => id.toString() !== normalizedUserId);
    await event.save();

    const updatedEvent = await Event.findById(eventId)
        .populate("scanners", "name email");

    return res.status(200).json(
        new ApiResponse(
            200,
            updatedEvent.scanners,
            "scanner removed successfully"
        )
    );
});


export {
  createEvent,
  getEventBySlug,
  getEventById,
  getMyEvents,
  updateEvent,
  deleteEvent,
  addScanner,
  removeScanner
};