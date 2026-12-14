import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";

export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_DOCUMENT_MIMES: Record<
  string,
  { ext: string; verifyMagic: (buf: Buffer) => boolean }
> = {
  "image/jpeg": {
    ext: "jpg",
    verifyMagic: (buf) =>
      buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  "image/png": {
    ext: "png",
    verifyMagic: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a,
  },
  "application/pdf": {
    ext: "pdf",
    verifyMagic: (buf) =>
      buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-",
  },
};

export interface StoredObjectResult {
  provider: "supabase" | "local_private_dev" | "unconfigured";
  bucket: string;
  objectKey: string;
  sha256Checksum: string;
  externalStorageConfigured: boolean;
}

export const testStorageName = env.NODE_ENV === "test" ? ".private-test-" + crypto.randomUUID() : null;
const LOCAL_STORAGE_ROOT = path.resolve(process.cwd(), testStorageName ?? ".private-storage-dev");

export function isSupabaseConfigured(): boolean {
  return env.NODE_ENV !== "test" && Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

export function validateFileBuffer(
  buffer: Buffer,
  declaredMime: string
): { ext: string } {
  if (!buffer || buffer.length === 0) {
    throw new AppError("Uploaded file is empty.", 400, "EMPTY_FILE");
  }
  if (buffer.length > MAX_DOCUMENT_SIZE_BYTES) {
    throw new AppError(
      "Uploaded file exceeds maximum allowed size (5 MB).",
      400,
      "FILE_TOO_LARGE"
    );
  }

  const rule = ALLOWED_DOCUMENT_MIMES[declaredMime];
  if (!rule) {
    throw new AppError(
      "Unsupported file MIME type. Allowed: image/jpeg, image/png, application/pdf.",
      400,
      "UNSUPPORTED_MIME_TYPE"
    );
  }

  if (!rule.verifyMagic(buffer)) {
    throw new AppError(
      "File signature does not match declared MIME type.",
      400,
      "INVALID_FILE_SIGNATURE"
    );
  }

  return { ext: rule.ext };
}

export function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName || "document");
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "document";
}

export async function storePrivateDocument(params: {
  entityType: string;
  ownerUserId: string;
  buffer: Buffer;
  ext: string;
}): Promise<StoredObjectResult> {
  const objectKey = `${params.entityType}/${params.ownerUserId}/${crypto.randomUUID()}.${params.ext}`;
  const sha256Checksum = crypto
    .createHash("sha256")
    .update(params.buffer)
    .digest("hex");

  if (isSupabaseConfigured()) {
    // Future authorized Supabase REST upload endpoint integration
    const uploadUrl = `${env.SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${objectKey}`;
    const resp = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        "Content-Type": "application/octet-stream",
        "x-upsert": "false",
      },
      body: new Uint8Array(params.buffer),
    });

    if (!resp.ok) {
      throw new AppError(
        "Private storage upload failed.",
        502,
        "STORAGE_UPLOAD_FAILED"
      );
    }

    return {
      provider: "supabase",
      bucket: env.SUPABASE_STORAGE_BUCKET,
      objectKey,
      sha256Checksum,
      externalStorageConfigured: true,
    };
  }

  if (env.NODE_ENV === "production") {
    throw new AppError(
      "External private document storage (Supabase) is not configured for production.",
      503,
      "STORAGE_UNCONFIGURED"
    );
  }

  // Isolated private local storage fallback strictly for development/testing
  const targetPath = path.resolve(LOCAL_STORAGE_ROOT, objectKey);
  if (!targetPath.startsWith(LOCAL_STORAGE_ROOT)) {
    throw new AppError("Invalid storage object path.", 400, "INVALID_STORAGE_PATH");
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, params.buffer);

  return {
    provider: "local_private_dev",
    bucket: env.SUPABASE_STORAGE_BUCKET,
    objectKey,
    sha256Checksum,
    externalStorageConfigured: false,
  };
}

export async function readPrivateDocumentBytes(params: {
  provider: "supabase" | "local_private_dev" | "unconfigured";
  objectKey: string;
}): Promise<Buffer> {
  if (params.provider === "local_private_dev") {
    const targetPath = path.resolve(LOCAL_STORAGE_ROOT, params.objectKey);
    if (!targetPath.startsWith(LOCAL_STORAGE_ROOT)) {
      throw new AppError("Invalid storage object path.", 400, "INVALID_STORAGE_PATH");
    }
    try {
      return await fs.readFile(targetPath);
    } catch {
      throw new AppError("Document file not found in private storage.", 404, "DOCUMENT_FILE_MISSING");
    }
  }

  throw new AppError(
    "Direct stream is only used for local dev storage; use Supabase signed URL.",
    400,
    "UNSUPPORTED_STORAGE_READ"
  );
}

export async function deletePrivateDocumentBytes(params: {
  provider: "supabase" | "local_private_dev" | "unconfigured";
  objectKey: string;
}): Promise<void> {
  if (params.provider === "local_private_dev") {
    const targetPath = path.resolve(LOCAL_STORAGE_ROOT, params.objectKey);
    if (targetPath.startsWith(LOCAL_STORAGE_ROOT)) {
      await fs.unlink(targetPath).catch(() => undefined);
    }
  }
}

export function createSignedDocumentAccessToken(params: {
  documentId: string;
  requesterUserId: string;
  ttlSeconds?: number;
}): { token: string; expiresAtUtc: string } {
  const ttl = Math.min(params.ttlSeconds ?? 120, 300);
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload = `${params.documentId}.${params.requesterUserId}.${exp}`;
  const sig = crypto
    .createHmac("sha256", env.STORAGE_SIGNING_SECRET)
    .update(payload)
    .digest("hex");

  return {
    token: Buffer.from(`${payload}.${sig}`, "utf8").toString("base64url"),
    expiresAtUtc: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedDocumentAccessToken(
  token: string,
  expectedDocumentId: string
): { requesterUserId: string } {
  let decoded: string;
  try {
    decoded = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    throw new AppError("Invalid document access token.", 403, "INVALID_DOCUMENT_TOKEN");
  }

  const parts = decoded.split(".");
  if (parts.length !== 4) {
    throw new AppError("Invalid document access token.", 403, "INVALID_DOCUMENT_TOKEN");
  }

  const [docId, requesterUserId, expStr, sig] = parts;
  if (docId !== expectedDocumentId) {
    throw new AppError("Document token scope mismatch.", 403, "INVALID_DOCUMENT_TOKEN");
  }

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    throw new AppError("Signed document access URL has expired.", 403, "DOCUMENT_TOKEN_EXPIRED");
  }

  const expectedSig = crypto
    .createHmac("sha256", env.STORAGE_SIGNING_SECRET)
    .update(`${docId}.${requesterUserId}.${expStr}`)
    .digest("hex");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    throw new AppError("Invalid document access signature.", 403, "INVALID_DOCUMENT_TOKEN");
  }

  return { requesterUserId };
}
