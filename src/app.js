import express from "express";
import cookieParser from "cookie-parser";
import authRouter from "./routes/auth.routes.js";
import eventRouter from "./routes/event.routes.js";
import registrationRouter from "./routes/registration.routes.js";
import { handleRazorpayWebhook } from "./controller/registration.controller.js";

const app = express();

app.post(
    "/api/v1/payments/webhook",
    express.raw({ type: "application/json" }),
    handleRazorpayWebhook
);
app.use(express.json());
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(cookieParser());

app.use("/api/v1/auth" , authRouter);
app.use("/api/v1/events", eventRouter);
app.use("/api/v1/registrations" , registrationRouter);

import checkinRouter from "./routes/checkin.routes.js";
app.use("/api/v1/checkins", checkinRouter);

export {app};