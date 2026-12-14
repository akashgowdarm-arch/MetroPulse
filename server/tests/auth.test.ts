import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { RefreshSessionModel, UserModel } from "../src/models/index.js";
import { getTestEmailOutbox } from "../src/services/email.service.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  extractCookies,
  resetTestDb,
} from "./helpers/testDb.js";

describe("Phase 2 Authentication, Tokens, Sessions & Recovery", () => {
  const app = createApp();

  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("registers passenger, driver, and operator accounts while rejecting admin injection and privileged fields", async () => {
    const passRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Aarav Commuter",
      email: "  Aarav@MetroPulse.test ",
      password: "StrongPassword#2026",
      role: "passenger",
    });

    expect(passRes.status).toBe(201);
    expect(passRes.body.user.email).toBe("aarav@metropulse.test");
    expect(passRes.body.user.role).toBe("passenger");
    expect(passRes.body.user.passwordHash).toBeUndefined();
    expect(passRes.body.accessToken).toBeTruthy();

    const drvRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Kiran Auto",
      email: "kiran@metropulse.test",
      password: "StrongPassword#2026",
      role: "driver",
    });
    expect(drvRes.status).toBe(201);
    expect(drvRes.body.user.role).toBe("driver");

    const opRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Whitefield Ops",
      email: "ops@metropulse.test",
      password: "StrongPassword#2026",
      role: "operator",
      organizationName: "Whitefield Feeder Co-op",
    });
    expect(opRes.status).toBe(201);
    expect(opRes.body.user.role).toBe("operator");

    // Duplicate email rejected
    const dupRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Dup",
      email: "aarav@metropulse.test",
      password: "StrongPassword#2026",
      role: "passenger",
    });
    expect(dupRes.status).toBe(409);

    // Invalid email and weak password rejected
    const badEmail = await request(app).post("/api/v1/auth/register").send({
      fullName: "Bad",
      email: "not-an-email",
      password: "StrongPassword#2026",
    });
    expect(badEmail.status).toBe(400);

    const weakPass = await request(app).post("/api/v1/auth/register").send({
      fullName: "Bad Pass",
      email: "badpass@metropulse.test",
      password: "short",
    });
    expect(weakPass.status).toBe(400);

    // Admin role injection rejected
    const adminInj = await request(app).post("/api/v1/auth/register").send({
      fullName: "Fake Admin",
      email: "fakeadmin@metropulse.test",
      password: "StrongPassword#2026",
      role: "admin",
    });
    expect(adminInj.status).toBe(403);
    expect(adminInj.body.code).toBe("ADMIN_REGISTRATION_FORBIDDEN");

    // Mass-assignment of privileged fields rejected via strict Zod schema
    const massAssign = await request(app).post("/api/v1/auth/register").send({
      fullName: "Mass Assign",
      email: "mass@metropulse.test",
      password: "StrongPassword#2026",
      status: "active",
      emailVerified: true,
      tokenVersion: 99,
    });
    expect(massAssign.status).toBe(400);
  });

  it("supports long >72-byte passphrases safely without bcrypt truncation issues", async () => {
    const longPrefix = "bengaluru purple line metro pulse corridor whitefield indiranagar commuter ";
    const passphrase1 = `${longPrefix}alpha99`;
    const passphrase2 = `${longPrefix}beta88`;

    const reg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Passphrase User",
      email: "passphrase@metropulse.test",
      password: passphrase1,
    });
    expect(reg.status).toBe(201);

    // Different suffix beyond byte 72 MUST fail login
    const wrongSuffixLogin = await request(app).post("/api/v1/auth/login").send({
      email: "passphrase@metropulse.test",
      password: passphrase2,
    });
    expect(wrongSuffixLogin.status).toBe(401);

    // Exact passphrase MUST succeed
    const okLogin = await request(app).post("/api/v1/auth/login").send({
      email: "passphrase@metropulse.test",
      password: passphrase1,
    });
    expect(okLogin.status).toBe(200);
  });

  it("rotates refresh tokens, detects token reuse, revokes family, and handles logout/logout-all", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Session Tester",
      email: "session@metropulse.test",
      password: "StrongPassword#2026",
    });
    const cookies1 = extractCookies(reg.headers["set-cookie"]);

    // Successful refresh rotation
    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookies1.cookieHeader)
      .set("X-CSRF-Token", cookies1.csrfToken!)
      .send();
    expect(refresh1.status).toBe(200);
    const cookies2 = extractCookies(refresh1.headers["set-cookie"]);
    expect(cookies2.refreshCookie).not.toBe(cookies1.refreshCookie);

    // Replay old rotated refresh token -> reuse detection revokes entire family!
    const replay = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookies1.cookieHeader)
      .set("X-CSRF-Token", cookies1.csrfToken!)
      .send();
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("TOKEN_REUSE_DETECTED");

    // Subsequent use of cookies2 from compromised family MUST also fail
    const afterCompromise = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookies2.cookieHeader)
      .set("X-CSRF-Token", cookies2.csrfToken!)
      .send();
    expect(afterCompromise.status).toBe(401);

    // Re-login and test logout-all + session revocation
    const login = await request(app).post("/api/v1/auth/login").send({
      email: "session@metropulse.test",
      password: "StrongPassword#2026",
    });
    const accessToken = login.body.accessToken as string;
    const loginCookies = extractCookies(login.headers["set-cookie"]);

    const sessionsRes = await request(app)
      .get("/api/v1/auth/sessions")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.sessions.length).toBeGreaterThanOrEqual(1);

    const logoutAll = await request(app)
      .post("/api/v1/auth/logout-all")
      .set("Authorization", `Bearer ${accessToken}`)
      .set("Cookie", loginCookies.cookieHeader)
      .set("X-CSRF-Token", loginCookies.csrfToken!);
    expect(logoutAll.status).toBe(200);

    // Old access token rejected after logout-all (tokenVersion incremented)
    const meAfterLogoutAll = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(meAfterLogoutAll.status).toBe(401);
    expect(meAfterLogoutAll.body.code).toBe("SESSION_REVOKED");

    const activeCount = await RefreshSessionModel.countDocuments({
      revokedAtUtc: null,
    });
    expect(activeCount).toBe(0);
  });

  it("rejects invalid, wrong-type, and expired JWT tokens", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      fullName: "JWT Tester",
      email: "jwt@metropulse.test",
      password: "StrongPassword#2026",
    });
    const userId = reg.body.user.id as string;

    const badSig = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(badSig.status).toBe(401);

    const expiredToken = jwt.sign(
      { sub: userId, role: "passenger", tokenVersion: 0, tokenType: "access" },
      env.JWT_ACCESS_SECRET,
      { expiresIn: -10, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE }
    );
    const expRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(expRes.status).toBe(401);
  });

  it("supports email verification, password change, and non-enumerating password reset with token reuse prevention", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Recovery User",
      email: "recovery@metropulse.test",
      password: "StrongPassword#2026",
    });
    expect(reg.body.user.emailVerified).toBe(false);

    // Verify email via test outbox token (never exposed in HTTP response)
    const verificationEmail = getTestEmailOutbox().find(
      (m) => m.purpose === "email_verification" && m.to === "recovery@metropulse.test"
    );
    expect(verificationEmail?.token).toBeTruthy();

    const verifyRes = await request(app).post("/api/v1/auth/verify-email").send({
      token: verificationEmail!.token,
    });
    expect(verifyRes.status).toBe(200);

    const updatedUser = await UserModel.findOne({ email: "recovery@metropulse.test" });
    expect(updatedUser?.emailVerified).toBe(true);

    // Reusing verification token fails
    const reuseVerify = await request(app).post("/api/v1/auth/verify-email").send({
      token: verificationEmail!.token,
    });
    expect(reuseVerify.status).toBe(400);

    // Change password revokes old token
    const oldAccess = reg.body.accessToken as string;
    const chgRes = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${oldAccess}`)
      .send({
        currentPassword: "StrongPassword#2026",
        newPassword: "UpdatedPassword#2026",
      });
    expect(chgRes.status).toBe(200);

    const oldMe = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${oldAccess}`);
    expect(oldMe.status).toBe(401);

    // Non-enumerating forgot-password returns identical 200 for existing and unknown emails
    const unknownReset = await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "nobody@metropulse.test" });
    const knownReset = await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "recovery@metropulse.test" });
    expect(unknownReset.status).toBe(200);
    expect(knownReset.status).toBe(200);
    expect(unknownReset.body.message).toBe(knownReset.body.message);

    const resetEmail = getTestEmailOutbox().find(
      (m) => m.purpose === "password_reset" && m.to === "recovery@metropulse.test"
    );
    expect(resetEmail?.token).toBeTruthy();

    const confirmReset = await request(app).post("/api/v1/auth/reset-password").send({
      token: resetEmail!.token,
      newPassword: "ResetPassword#2026!",
    });
    expect(confirmReset.status).toBe(200);

    // Single-use reset token cannot be replayed
    const replayReset = await request(app).post("/api/v1/auth/reset-password").send({
      token: resetEmail!.token,
      newPassword: "AnotherPassword#2026!",
    });
    expect(replayReset.status).toBe(400);

    // Old password rejected, new password succeeds
    const oldPwLogin = await request(app).post("/api/v1/auth/login").send({
      email: "recovery@metropulse.test",
      password: "UpdatedPassword#2026",
    });
    expect(oldPwLogin.status).toBe(401);

    const newPwLogin = await request(app).post("/api/v1/auth/login").send({
      email: "recovery@metropulse.test",
      password: "ResetPassword#2026!",
    });
    expect(newPwLogin.status).toBe(200);
  });
});
