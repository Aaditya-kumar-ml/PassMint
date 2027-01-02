import mongoose from "mongoose";

const checkInLogSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    registrationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Registration",
      default: null,
    },
    checkpoint: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    scannedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    result: {
      type: String,
      enum: ["success", "already_used", "invalid", "wrong_event", "cancelled" , "try again" , "pending_payment"],
      required: true,
    },
    scannedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: false }
);

checkInLogSchema.index({ eventId: 1, scannedAt: -1 });

export const CheckInLog = mongoose.model("CheckInLog", checkInLogSchema);
