import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { AuditLogModel } from "../src/models/AuditLog.model.js";
import { UserModel } from "../src/models/User.model.js";
import { hashPassword } from "../src/utils/crypto.js";

/**
 * Controlled administrator bootstrap script.
 * Requires explicit environment credentials and refuses weak or predictable passwords.
 */
async function bootstrapAdmin(): Promise<void> {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "MetroPulse Platform Admin";
  const bootstrapToken = process.env.BOOTSTRAP_TOKEN_INPUT;

  if (!email || !password) {
    throw new Error(
      "BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be provided via environment variables."
    );
  }

  if (password.length < 12) {
    throw new Error("Admin bootstrap password must be at least 12 characters.");
  }

  if (env.NODE_ENV === "production") {
    if (!env.ADMIN_BOOTSTRAP_TOKEN || bootstrapToken !== env.ADMIN_BOOTSTRAP_TOKEN) {
      throw new Error(
        "Valid ADMIN_BOOTSTRAP_TOKEN authorization is required in production."
      );
    }
  }

  const connected = await connectDatabase();
  if (!connected) {
    throw new Error("Could not connect to MongoDB for admin bootstrap.");
  }

  try {
    const existing = await UserModel.findOne({ email });
    const passwordHash = await hashPassword(password);

    if (existing) {
      existing.role = "admin";
      existing.status = "active";
      existing.passwordHash = passwordHash;
      existing.tokenVersion += 1;
      await existing.save();

      await AuditLogModel.create({
        actorUserId: existing._id,
        actorRole: "system_bootstrap",
        actionType: "ADMIN_ACCOUNT_BOOTSTRAPPED_UPDATE",
        targetResource: "Users",
        targetId: String(existing._id),
        safeMetadata: { email },
        correlationId: "cli-bootstrap",
        result: "success",
      });
      console.log(`Updated existing admin account: ${email}`);
    } else {
      const admin = await UserModel.create({
        fullName,
        email,
        passwordHash,
        role: "admin",
        status: "active",
        emailVerified: true,
        preferredLanguage: "en",
        tokenVersion: 0,
      });

      await AuditLogModel.create({
        actorUserId: admin._id,
        actorRole: "system_bootstrap",
        actionType: "ADMIN_ACCOUNT_BOOTSTRAPPED",
        targetResource: "Users",
        targetId: String(admin._id),
        safeMetadata: { email },
        correlationId: "cli-bootstrap",
        result: "success",
      });
      console.log(`Created controlled admin account: ${email}`);
    }
  } finally {
    await disconnectDatabase();
  }
}

void bootstrapAdmin().catch((err) => {
  console.error("Admin bootstrap failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
