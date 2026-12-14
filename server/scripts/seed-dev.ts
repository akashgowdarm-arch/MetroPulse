import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase, getDatabaseName } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { DriverProfileModel } from "../src/models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../src/models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../src/models/OperatorMembership.model.js";
import { UserModel } from "../src/models/User.model.js";
import { VehicleModel } from "../src/models/Vehicle.model.js";
import { hashPassword } from "../src/utils/crypto.js";

/**
 * Repeatable, non-destructive development seed script for metropulse_dev ONLY.
 * Explicitly refuses production execution or non-dev database names.
 */
async function seedDevDatabase(): Promise<void> {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run development seed script in production mode.");
  }

  const seedPassword = process.env.DEV_SEED_PASSWORD;
  if (!seedPassword || seedPassword.length < 10) {
    throw new Error(
      "DEV_SEED_PASSWORD (>= 10 chars) must be provided via local environment variable."
    );
  }

  const connected = await connectDatabase();
  if (!connected) {
    throw new Error("Unable to connect to MongoDB for development seeding.");
  }

  const dbName = getDatabaseName();
  if (dbName !== "metropulse_dev") {
    await disconnectDatabase();
    throw new Error(
      `Refusing to seed database '${dbName}'. Only 'metropulse_dev' is permitted.`
    );
  }

  try {
    await seedFictionalUsers(seedPassword);
    console.log("Successfully seeded fictional development accounts into metropulse_dev.");
  } finally {
    await disconnectDatabase();
  }
}

export async function seedFictionalUsers(seedPassword:string) {
  const db = getDatabaseName();
  if (env.NODE_ENV === "production" || (db !== "metropulse_dev" &&
      !(env.NODE_ENV==="test" && /^metropulse_test_[a-f0-9]{32}$/.test(db) && mongoose.connection.host==="127.0.0.1"))) {
    throw new Error("Unsupported seed destination");
  }
    const passwordHash = await hashPassword(seedPassword);

    const ensureUser = async (spec: {
      email: string;
      fullName: string;
      role: "passenger" | "driver" | "operator" | "admin";
      status: "active" | "suspended";
      preferredLanguage?: "en" | "kn";
    }) => {
      const existing = await UserModel.findOne({ email: spec.email });
      if (existing) return existing;
      return UserModel.create({
        fullName: spec.fullName,
        email: spec.email,
        passwordHash,
        role: spec.role,
        status: spec.status,
        emailVerified: false,
        preferredLanguage: spec.preferredLanguage ?? "en",
      });
    };

    await ensureUser({
      email: "dev.passenger@metropulse.local",
      fullName: "Dev Commuter (Fictional)",
      role: "passenger",
      status: "active",
    });

    const pendingDriverUser = await ensureUser({
      email: "dev.driver.pending@metropulse.local",
      fullName: "Dev Pending Auto Driver (Fictional)",
      role: "driver",
      status: "active",
      preferredLanguage: "kn",
    });
    if (!(await DriverProfileModel.findOne({ userId: pendingDriverUser._id }))) {
      await DriverProfileModel.create({
        userId: pendingDriverUser._id,
        driverCategory: "auto_rickshaw",
        verificationStatus: "pending",
        preferredStations: ["Indiranagar", "Baiyappanahalli"],
      });
    }

    const approvedDriverUser = await ensureUser({
      email: "dev.driver.approved@metropulse.local",
      fullName: "Dev Approved Auto Driver (Fictional)",
      role: "driver",
      status: "active",
    });
    let approvedDriver = await DriverProfileModel.findOne({
      userId: approvedDriverUser._id,
    });
    if (!approvedDriver) {
      approvedDriver = await DriverProfileModel.create({
        userId: approvedDriverUser._id,
        driverCategory: "auto_rickshaw",
        verificationStatus: "approved",
        preferredStations: ["Krishnarajapura (KR Puram)", "Hoodi"],
      });
    }
    if (!(await VehicleModel.findOne({ registrationNumber: "KA03DEV0001" }))) {
      const vehicle = await VehicleModel.create({
        ownerUserId: approvedDriverUser._id,
        assignedDriverId: approvedDriver._id,
        vehicleCategory: "auto_rickshaw",
        registrationNumber: "KA03DEV0001",
        manufacturer: "Bajaj",
        modelName: "RE Compact",
        seatingCapacity: 3,
        verificationStatus: "approved",
        operationalStatus: "active",
      });
      approvedDriver.activeVehicleId = vehicle._id as mongoose.Types.ObjectId;
      await approvedDriver.save();
    }

    const pendingOpUser = await ensureUser({
      email: "dev.operator.pending@metropulse.local",
      fullName: "Dev Pending Shuttle Operator (Fictional)",
      role: "operator",
      status: "active",
    });
    if (!(await MobilityOperatorModel.findOne({ ownerUserId: pendingOpUser._id }))) {
      const op = await MobilityOperatorModel.create({
        organizationCode: "dev-pending-shuttle",
        organizationName: "Dev Pending Corridor Shuttles (Fictional)",
        ownerUserId: pendingOpUser._id,
        operatorCategory: "shuttle_fleet",
        contactEmail: pendingOpUser.email,
        verificationStatus: "pending",
        operationalStatus: "inactive",
      });
      await OperatorMembershipModel.create({
        operatorId: op._id,
        userId: pendingOpUser._id,
        membershipRole: "owner",
        status: "active",
        acceptedAtUtc: new Date(),
        permissions: ["manage_members", "manage_fleet"],
      });
    }

    const approvedOpUser = await ensureUser({
      email: "dev.operator.approved@metropulse.local",
      fullName: "Dev Approved Shuttle Operator (Fictional)",
      role: "operator",
      status: "active",
    });
    if (!(await MobilityOperatorModel.findOne({ ownerUserId: approvedOpUser._id }))) {
      const op = await MobilityOperatorModel.create({
        organizationCode: "dev-whitefield-shuttle",
        organizationName: "Dev Whitefield Feeder Collective (Fictional)",
        ownerUserId: approvedOpUser._id,
        operatorCategory: "shuttle_fleet",
        contactEmail: approvedOpUser.email,
        verificationStatus: "approved",
        operationalStatus: "active",
      });
      await OperatorMembershipModel.create({
        operatorId: op._id,
        userId: approvedOpUser._id,
        membershipRole: "owner",
        status: "active",
        acceptedAtUtc: new Date(),
        permissions: ["manage_members", "manage_fleet", "submit_verification"],
      });
    }

    await ensureUser({
      email: "dev.admin@metropulse.local",
      fullName: "Dev Platform Admin (Fictional)",
      role: "admin",
      status: "active",
    });

    await ensureUser({
      email: "dev.suspended@metropulse.local",
      fullName: "Dev Suspended Account (Fictional)",
      role: "passenger",
      status: "suspended",
    });

}
if (process.argv[1]?.endsWith("seed-dev.ts")) void seedDevDatabase().catch((err) => {
  console.error("Dev seeding failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
