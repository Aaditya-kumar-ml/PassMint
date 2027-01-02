import mongoose from "mongoose";
import { Event } from "../models/event.models.js";
import { Registration } from "../models/registration.models.js";
import { CheckInLog } from "../models/checkInLog.models.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";


const isValidObjectId = (id) =>
    typeof id === "string" &&
    mongoose.Types.ObjectId.isValid(id);

const isOrganizer = (event, userId) =>
    event.organizerId.toString() === userId.toString();
const isAuthorizedScanner = (event, userId) =>
    isOrganizer(event, userId) ||
    event.scanners.some((id) => id.toString() === userId.toString());

const handleFailedScan = async ({
  event,
  checkpointDef,
  normalizedToken,
  normalizedCheckpoint,
  scannerId,
}) => {
    const existing = await Registration.findOne({qrToken : normalizedToken});

    if(!existing){
        await CheckInLog.create({
            eventId : event._id,
            checkpoint : normalizedCheckpoint,
            scannedBy : scannerId,
            result : "invalid"
        });
        throw new ApiError(404 , "invalid qr token");
    }

    if (existing.eventId.toString() !== event._id.toString()) {
        await CheckInLog.create({
            eventId: event._id,
            registrationId: existing._id,
            checkpoint: normalizedCheckpoint,
            scannedBy: scannerId,
            result: "wrong_event",
        });
        throw new ApiError(400, "This ticket belongs to a different event");
    }


    if (existing.ticketStatus === "cancelled") {
        await CheckInLog.create({
            eventId: event._id,
            registrationId: existing._id,
            checkpoint: normalizedCheckpoint,
            scannedBy: scannerId,
            result: "cancelled",
        });
        throw new ApiError(409, "This ticket has been cancelled");
    }
    const entitlement = existing.entitlements.find(
        (ent) => ent.key === normalizedCheckpoint
    );

    if (existing.ticketStatus === "pending_payment") {
        await CheckInLog.create({
            eventId: event._id,
            registrationId: existing._id,
            checkpoint: normalizedCheckpoint,
            scannedBy: scannerId,
            result: "pending_payment",
        });
        throw new ApiError(409, "Payment for this ticket is still pending");
    }



    if (entitlement?.status === "used") {
        await CheckInLog.create({
            eventId: event._id,
            registrationId: existing._id,
            checkpoint: normalizedCheckpoint,
            scannedBy: scannerId,
            result: "already_used",
        });
        throw new ApiError(
            409,
            `Already checked in at ${entitlement.label || checkpointDef.label}`
        );
    }

    await CheckInLog.create({
        eventId : event._id,
        registrationId: existing._id,
        checkpoint : normalizedCheckpoint,
        scannedBy: scannerId,
        result : "try again"
    });
    throw new ApiError(409 , " please try again");
}

export const scanTicket = asyncHandler(async (req , res) => {
    const { qrToken , checkpoint } = req.body ?? {};
    const scannerId = req.user._id;
    const {eventId} = req.params;

    if (!isValidObjectId(eventId)) {
        throw new ApiError(400, "A valid eventId is required");
    }
    if (typeof qrToken !== "string" || !qrToken.trim()) {
        throw new ApiError(400, "A valid qrToken is required");
    }
    if (typeof checkpoint !== "string" || !checkpoint.trim()) {
        throw new ApiError(400, "A valid checkpoint key is required");
    }

    const normalizedToken = qrToken.trim();
    const normalizedCheckpoint = checkpoint.trim().toLowerCase();

    const event = await Event.findById(eventId);

    if(!event){
        throw new ApiError(404 , "Event not found");
    }

    if(!isAuthorizedScanner(event , scannerId)){
        throw new ApiError(403 , "you are not authorized to scan tickets");
    }

    if(event.status === "cancelled"){
        throw new ApiError(400 , "event is cancelled");
    }

    const checkpointDef = event.checkpoints.find(
        (cp) => cp.key === normalizedCheckpoint
    );
    if (!checkpointDef) {
        throw new ApiError(
        400,
        `Checkpoint "${normalizedCheckpoint}" does not exist on this event`
        );
    }

    const now = new Date();
    const updatedRegistration = await Registration.findOneAndUpdate({
        eventId : event._id,
        qrToken : normalizedToken,
        ticketStatus: "active",
        entitlements : {
            $elemMatch : { key: normalizedCheckpoint , status : "active" }
        }
    },
    {
        $set : {
            "entitlements.$.status": "used",
            "entitlements.$.scannedAt": now,
            "entitlements.$.scannedBy": scannerId,
        },
    },
    {new : true}
    ).populate("userId" , "name email");

    if(updatedRegistration){
        await CheckInLog.create({
            eventId : event._id,
            registrationId : updatedRegistration.id,
            checkpoint : normalizedCheckpoint,
            scannedBy: scannerId,
            result : "success"
        })
        return res.status(200)
        .json( new ApiResponse(
            200 , 
            {
                result : "success",
                registrationId: updatedRegistration._id,
                attendee: updatedRegistration.userId,
                customAnswers: updatedRegistration.customAnswers,
                checkpoint: {
                    key: checkpointDef.key,
                    label: checkpointDef.label,
                },
            },
            `checked in at ${checkpointDef.label}`
        ));
    }

    await handleFailedScan({
        event,
        checkpointDef,
        normalizedToken,
        normalizedCheckpoint,
        scannerId,
    });
})

export const getScannedBy = asyncHandler(async (req , res) => {
    const {checkpoint} = req.body ?? {};
    const { eventId , registrationId } = req.params;

    if(!isValidObjectId(eventId) || !isValidObjectId(registrationId)){
        throw new ApiError(400 , "Valid eventId and registrationId are reguired");
    }

    if (typeof checkpoint !== "string" || !checkpoint.trim()) {
        throw new ApiError(400, "A valid checkpoint key is required");
    }

    const normalizedCheckpoint = checkpoint.trim().toLowerCase();

    const event = await Event.findById(eventId).select("_id organizerId");
    if (!event) {
        throw new ApiError(404, "Event not found");
    }
    if (!isOrganizer(event, req.user._id)) {
        throw new ApiError(403, "Only the event organizer can view scan details");
    }

    const registration = await Registration.findOne({
        _id: registrationId,
        eventId: event._id,
    })
    .populate("entitlements.scannedBy", "name email");

    if(!registration){
        throw new ApiError(404 , "Registration not found");
    }

    const entitlement = registration.entitlements.find(
        (ent) => ent.key === normalizedCheckpoint
    );

    if(!entitlement){
        throw new ApiError(
            404,
            `checkpoint "${normalizedCheckpoint}" not found on this ticket`
        );
    }

    if (entitlement.status !== "used") {
        throw new ApiError(
        404,
        "This ticket has not been scanned at this checkpoint yet"
        );
    }

    return res.status(200).json(
        new ApiResponse(
        200,
        {
            checkpoint: entitlement.key,
            scannedBy: entitlement.scannedBy,
            scannedAt: entitlement.scannedAt,
        },
        "Scanner details fetched successfully"
        )
    );
})

