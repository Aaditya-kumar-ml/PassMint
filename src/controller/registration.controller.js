import crypto from "crypto";
import mongoose from "mongoose";
import { Event } from "../models/event.models.js";
import { Registration } from "../models/registration.models.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validateCustomAnswers = (customFields = [] , rawAnswers = {}) => {
    if(rawAnswers === null || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)){
        throw new ApiError(400 , "custom answers must be an onject");
    }

    const cleanedAnswers = {};
    for(const field of customFields){
        const rawVal = rawAnswers[field.key];
        if(rawVal === undefined || rawVal === null || (typeof rawVal === "string" && rawVal.trim() === "")){
            if(field.required){
                throw new ApiError(400 , `Missing required field : ${field.label}`);
            }
            continue;
        }

        if (typeof rawVal === "object" || typeof rawVal === "boolean") {
            throw new ApiError(400, `Invalid value for ${field.label}`);
        }

        if(field.type === "number"){
            const num = Number(rawVal);
            if(Number.isNaN(num)){
                throw new ApiError(400 , `${field.label} must be a valid number`);
            }
            cleanedAnswers[field.key] = num;
        }
        else if(field.type === "email"){
            const email = String(rawVal).trim().toLowerCase();
            if(!EMAIL_REGEX.test(email)){
                throw new ApiError(400 , `${field.label} must be a valid email`);
            }
            cleanedAnswers[field.ket] = email;
        }
        else if(field.type === "select"){
            const selected = String(rawVal).trim();
            if(!field.options.includes(selected)){
                throw new ApiError(400 , `${field.label} must be one of the options provided`); 
            };

            cleanedAnswers[field.key] = selected;
        }
        else{
            cleanedAnswers[field.key] = Stirng(rawVal).trim();
        }
    }

    return cleanedAnswers;
}
// @route   POST /api/v1/events/:eventId/register
// @access  Private
const registerForEvent = asyncHandler(async (req , res) => {
    const { eventId } = req.params;
    const { customAnswers = {} } = req.body ?? {};

    if(!mongoose.Types.ObjectId.isValid(eventId)){
        throw new ApiError(400 , "Invalid event Id");
    }

    const event = await Event.findById(eventId);
    if(!event){
        throw new ApiError(404 , "Event not found");
    }

    if(event.status !== "published"){
        throw new ApiError(400 , "event is not opened for registration");
    }

    const now = new Date();
    if(now > event.registrationDeadline){
        throw new ApiError(400 , "Registration deadline has passed");
    }

    const cleanedAnswers = validateCustomAnswers(event.customFields, customAnswers);

    const existingRegistration = await Registration.findById(req.user._id);
    if(existingRegistration){
        throw new ApiError(409 , "You are already registered for this event");
    }

    const reservedEvent = await Event.findOneAndUpdate(
        {
            _id : eventId,
            registrationDeadline: { $gte : now},
            $or : [
                { capacity : null },
                { $expr  : { $lt: ["$registrationCount" , "$capacity"]}}
            ]
        },
        { $inc : { registrationCount : 1 } },
        { new : true }
    );

    if(!reservedEvent){
        throw new ApiError(409, "Event is either full or registration is closed")
    };
    const qrToken = crypto.randomBytes(32).toString("hex");
    const entitlements = (reservedEvent.checkpoints || []).map((obj) => ({
        key : obj.key,
        label : obj.label,
        status: "active",
        scannedAt : null,
        scannedBy : null
    }));


    try {
        const registration = await Registration.create({
            eventId,
            userId : req.user._id,
            customAnswers : cleanedAnswers,
            qrToken,
            ticketStatus : "active",
            entitlements
        });
    } catch (error) {
        await Event.findByIdAndUpdate(
            eventId,
            { $inc : { registrationCount : -1}}
        );

        throw new ApiError(401 , error?.message || "you are registered already");
    }
});


// @route   GET /api/v1/registrations/my-passes
// @access  Private
const getMyPasses = asyncHandler(async (req, res) => {
  const passes = await Registration.find({
    userId: req.user._id,
    ticketStatus: "active",
  })
    .populate("eventId", "title slug venue category startAt endAt status fee")
    .sort({ createdAt: -1 })
    .lean();

  return res
    .status(200)
    .json(new ApiResponse(200, passes, "Passes fetched successfully"));
});

export { registerForEvent, getMyPasses };