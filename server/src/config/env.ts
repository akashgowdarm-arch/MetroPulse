import crypto from "node:crypto";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const ephemeralAccessSecret = crypto.randomBytes(32).toString("hex");
const ephemeralRefreshSecret = crypto.randomBytes(32).toString("hex");
const ephemeralStorageSecret = crypto.randomBytes(32).toString("hex");
const ephemeralSafetyShareSecret = crypto.randomBytes(32).toString("hex");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  FIREBASE_PROJECT_ID: z.string().trim().optional(),
  MONGODB_URI: z.string().trim().optional().default(""),
  JWT_ACCESS_SECRET: z.string().optional().default(""),
  JWT_REFRESH_SECRET: z.string().optional().default(""),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  JWT_ISSUER: z.string().default("metropulse-api"),
  JWT_AUDIENCE: z.string().default("metropulse-clients"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  CLIENT_URL: z.string().url().default("http://localhost:5173"),
  ML_SERVICE_URL: z.string().url().default("http://localhost:8000"),
  ML_SERVICE_AUTH_TOKEN: z.string().optional().default(""),
  ML_ALLOWED_DATA_MODE: z.enum(["simulation", "real"]).default("simulation"),
  FORECAST_CACHE_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  FORECAST_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(3500),
  DEMO_MODE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  METRO_DATA_MODE: z
    .enum(["live", "scheduled", "historical", "simulation"])
    .default("simulation"),
  EMAIL_PROVIDER: z.enum(["disabled", "smtp"]).default("disabled"),
  SUPABASE_URL: z.string().optional().default(""),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(""),
  SUPABASE_STORAGE_BUCKET: z.string().default("metropulse-private-docs"),
  STORAGE_SIGNING_SECRET: z.string().optional().default(""),
  ADMIN_BOOTSTRAP_TOKEN: z.string().optional().default(""),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(25),
  API_RATE_LIMIT_MAX: z.coerce.number().int().min(10).default(120),
  POSITIONING_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  POSITIONING_HEARTBEAT_TTL_SECONDS: z.coerce.number().int().min(30).max(600).default(90),
  POSITIONING_LOCATION_TTL_SECONDS: z.coerce.number().int().min(30).max(600).default(120),
  POSITIONING_RECOMMENDATION_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  POSITIONING_COMMITMENT_TTL_SECONDS: z.coerce.number().int().min(120).max(1800).default(900),
  POSITIONING_COOLDOWN_SECONDS: z.coerce.number().int().min(60).max(1800).default(480),
  POSITIONING_MAX_DEADHEAD_METERS: z.coerce.number().int().min(500).max(15000).default(4500),
  POOLING_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  POOLING_INTENT_TTL_SECONDS: z.coerce.number().int().min(300).max(7200).default(1800),
  POOLING_PROPOSAL_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  POOLING_MAX_GROUP_SIZE: z.coerce.number().int().min(2).max(4).default(3),
  POOLING_MAX_CANDIDATE_EVALS: z.coerce.number().int().min(3).max(30).default(12),
  ROUTING_PROVIDER_MODE: z.enum(["synthetic_corridor", "disabled"]).default("synthetic_corridor"),
  RIDES_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RIDE_REQUEST_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  RIDE_OFFER_TTL_SECONDS: z.coerce.number().int().min(15).max(300).default(45),
  RIDE_PICKUP_CODE_TTL_SECONDS: z.coerce.number().int().min(120).max(3600).default(900),
  RIDE_MAX_PICKUP_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  RIDE_CHAT_GRACE_SECONDS: z.coerce.number().int().min(60).max(7200).default(1800),
  RIDE_PICKUP_HMAC_SECRET: z.string().optional().default(""),
  COMMUTES_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  COMMUTE_HORIZON_DAYS: z.coerce.number().int().min(7).max(30).default(14),
  COMMUTE_TEMPLATE_MAX_DAYS: z.coerce.number().int().min(7).max(180).default(90),
  COMMUTE_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(300).default(45),
  COMMUTE_MATCHING_LEAD_MINUTES: z.coerce.number().int().min(15).max(180).default(45),
  COMMUTE_DISPATCH_LEAD_MINUTES: z.coerce.number().int().min(5).max(90).default(20),
  COMMUTE_WORKER_BATCH_SIZE: z.coerce.number().int().min(5).max(100).default(25),
  COMMUTE_WORKER_LEASE_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  DISRUPTIONS_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  DISRUPTIONS_AUTH_FEED_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  DISRUPTIONS_AUTH_FEED_URL: z.string().trim().optional().default(""),
  DISRUPTIONS_FEED_ALLOWED_HOSTS: z
    .string()
    .trim()
    .default("english.bmrc.co.in,api.iudx.org.in"),
  DISRUPTIONS_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
  DISRUPTIONS_RECONCILE_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(600).default(30),
  DISRUPTIONS_FEED_TIMEOUT_MS: z.coerce.number().int().min(500).max(10000).default(3000),
  DISRUPTIONS_MAX_RESPONSE_BYTES: z.coerce.number().int().min(4096).max(524288).default(131072),
  DISRUPTIONS_WORKER_BATCH_SIZE: z.coerce.number().int().min(5).max(100).default(50),
  DISRUPTIONS_WORKER_LEASE_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  ANALYTICS_ALLOW_REAL_OPERATIONAL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ANALYTICS_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(900).default(120),
  ANALYTICS_WORKER_BATCH_SIZE: z.coerce.number().int().min(5).max(100).default(25),
  ANALYTICS_WORKER_LEASE_SECONDS: z.coerce.number().int().min(30).max(600).default(180),
  ANALYTICS_MAX_QUERY_DAYS: z.coerce.number().int().min(7).max(90).default(90),
  ANALYTICS_K_ANONYMITY_MIN: z.coerce.number().int().min(3).max(20).default(5),
  ANALYTICS_MAX_EXPORT_ROWS: z.coerce.number().int().min(50).max(2000).default(500),
  SAFETY_ALLOW_EXTERNAL_DELIVERY: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  TRIP_SHARE_ALLOW_PUBLIC: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SAFETY_SHARE_MAX_TTL_MINUTES: z.coerce.number().int().min(15).max(240).default(120),
  SAFETY_SHARE_TERMINAL_GRACE_MINUTES: z.coerce.number().int().min(0).max(30).default(10),
  SAFETY_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(300).default(30),
  SAFETY_WORKER_BATCH_SIZE: z.coerce.number().int().min(5).max(100).default(25),
  SAFETY_WORKER_LEASE_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  SAFETY_SHARE_HMAC_SECRET: z.string().optional().default(""),
});

