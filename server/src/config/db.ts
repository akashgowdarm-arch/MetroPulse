import mongoose from "mongoose";
import { env, validateSafeMongoUri } from "./env.js";
import { logger } from "./logger.js";

export type DbConnectionState = "connected" | "disconnected" | "connecting";

export function getDatabaseState(): DbConnectionState {
  switch (mongoose.connection.readyState) {
    case 1:
      return "connected";
    case 2:
      return "connecting";
    default:
      return "disconnected";
  }
}

export function getDatabaseName(): string {
  return mongoose.connection.name || "metropulse_dev";
}

export async function connectDatabase(uri: string = env.MONGODB_URI): Promise<boolean> {
  if (!uri) {
    logger.warn("MONGODB_URI is not configured; running without database connection.");
    return false;
  }

  try {
    validateSafeMongoUri(uri, env.NODE_ENV);
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
    });
    logger.info({ dbName: getDatabaseName() }, "Connected to MongoDB");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown MongoDB error";
    logger.error({ err: message }, "Failed to connect to MongoDB");
    return false;
  }
}

export async function pingDatabase(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }
  try {
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info("Disconnected from MongoDB");
  }
}
