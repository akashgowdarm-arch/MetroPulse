import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { afterEach, expect, it, vi } from "vitest";
import { verifyGoogle } from "../src/modules/auth/firebase.js";

vi.mock("../src/config/env.js", () => ({ env: { FIREBASE_PROJECT_ID: "test-project" } }));
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
function sign(overrides = {}) {
  return jwt.sign({
    sub: "uid", email: "person@example.org", email_verified: true,
    firebase: { sign_in_provider: "google.com" }, auth_time: Math.floor(Date.now()/1000),
    iss: "https://securetoken.google.com/test-project", aud: "test-project", ...overrides
  }, privateKey, { algorithm: "RS256", keyid: "test", expiresIn: 3600 });
}
function mockKeys() {
  vi.stubGlobal("fetch", async () => Response.json({
    test: publicKey.export({ format: "pem", type: "spki" })
  }));
}
afterEach(() => { vi.unstubAllGlobals(); });
it("accepts a verified Google ID token from this project", async () => {
  mockKeys();
  expect((await verifyGoogle(sign())).sub).toBe("uid");
});
it.each([{ aud: "other" }, { email_verified: false }, { auth_time: 1 },
  { firebase: { sign_in_provider: "password" } }, { iss: "invalid" }
])("rejects mismatched claims %j", async claims => {
  mockKeys();
  await expect(verifyGoogle(sign(claims))).rejects.toThrow("Google verification failed");
});
it("rejects malformed credentials", async () => {
  await expect(verifyGoogle("invalid")).rejects.toThrow("Google verification failed");
});