export type EnvConfig = z.infer<typeof envSchema> & {
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  STORAGE_SIGNING_SECRET: string;
  RIDE_PICKUP_HMAC_SECRET: string;
  SAFETY_SHARE_HMAC_SECRET: string;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(fieldErrors)}`
    );
  }

  const data = parsed.data;

  if (
    data.NODE_ENV !== "production" &&
    !["127.0.0.1", "localhost", "::1"].includes(data.HOST)
  ) {
    throw new Error(
      `Unsafe HOST '${data.HOST}' in ${data.NODE_ENV}: development/test must bind loopback (127.0.0.1).`
    );
  }

  if (data.NODE_ENV === "production") {
    const missing: string[] = [];
    if (!data.MONGODB_URI) missing.push("MONGODB_URI");
    if (!data.JWT_ACCESS_SECRET || data.JWT_ACCESS_SECRET.length < 32) {
      missing.push("JWT_ACCESS_SECRET (>=32 chars)");
    }
    if (!data.JWT_REFRESH_SECRET || data.JWT_REFRESH_SECRET.length < 32) {
      missing.push("JWT_REFRESH_SECRET (>=32 chars)");
    }
    if (!data.STORAGE_SIGNING_SECRET || data.STORAGE_SIGNING_SECRET.length < 32) {
      missing.push("STORAGE_SIGNING_SECRET (>=32 chars)");
    }
    if (!data.ML_SERVICE_AUTH_TOKEN || data.ML_SERVICE_AUTH_TOKEN.length < 16) {
      missing.push("ML_SERVICE_AUTH_TOKEN (>=16 chars)");
    }
    if (!data.SAFETY_SHARE_HMAC_SECRET || data.SAFETY_SHARE_HMAC_SECRET.length < 32) {
      missing.push("SAFETY_SHARE_HMAC_SECRET (>=32 chars)");
    }
    if (missing.length > 0) {
      throw new Error(
        `Missing or weak required production environment variables: ${missing.join(", ")}`
      );
    }
    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct.");
    }
  }

  return {
    ...data,
    JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET || ephemeralAccessSecret,
    JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET || ephemeralRefreshSecret,
    STORAGE_SIGNING_SECRET: data.STORAGE_SIGNING_SECRET || ephemeralStorageSecret,
    RIDE_PICKUP_HMAC_SECRET:
      data.RIDE_PICKUP_HMAC_SECRET ||
      crypto
        .createHash("sha256")
        .update(`pickup:${data.JWT_ACCESS_SECRET || ephemeralAccessSecret}`)
        .digest("hex"),
    SAFETY_SHARE_HMAC_SECRET:
      data.SAFETY_SHARE_HMAC_SECRET || ephemeralSafetyShareSecret,
  };
}

export function validateSafeMongoUri(
  uri: string,
  nodeEnv: "development" | "test" | "production" = "development"
): void {
  const trimmed = uri.trim();
  if (!trimmed) return;
  if (/^mongodb\+srv:\/\//i.test(trimmed)) {
    throw new Error(
      "mongodb+srv:// URIs are blocked until the mongodb driver is upgraded to >=7.8.0 (GHSA-qmhq-mh7j-xr7c)."
    );
  }
  if (!/^mongodb:\/\//i.test(trimmed)) {
    throw new Error("MONGODB_URI must use the direct mongodb:// scheme.");
  }
  if (/[?&]timeoutMS=/i.test(trimmed)) {
    throw new Error(
      "timeoutMS URI option is blocked while mongodb driver is <6.22.0 (GHSA-77w5-j825-v4qm)."
    );
  }
  if (nodeEnv !== "production") {
    const withoutScheme = trimmed.replace(/^mongodb:\/\//i, "");
    const authority = (withoutScheme.split("/")[0] ?? "").split("@").pop() ?? "";
    const hosts = authority
      .split(",")
      .map((h) => h.trim().replace(/:\d+$/, "").toLowerCase())
      .filter(Boolean);
    if (
      hosts.length === 0 ||
      hosts.some((h) => !["127.0.0.1", "localhost", "[::1]", "::1"].includes(h))
    ) {
      throw new Error(
        `Non-loopback MONGODB_URI host rejected in ${nodeEnv} mode.`
      );
    }
  }
}

export const env = loadEnv();
