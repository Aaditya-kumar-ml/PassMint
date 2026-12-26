import mongoose from "mongoose";

const checkpointSchema = new mongoose.Schema(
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
  },
  { _id: false }
);


const customFieldSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["text", "number", "email", "select"],
      default: "text",
    },
    required: {
      type: Boolean,
      default: false,
    },
    options: {
      type: [String], // used only when type is "select"
      default: [],
    },
  },
  { _id: false }
);


const eventSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        trim: true
    },
    slug: {
        type: String,
        required : true,
        unique: true,
        lowercase : true,
        trim: true
    },
    description: {
        type: String,
        required: true,
        trim: true
    },
    venue: {
        type: String,
        required: true,
        trim : true
    },
    category: {
        type: String,
        trim : true,
        lowercase: true,
        default: "other"
    },
    startAt: {
        type: Date,
        required: true
    },
    endAt: {
        type: Date,
        required: true
    },
    registrationDeadline: {
        type: Date,
        required: true
    },
    capacity: {
        type: Number,
        default: null,
        min : 1
    },
    fee: {
        type: Number,
        default : 0,
        min : 0
    },
    registrationCount: {
        type: Number,
        default: 0,
        min: 0,
    },
    organizerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    scanners: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    visibility: {
      type: String,
      enum: ["public", "unlisted"],
      default: "public",
    },
    status: {
      type: String,
      enum: ["draft", "published", "cancelled"],
      default: "published",
    },
    checkpoints: {
      type: [checkpointSchema],
      default: () => [{ key: "entry", label: "Main Entry" }],
    },
    customFields: {
      type: [customFieldSchema],
      default: [],
    },
} , { timestamps : true });


eventSchema.index({ visibility: 1, status: 1, startAt: 1 });

export const Event = mongoose.model("Event", eventSchema);