import crypto from "crypto";
import mongoose from "mongoose";
import { Event } from "../models/event.models.js";
import { Registration } from "../models/registration.models.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { emailQueue } from "../queues/email.queue.js";
import razorpay from "../services/razorpay.js";
import { Order } from "../models/order.models.js";
import { User } from "../models/user.models.js";



const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

import { enqueueHoldExpiry } from "../queues/holdExpiry.queue.js";
const HOLD_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const enqueuePassEmail = async ({ registration, event, user }) => {
    try {
        await emailQueue.add(
            "send-pass-email",
            {
                registrationId: registration._id.toString(),
                to: user.email,
                attendeeName: user.name,
                eventTitle: event.title,
                venue: event.venue,
                startAt: event.startAt,
                qrToken: registration.qrToken,
            },
            {
                jobId: `pass-email-${registration._id.toString()}`,
                attempts: 3,
                backoff: { type: "exponential", delay: 3000 },
                removeOnComplete: 1000,
                removeOnFail: 5000,
            }
        );
    } catch (err) {
        console.error("Failed to enqueue pass email:", err.message);
    }
};

const createRazorpayOrder = async ({ registration, event, userId, amountInPaise }) => {
    const receipt = `pm_${registration._id.toString().slice(-12)}_${Date.now().toString(36)}`;

    const rzpOrder = await razorpay.orders.create({
        amount: amountInPaise,
        currency: "INR",
        receipt,
        notes: {
            eventId: event._id.toString(),
            registrationId: registration._id.toString(),
            userId: userId.toString(),
        },
    });

    const order = await Order.create({
        registrationId: registration._id,
        eventId: event._id,
        userId,
        razorpayOrderId: rzpOrder.id,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency,
        receipt,
        status: "created",
    });

    return order;
};


const validateCustomAnswers = (customFields = [] , rawAnswers = {}) => {
    if(rawAnswers === null || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)){
        throw new ApiError(400 , "custom answers must be an object");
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
            cleanedAnswers[field.key] = email;
        }
        else if(field.type === "select"){
            const selected = String(rawVal).trim();
            if(!field.options.includes(selected)){
                throw new ApiError(400 , `${field.label} must be one of the options provided`); 
            };

            cleanedAnswers[field.key] = selected;
        }
        else{
            cleanedAnswers[field.key] = String(rawVal).trim();
        }
    }

    return cleanedAnswers;
}

