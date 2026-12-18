import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";

const endpoint = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let cached: { keys: Map<string, string>; until: number } | undefined;
async function certificates() {
  if (cached && cached.until > Date.now()) return cached.keys;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error();
    const keys = new Map(Object.entries(z.record(z.string(), z.string()).parse(await response.json())));
    const ttl = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] ?? 0);
    cached = { keys, until: Date.now() + ttl * 1000 };
    return keys;
  } catch {
    throw new AppError("Google verification unavailable. Please retry.", 503, "GOOGLE_UNAVAILABLE");
  }
}

export async function verifyGoogle(token: string) {
  const project = env.FIREBASE_PROJECT_ID;
  if (!project) throw new AppError("Google sign-in is unavailable.", 503, "GOOGLE_DISABLED");
  try {
    const header = jwt.decode(token, { complete: true })?.header;
    if (!header?.kid || header.alg !== "RS256") throw new Error();
    const key = (await certificates()).get(header.kid);
    if (!key) throw new Error();
    const now = Math.floor(Date.now() / 1000);
    return z.object({
      sub: z.string().min(1).max(128),
      aud: z.literal(project),
      exp: z.number().gt(now),
      iat: z.number().max(now),
      auth_time: z.number().min(now - 600).max(now),
      email: z.string().email().max(254).toLowerCase(),
      email_verified: z.literal(true),
      name: z.string().optional(),
      firebase: z.object({ sign_in_provider: z.literal("google.com"), tenant: z.never().optional() })
    }).parse(jwt.verify(token, key, {
      algorithms: ["RS256"], audience: project, issuer: "https://securetoken.google.com/" + project
    }));
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("Google verification failed. Sign in again.", 401, "GOOGLE_INVALID");
  }
}
