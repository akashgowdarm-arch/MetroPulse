import http from "node:http";
import express from "express";
import { io as ioClient } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuthRateLimiter } from "../src/middleware/rateLimiter.js";
import { initializeSocketServer } from "../src/sockets/index.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  extractCookies,
  resetTestDb,
} from "./helpers/testDb.js";

describe("Phase 2 Cybersecurity, Rate Limiting, CSRF & Socket.IO Authentication", () => {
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

  it("blocks NoSQL injection operators, sanitizes XSS tags, and enforces CSRF on cookie refresh", async () => {
    // NoSQL operator injection rejected
    const nosqlRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: { $ne: "" }, password: "anything" });
    expect(nosqlRes.status).toBe(400);
    expect(nosqlRes.body.code).toBe("UNSAFE_INPUT_REJECTED");

    // XSS input sanitized on registration fullName
    const xssReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "<script>alert(1)</script>Kavya Nair",
      email: "kavya@metropulse.test",
      password: "StrongPassword#2026",
    });
    expect(xssReg.status).toBe(201);
    expect(xssReg.body.user.fullName).toBe("alert(1)Kavya Nair");
    expect(xssReg.body.user.fullName).not.toContain("<script>");

    // CSRF protection: refresh cookie sent without X-CSRF-Token rejected
    const cookies = extractCookies(xssReg.headers["set-cookie"]);
    const missingCsrf = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookies.cookieHeader)
      .send();
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.code).toBe("CSRF_TOKEN_INVALID");

    // Cross-origin request rejected even with valid CSRF token
    const crossOrigin = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "https://evil.example")
      .set("Cookie", cookies.cookieHeader)
      .set("X-CSRF-Token", cookies.csrfToken!)
      .send();
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.code).toBe("CSRF_ORIGIN_MISMATCH");

    // Forged mp_session_hint=1 alone cannot authenticate or bypass refresh token
    const forgedHintMe = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", "mp_session_hint=1");
    expect(forgedHintMe.status).toBe(401);

    const forgedHintRefresh = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", "mp_session_hint=1");
    expect(forgedHintRefresh.status).toBe(401);
    expect(forgedHintRefresh.body.code).toBe("MISSING_REFRESH_TOKEN");
    expect(String(forgedHintRefresh.headers["set-cookie"] ?? "")).toContain(
      "mp_session_hint=;"
    );
  });

  it("enforces authentication rate limiting", async () => {
    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.post("/limited-login", createAuthRateLimiter(2), (_req, res) => {
      res.status(401).json({ code: "INVALID_CREDENTIALS" });
    });

    await request(limitedApp).post("/limited-login").send({});
    await request(limitedApp).post("/limited-login").send({});
    const third = await request(limitedApp).post("/limited-login").send({});
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("AUTH_RATE_LIMIT_EXCEEDED");
  });

  it("authenticates Socket.IO handshakes, blocks arbitrary rooms, and rejects suspended users", async () => {
    await createSeededAdmin("admin@metropulse.test");
    const reg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Socket Commuter",
      email: "socket@metropulse.test",
      password: "StrongPassword#2026",
    });
    const accessToken = reg.body.accessToken as string;
    const userId = reg.body.user.id as string;

    const httpServer = http.createServer(app);
    const io = initializeSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}`;

    try {
      // Unauthenticated socket rejected
      await new Promise<void>((resolve, reject) => {
        const unauthClient = ioClient(url, {
          transports: ["websocket"],
          reconnection: false,
        });
        unauthClient.on("connect", () => {
          unauthClient.disconnect();
          reject(new Error("Unauthenticated socket should not connect"));
        });
        unauthClient.on("connect_error", (err) => {
          expect(err.message).toBe("AUTH_REQUIRED");
          unauthClient.disconnect();
          resolve();
        });
      });

      // Authenticated socket connects and blocks unauthorized room join
      await new Promise<void>((resolve, reject) => {
        const authClient = ioClient(url, {
          transports: ["websocket"],
          reconnection: false,
          auth: { token: accessToken },
        });
        authClient.on("connect_error", (err) => {
          authClient.disconnect();
          reject(err);
        });
        authClient.on("connect", () => {
          authClient.emit("join_room", "user:someone-else", (ack: { code: string }) => {
            expect(ack.code).toBe("FORBIDDEN_ROOM");
            authClient.disconnect();
            resolve();
          });
        });
      });

      // Suspend user via admin and verify socket reconnect is rejected
      const adminLogin = await request(app).post("/api/v1/auth/login").send({
        email: "admin@metropulse.test",
        password: "AdminStrong#2026!",
      });
      await request(app)
        .patch(`/api/v1/admin/users/${userId}/status`)
        .set("Authorization", `Bearer ${adminLogin.body.accessToken as string}`)
        .send({ status: "suspended" });

      await new Promise<void>((resolve, reject) => {
        const suspendedClient = ioClient(url, {
          transports: ["websocket"],
          reconnection: false,
          auth: { token: accessToken },
        });
        suspendedClient.on("connect", () => {
          suspendedClient.disconnect();
          reject(new Error("Suspended user socket should not connect"));
        });
        suspendedClient.on("connect_error", (err) => {
          expect(err.message).toBe("ACCOUNT_SUSPENDED");
          suspendedClient.disconnect();
          resolve();
        });
      });
    } finally {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      httpServer.close();
    }
  });
});