// @route   POST /api/v1/events/:eventId/register
// @access  Private
const registerForEvent = asyncHandler(async (req, res) => {
    const { eventId } = req.params;
    const { customAnswers = {} } = req.body ?? {};

    if (!mongoose.Types.ObjectId.isValid(eventId)) {
        throw new ApiError(400, "Invalid event Id");
    }

    const event = await Event.findById(eventId);
    if (!event) {
        throw new ApiError(404, "Event not found");
    }

    if (event.status !== "published") {
        throw new ApiError(400, "Event is not opened for registration");
    }

    const now = new Date();
    if (now > event.registrationDeadline) {
        throw new ApiError(400, "Registration deadline has passed");
    }

    const amountInPaise = Math.round((event.fee || 0) * 100);
    if (amountInPaise > 0 && amountInPaise < 100) {
        throw new ApiError(400, "Event fee must be at least ₹1 for online payment");
    }

    const cleanedAnswers = validateCustomAnswers(event.customFields, customAnswers);

    const existingRegistration = await Registration.findOne({
        eventId,
        userId: req.user._id,
    });

    if (existingRegistration) {
        if (existingRegistration.ticketStatus === "active") {
            throw new ApiError(409, "You are already registered for this event");
        }

        if (existingRegistration.ticketStatus === "cancelled") {
            throw new ApiError(409, "Your registration for this event was cancelled");
        }

        const isHoldStillValid =
            existingRegistration.ticketStatus === "pending_payment" &&
            existingRegistration.holdExpiresAt &&
            existingRegistration.holdExpiresAt > now;

        // CASE A: Hold is still active -> reuse it and its open order
        if (isHoldStillValid) {
            existingRegistration.customAnswers = cleanedAnswers;
            if (existingRegistration.paymentStatus === "failed") {
                existingRegistration.paymentStatus = "pending";
            }
            await existingRegistration.save();

            let order = await Order.findOne({
                registrationId: existingRegistration._id,
                status: "created",
                amount: amountInPaise,
            }).sort({ createdAt: -1 });

            if (!order) {
                order = await createRazorpayOrder({
                    registration: existingRegistration,
                    event,
                    userId: req.user._id,
                    amountInPaise,
                });
            }

            return res.status(200).json(
                new ApiResponse(
                    200,
                    {
                        requiresPayment: true,
                        registrationId: existingRegistration._id,
                        key: process.env.RAZORPAY_KEY_ID,
                        orderId: order.razorpayOrderId,
                        amount: order.amount,
                        currency: order.currency,
                        eventTitle: event.title,
                        holdExpiresAt: existingRegistration.holdExpiresAt,
                    },
                    "Payment order ready"
                )
            );
        }

        // CASE B: Hold expired -> atomically re-reserve a seat and start a new 15-min hold
        const reReservedEvent = await Event.findOneAndUpdate(
            {
                _id: eventId,
                status: "published",
                registrationDeadline: { $gte: now },
                $or: [
                    { capacity: null },
                    { $expr: { $lt: ["$registrationCount", "$capacity"] } },
                ],
            },
            { $inc: { registrationCount: 1 } },
            { returnDocument: "after" }
        );

        if (!reReservedEvent) {
            throw new ApiError(409, "Event is either full or registration is closed");
        }

        const newHoldExpiry = new Date(Date.now() + HOLD_DURATION_MS);

        existingRegistration.customAnswers = cleanedAnswers;
        existingRegistration.ticketStatus = "pending_payment";
        existingRegistration.paymentStatus = "pending";
        existingRegistration.holdExpiresAt = newHoldExpiry;
        await existingRegistration.save();

        await Order.updateMany(
            { registrationId: existingRegistration._id, status: "created" },
            { $set: { status: "expired" } }
        );

        const order = await createRazorpayOrder({
            registration: existingRegistration,
            event: reReservedEvent,
            userId: req.user._id,
            amountInPaise: Math.round((reReservedEvent.fee || 0) * 100),
        });

        await enqueueHoldExpiry({
            registrationId: existingRegistration._id,
            holdExpiresAt: newHoldExpiry,
            delayMs: HOLD_DURATION_MS,
        });

        return res.status(200).json(
            new ApiResponse(
                200,
                {
                    requiresPayment: true,
                    registrationId: existingRegistration._id,
                    key: process.env.RAZORPAY_KEY_ID,
                    orderId: order.razorpayOrderId,
                    amount: order.amount,
                    currency: order.currency,
                    eventTitle: reReservedEvent.title,
                    holdExpiresAt: newHoldExpiry,
                },
                "New 15-minute hold created"
            )
        );
    }

    // Brand new registration: atomically reserve a seat
    const reservedEvent = await Event.findOneAndUpdate(
        {
            _id: eventId,
            status: "published",
            registrationDeadline: { $gte: now },
            $or: [
                { capacity: null },
                { $expr: { $lt: ["$registrationCount", "$capacity"] } },
            ],
        },
        { $inc: { registrationCount: 1 } },
        { returnDocument: "after" }
    );

    if (!reservedEvent) {
        throw new ApiError(409, "Event is either full or registration is closed");
    }

    const reservedAmountInPaise = Math.round((reservedEvent.fee || 0) * 100);
    const isPaid = reservedAmountInPaise > 0;
    const holdExpiresAt = isPaid ? new Date(Date.now() + HOLD_DURATION_MS) : null;
    const qrToken = crypto.randomBytes(32).toString("hex");
    const entitlements = (reservedEvent.checkpoints || []).map((obj) => ({
        key: obj.key,
        label: obj.label,
        status: "active",
        scannedAt: null,
        scannedBy: null,
    }));

    let registration;
    try {
        registration = await Registration.create({
            eventId,
            userId: req.user._id,
            customAnswers: cleanedAnswers,
            qrToken,
            ticketStatus: isPaid ? "pending_payment" : "active",
            paymentStatus: isPaid ? "pending" : "not_required",
            holdExpiresAt,
            entitlements,
        });
    } catch (error) {
        await Event.findByIdAndUpdate(eventId, { $inc: { registrationCount: -1 } });

        if (error?.code === 11000) {
            throw new ApiError(409, "You are already registered for this event");
        }
        throw error;
    }

    if (!isPaid) {
        await enqueuePassEmail({
            registration,
            event: reservedEvent,
            user: req.user,
        });

        return res.status(201).json(
            new ApiResponse(
                201,
                {
                    requiresPayment: false,
                    registrationId: registration._id,
                    ticketStatus: registration.ticketStatus,
                    paymentStatus: registration.paymentStatus,
                },
                "Registered for event successfully"
            )
        );
    }

    let order;
    try {
        order = await createRazorpayOrder({
            registration,
            event: reservedEvent,
            userId: req.user._id,
            amountInPaise: reservedAmountInPaise,
        });
    } catch (err) {
        await Registration.findByIdAndDelete(registration._id);
        await Event.findByIdAndUpdate(eventId, { $inc: { registrationCount: -1 } });
        throw err;
    }

    await enqueueHoldExpiry({
        registrationId: registration._id,
        holdExpiresAt,
        delayMs: HOLD_DURATION_MS,
    });

    return res.status(201).json(
        new ApiResponse(
            201,
            {
                requiresPayment: true,
                registrationId: registration._id,
                key: process.env.RAZORPAY_KEY_ID,
                orderId: order.razorpayOrderId,
                amount: order.amount,
                currency: order.currency,
                eventTitle: reservedEvent.title,
                holdExpiresAt,
            },
            "Payment order created successfully"
        )
    );
});



