import mongoose from "mongoose";

const entitlementSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["active", "used"],
      default: "active",
    },
    scannedAt: {
      type: Date,
      default: null,
    },
    scannedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { _id: false }
);

const registrationSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    customAnswers: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    qrToken: {
      type: String,
      required: true,
      unique: true,
    },
    ticketStatus: {
      type: String,
      enum: ["active", "cancelled" , "pending_payment"],
      default: "active",
    },
    paymentStatus: {
      type: String,
      enum: ["not_required", "pending", "paid", "failed"],
      default: "not_required",
    },
    entitlements: {
      type: [entitlementSchema],
      default: [],
    },
  },
  { timestamps: true }
);

registrationSchema.index({ eventId: 1, userId: 1 }, { unique: true });

export const Registration = mongoose.model("Registration", registrationSchema);
