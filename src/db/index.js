import dns from "node:dns";
import mongoose from "mongoose";
import { DB_NAME } from "../constants.js";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

async function connectDB(){
    try {
        await mongoose.connect(`${process.env.MONGODB_URI}/${DB_NAME}`);
        console.log(`DB is connected successfully`);
    } catch (error) {
        console.log("ERROR" , error);
        process.exit(1);
    }
}

export {connectDB};