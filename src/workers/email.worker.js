import "dotenv/config";
import { Worker } from "bullmq";
import QRCode from "qrcode";
import { connection } from "../queues/email.queue.js";
import { sendEmail } from "../services/email.services.js";


const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const worker = new Worker(
  "emails",
  async (job) => {
    console.log("Processing email job...", job.id, job.name, job.data);

    const {
      to,
      attendeeName,
      eventTitle,
      venue,
      startAt,
      qrToken,
      registrationId,
    } = job.data;

    const qrBuffer = await QRCode.toBuffer(qrToken, {
      type: "png",
      width: 300,
      margin: 2,
      errorCorrectionLevel: "M",
    });

    const formattedDate = startAt
      ? new Date(startAt).toLocaleString("en-IN", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Kolkata",
        })
      : "TBA";

    const qrCid = "pass-qr@passmint.local";
    const subject = `Your Pass for ${eventTitle}`;

    const text = [
      `Hi ${attendeeName},`,
      `You're registered for ${eventTitle}.`,
      `Venue: ${venue || "TBA"}`,
      `Starts: ${formattedDate}`,
      `Registration ID: ${registrationId}`,
      `Open the HTML version of this email to view your QR pass (or check My Passes in the app).`,
    ].join("\n");

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 480px; line-height: 1.5;">
        <h2>You're registered for ${escapeHtml(eventTitle)}</h2>
        <p>Hi ${escapeHtml(attendeeName)},</p>
        <p>Show the QR code below at the event checkpoints:</p>
        <img src="cid:${qrCid}" alt="Event Pass QR Code" width="240" height="240" />
        <p><strong>Venue:</strong> ${escapeHtml(venue || "TBA")}</p>
        <p><strong>Starts:</strong> ${escapeHtml(formattedDate)}</p>
        <p style="font-size: 12px; color: #666;">Registration ID: ${escapeHtml(registrationId)}</p>
      </div>
    `;

    const attachments = [
      {
        filename: "pass-qr.png",
        content: qrBuffer,
        contentType: "image/png",
        cid: qrCid,
      },
    ];

    await sendEmail(to, subject, text, html, attachments);
    console.log("Email job completed!", job.id, job.name, to);
  },
  { connection }
);

worker.on("failed", (job, err) => {
  console.error("Email job failed!", job?.id, err.message);
});

export { worker };