// @route   POST /api/v1/registrations/verify-payment
// @access  Private
const verifyPayment = asyncHandler(async (req, res) => {
    const {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
    } = req.body ?? {};

    if (
        typeof razorpay_order_id !== "string" || !razorpay_order_id.trim() ||
        typeof razorpay_payment_id !== "string" || !razorpay_payment_id.trim() ||
        typeof razorpay_signature !== "string" || !razorpay_signature.trim()
    ) {
        throw new ApiError(400, "Missing payment verification details");
    }

    const orderId = razorpay_order_id.trim();
    const paymentId = razorpay_payment_id.trim();
    const signature = razorpay_signature.trim();

    // 1. Look up the Order in YOUR database and confirm ownership
    const order = await Order.findOne({ razorpayOrderId: orderId });
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    if (order.userId.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You are not authorized to verify this order");
    }

    // 2. Verify HMAC-SHA256 signature using the orderId from YOUR database
    const expectedSignature = crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(`${order.razorpayOrderId}|${paymentId}`)
        .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const receivedBuf = Buffer.from(signature, "utf8");

    const isValid =
        expectedBuf.length === receivedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, receivedBuf);

    if (!isValid) {
        throw new ApiError(400, "Invalid payment signature");
    }

    // 3. Atomically mark this Order attempt as paid
    const updatedOrder = await Order.findOneAndUpdate(
        { _id: order._id, status: { $ne: "paid" } },
        {
            $set: {
                status: "paid",
                razorpayPaymentId: paymentId,
                razorpaySignature: signature,
                paidAt: new Date(),
            },
        },
        { returnDocument: "after" }
    );

    // 4. Atomically activate the Registration only if it is still pending_payment
    const activatedRegistration = await Registration.findOneAndUpdate(
        {
            _id: order.registrationId,
            ticketStatus: "pending_payment",
        },
        {
            $set: {
                ticketStatus: "active",
                paymentStatus: "paid",
            },
        },
        { returnDocument: "after" }
    );

    if (!activatedRegistration) {
        const existingRegistration = await Registration.findById(order.registrationId);
        if (!existingRegistration) {
            throw new ApiError(404, "Registration not found");
        }

        if (existingRegistration.ticketStatus === "cancelled") {
            throw new ApiError(
                409,
                "Registration was cancelled. Please contact support for a refund."
            );
        }

        if (existingRegistration.ticketStatus === "expired") {
            throw new ApiError(
                409,
                "Your 15-minute hold expired before payment completed. Please contact support for a refund."
            );
        }


        // If updatedOrder is non-null here, a DIFFERENT Order already activated this ticket
        if (updatedOrder) {
            console.warn(
                `Duplicate paid order ${order.razorpayOrderId} for registration ${existingRegistration._id}`
            );
        }

        return res.status(200).json(
            new ApiResponse(
                200,
                {
                    registrationId: existingRegistration._id,
                    ticketStatus: existingRegistration.ticketStatus,
                    paymentStatus: existingRegistration.paymentStatus,
                    orderId: order.razorpayOrderId,
                    paymentId: updatedOrder ? paymentId : order.razorpayPaymentId,
                    alreadyVerified: true,
                },
                "Payment already verified"
            )
        );
    }

    // 5. Ticket is now active — enqueue the QR pass email (deduplicated by BullMQ jobId)
    const event = await Event.findById(activatedRegistration.eventId);
    if (event) {
        await enqueuePassEmail({
            registration: activatedRegistration,
            event,
            user: req.user,
        });
    }
    
    return res.status(200).json(
        new ApiResponse(
            200,
            {
                registrationId: activatedRegistration._id,
                ticketStatus: activatedRegistration.ticketStatus,
                paymentStatus: activatedRegistration.paymentStatus,
                orderId: order.razorpayOrderId,
                paymentId,
            },
            "Payment verified successfully"
        )
    );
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

// @route   POST /api/v1/payments/webhook
// @access  Public (verified via x-razorpay-signature header)
const handleRazorpayWebhook = async (req, res) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
        console.error("RAZORPAY_WEBHOOK_SECRET is not set");
        return res.status(500).send("Webhook not configured");
    }

    const signature = req.headers["x-razorpay-signature"];
    if (typeof signature !== "string" || !Buffer.isBuffer(req.body)) {
        return res.status(400).send("Invalid webhook request");
    }

    // 1. Verify signature against the RAW bytes using Node's built-in crypto
    // (same pattern as verifyPayment, but using RAZORPAY_WEBHOOK_SECRET)
    const expectedSignature = crypto
        .createHmac("sha256", webhookSecret)
        .update(req.body)
        .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const receivedBuf = Buffer.from(signature, "utf8");

    const isValid =
        expectedBuf.length === receivedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, receivedBuf);

    if (!isValid) {
        return res.status(400).send("Invalid webhook signature");
    }

    // 2. Signature passed — now it's safe to parse the JSON body
    let webhookEvent;
    try {
        webhookEvent = JSON.parse(req.body.toString("utf8"));
    } catch {
        return res.status(400).send("Invalid JSON payload");
    }

    const payment = webhookEvent?.payload?.payment?.entity;
    if (!payment?.order_id) {
        return res.status(200).send("ok");
    }

    try {
        if (webhookEvent.event === "payment.captured") {
            const order = await Order.findOne({ razorpayOrderId: payment.order_id });
            if (!order) {
                console.warn(`Webhook: Order not found for ${payment.order_id}`);
                return res.status(200).send("ok");
            }

            if (payment.amount && payment.amount !== order.amount) {
                console.error(
                    `Webhook amount mismatch for ${order.razorpayOrderId}: expected ${order.amount}, got ${payment.amount}`
                );
                return res.status(200).send("ok");
            }

            // Atomically mark this Order as paid (if not already marked by /verify-payment)
            const updatedOrder = await Order.findOneAndUpdate(
                { _id: order._id, status: { $ne: "paid" } },
                {
                    $set: {
                        status: "paid",
                        razorpayPaymentId: payment.id || null,
                        paidAt: new Date(),
                    },
                },
                { returnDocument: "after" }
            );

            // Atomically activate the Registration only if it is still pending_payment
            const activatedRegistration = await Registration.findOneAndUpdate(
                { _id: order.registrationId, ticketStatus: "pending_payment" },
                {
                    $set: {
                        ticketStatus: "active",
                        paymentStatus: "paid",
                    },
                },
                { returnDocument: "after" }
            );

            if (activatedRegistration) {
                const [eventDoc, userDoc] = await Promise.all([
                    Event.findById(activatedRegistration.eventId),
                    User.findById(activatedRegistration.userId).select("name email"),
                ]);

                if (eventDoc && userDoc) {
                    await enqueuePassEmail({
                        registration: activatedRegistration,
                        event: eventDoc,
                        user: userDoc,
                    });
                }
            } else {
                const existingReg = await Registration.findById(order.registrationId);
                if (existingReg?.ticketStatus === "cancelled") {
                    console.warn(
                        `Webhook: payment captured for cancelled registration ${existingReg._id}, order ${order.razorpayOrderId}`
                    );
                } else if (updatedOrder && existingReg?.ticketStatus === "active") {
                    console.warn(
                        `Webhook: duplicate paid order ${order.razorpayOrderId} for registration ${existingReg._id}`
                    );
                }
            }
        } else if (webhookEvent.event === "payment.failed") {
            // Only mark a "created" order as failed — never downgrade a "paid" order
            const failedOrder = await Order.findOneAndUpdate(
                { razorpayOrderId: payment.order_id, status: "created" },
                {
                    $set: {
                        status: "failed",
                        razorpayPaymentId: payment.id || null,
                    },
                },
                { returnDocument: "after" }
            );

            if (failedOrder) {
                // Only flag the Registration as failed if no other attempt is open or paid
                const hasOtherAttempt = await Order.exists({
                    registrationId: failedOrder.registrationId,
                    status: { $in: ["created", "paid"] },
                });

                if (!hasOtherAttempt) {
                    await Registration.findOneAndUpdate(
                        { _id: failedOrder.registrationId, ticketStatus: "pending_payment" },
                        { $set: { paymentStatus: "failed" } }
                    );
                }
            }
        }

        return res.status(200).send("ok");
    } catch (err) {
        console.error("Webhook processing error:", err);
        return res.status(500).send("Webhook handler failed");
    }
};


export { registerForEvent, getMyPasses , verifyPayment , handleRazorpayWebhook};