import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { env } from "../config/env.js";

const BCRYPT_ROUNDS = env.NODE_ENV === "test" ? 10 : 12;

/**
 * Pre-hashes arbitrary-length UTF-8 passwords with SHA-256 (base64, 44 ASCII bytes)
 * before bcrypt so long passphrases are supported safely without hitting bcrypt's
 * 72-byte truncation limit.
 */
function prehashPassword(password: string): string {
  return crypto.createHash("sha256").update(password, "utf8").digest("base64");
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(prehashPassword(password), BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  return bcrypt.compare(prehashPassword(password), storedHash);
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function maskIpAddress(ip?: string | null): string | null {
  if (!ip) return null;
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
    }
  }
  if (ip.includes(":")) {
    const parts = ip.split(":");
    return `${parts.slice(0, 3).join(":")}:xxxx`;
  }
  return "masked";
}

export function maskIdentifier(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}
