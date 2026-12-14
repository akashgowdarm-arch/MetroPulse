import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { validateSafeMongoUri } from "../src/config/env.js";

describe("GET /api/v1/health", () => {
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("returns safe application health without leaking secrets when ML service is unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const app = createApp();
    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      service: "metropulse-api",
      version: "0.1.0",
      dependencies: {
        database: {
          name: "metropulse_dev",
        },
        mlService: {
          status: "unavailable",
          modelLoaded: false,
        },
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("MONGODB_URI");
    expect(JSON.stringify(res.body)).not.toContain("JWT_ACCESS_SECRET");
  });

  it("returns 404 JSON payload for unknown routes", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1/nonexistent");

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("blocks unsafe mongodb+srv, timeoutMS, and non-loopback URIs in dev/test", () => {
    expect(() =>
      validateSafeMongoUri("mongodb+srv://cluster0.example.mongodb.net/metropulse_dev", "development")
    ).toThrow(/mongodb\+srv/);
    expect(() =>
      validateSafeMongoUri("mongodb://127.0.0.1:27017/metropulse_dev?timeoutMS=1000", "development")
    ).toThrow(/timeoutMS/);
    expect(() =>
      validateSafeMongoUri("mongodb://10.0.0.5:27017/metropulse_dev", "test")
    ).toThrow(/Non-loopback/);
    expect(() =>
      validateSafeMongoUri("mongodb://127.0.0.1:27017/metropulse_test", "test")
    ).not.toThrow();
  });
});
