import { Worker } from "bullmq";
import { Registration } from "../models/registration.models.js";
import { Event } from "../models/event.models.js";
import { Order } from "../models/order.models.js";
import { redisConnection } from "../config/redis.js"; // <-- match your email.worker.js import

export const holdExpiryWorker = new Worker(
    "hold-expiry",
    async (job) => {
        const { registrationId } = job.data;
        const now = new Date();

        const expiredReg = await Registration.findOneAndUpdate(
            {
                _id: registrationId,
                ticketStatus: "pending_payment",
                holdExpiresAt: { $lte: now },
            },
            {
                $set: {
                    ticketStatus: "expired",
                    holdExpiresAt: null,
                },
            },
            { returnDocument: "after" }
        );

        // User already paid, cancelled, or started a newer hold
        if (!expiredReg) return;

        await Event.findOneAndUpdate(
            { _id: expiredReg.eventId, registrationCount: { $gt: 0 } },
            { $inc: { registrationCount: -1 } }
        );

        await Order.updateMany(
            { registrationId: expiredReg._id, status: "created" },
            { $set: { status: "expired" } }
        );
    },
    {
        connection: redisConnection,
        concurrency: 5,
    }
);

holdExpiryWorker.on("failed", (job, err) => {
    console.error(`Hold expiry job ${job?.id} failed:`, err.message);
});
