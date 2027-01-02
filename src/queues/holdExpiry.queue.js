import { Queue } from "bullmq";
import { connection } from "./email.queue.js";

export const hodlExpiryQueue = new Queue(
    "hold-expiry",
    {connection}
);

export const enqueueHoldExpiry = async ({ registrationId, holdExpiresAt, delayMs }) => {
    const id = registrationId.toString();
    const expiryTs = new Date(holdExpiresAt).getTime();

    await holdExpiryQueue.add(
        "expire-hold",
        { registrationId: id },
        {
            // Including expiryTs ensures a reclaimed hold gets a brand-new job
            jobId: `expire-hold-${id}-${expiryTs}`,
            delay: delayMs,
            attempts: 3,
            backoff: { type: "exponential", delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
        }
    );
};