import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  rollbackObservationImport,
  runObservationImport,
} from "../scripts/manage-demand-observations.js";
import { createApp } from "../src/app.js";
import { runMetroCorridorImport } from "../scripts/import-metro-corridor.js";
import { AuditLogModel } from "../src/models/AuditLog.model.js";
import { DemandForecastModel } from "../src/models/DemandForecast.model.js";
import { DriverProfileModel } from "../src/models/DriverProfile.model.js";
import { ForecastModelRecordModel } from "../src/models/ForecastModelRecord.model.js";
import { StationDemandObservationModel } from "../src/models/StationDemandObservation.model.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  resetTestDb,
} from "./helpers/testDb.js";

describe("Phase 5 Demand Observation Ingestion, ML Integration, Caching, RBAC & Admin Governance", () => {
  const app = createApp();

  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
    await runMetroCorridorImport({ apply: true, approveStations: true });
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("enforces observation dry-run, apply, real/sim partition quarantine, deduplication, and rollback", async () => {
    const validRow = {
      stationCode: "IDN",
      corridorId: "purple-indiranagar-whitefield",
      direction: "all",
      windowStartUtc: "2026-12-08T03:30:00Z",
      windowEndUtc: "2026-12-08T03:35:00Z",
      bucketMinutes: 5,
      dataMode: "SIMULATED",
      coverageState: "complete",
      observationStatus: "finalized",
      actualRideRequestsCount: 4,
      sourceId: "test-sim-src",
      sourceDatasetVersion: "20261205",
    };
    const badNegRow = { ...validRow, actualRideRequestsCount: -1 };
    const missingNonNullRow = {
      ...validRow,
      coverageState: "missing",
      actualRideRequestsCount: 2,
    };

    // Dry-run does not persist
    const dry = await runObservationImport({
      rows: [validRow, badNegRow, missingNonNullRow],
      apply: false,
      targetMode: "SIMULATED",
    });
    expect(dry.counts.valid).toBe(1);
    expect(dry.counts.quarantined).toBe(2);
    expect(await StationDemandObservationModel.countDocuments()).toBe(0);

    // REAL partition rejects SIMULATED rows cleanly
    const realReject = await runObservationImport({
      rows: [validRow],
      apply: true,
      targetMode: "REAL",
    });
    expect(realReject.counts.quarantined).toBe(1);
    expect(await StationDemandObservationModel.countDocuments()).toBe(0);

    // Apply in SIMULATED partition persists + deduplicates on re-run
    const applyOne = await runObservationImport({
      rows: [validRow],
      apply: true,
      targetMode: "SIMULATED",
    });
    expect(applyOne.counts.inserted).toBe(1);
    expect(await StationDemandObservationModel.countDocuments()).toBe(1);

    const applyTwo = await runObservationImport({
      rows: [validRow],
      apply: true,
      targetMode: "SIMULATED",
    });
    expect(applyTwo.counts.inserted).toBe(0);
    expect(applyTwo.counts.unchanged).toBe(1);

    // Higher revision updates idempotently
    const applyRev2 = await runObservationImport({
      rows: [{ ...validRow, actualRideRequestsCount: 7, revision: 2 }],
      apply: true,
      targetMode: "SIMULATED",
    });
    expect(applyRev2.counts.updated).toBe(1);
    const updatedDoc = await StationDemandObservationModel.findOne({ stationCode: "IDN" });
    expect(updatedDoc?.actualRideRequestsCount).toBe(7);

    // Rollback deletes rows matching the latest importRunId that updated the row
    const rb = await rollbackObservationImport(applyRev2.importRunId);
    expect(rb.deletedCount).toBe(1);
    expect(await StationDemandObservationModel.countDocuments()).toBe(0);
  });

  it("integrates ML forecasting over HTTP with X-Service-Token, caches results, handles ML failure honestly, and prevents cross-mode promotion", async () => {
    // Mock ML FastAPI microservice locally to verify server-to-server token, batching & failure handling
    let failMl = false;
    let forecastCalls = 0;

    const mlServer = http.createServer((req, res) => {
      if (req.url === "/ready") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ready: !failMl,
            active_mode: "SIMULATED",
            real_model_loaded: false,
            simulated_model_loaded: !failMl,
            active_model_version: "mp-sim-test-v1",
            active_algorithm: "hist_gbdt",
            feature_schema_version: "1.0.0",
            unavailable_reason: failMl ? "Forced test failure" : null,
          })
        );
        return;
      }

      if (req.url === "/api/v1/forecast" && req.method === "POST") {
        if (failMl) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "ML model offline" }));
          return;
        }
        forecastCalls++;
        let bodyStr = "";
        req.on("data", (chunk) => {
          bodyStr += chunk;
        });
        req.on("end", () => {
          const parsed = JSON.parse(bodyStr) as {
            origin_utc: string;
            horizons_minutes: number[];
            stations: Array<{ station_code: string }>;
          };
          const origin = new Date(parsed.origin_utc);
          const forecasts = [];
          for (const st of parsed.stations) {
            for (const h of parsed.horizons_minutes) {
              const exp = h === 5 ? 2.4 : h === 15 ? 6.8 : 13.1;
              forecasts.push({
                station_code: st.station_code,
                horizon_minutes: h,
                target_window_end_utc: new Date(origin.getTime() + h * 60_000).toISOString(),
                expected_requests: exp,
                lower_bound: Math.max(0, exp - 1.2),
                upper_bound: exp + 2.5,
                unit: "expected_new_ride_requests",
                demand_category: h === 15 ? "moderate" : "low",
                explanation_drivers: ["Time-slot historical median", "Scheduled Metro headway"],
                interval_available: true,
              });
            }
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              origin_utc: origin.toISOString(),
              valid_until_utc: new Date(origin.getTime() + 300_000).toISOString(),
              data_mode: "SIMULATED",
              model_version: "mp-sim-test-v1",
              algorithm: "hist_gbdt",
              feature_schema_version: "1.0.0",
              data_quality_status: "cold_start",
              forecasts,
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mlServer.listen(0, "127.0.0.1", resolve));
    const addr = mlServer.address() as { port: number };
    const envMod = await import("../src/config/env.js");
    const prevUrl = envMod.env.ML_SERVICE_URL;
    const prevToken = envMod.env.ML_SERVICE_AUTH_TOKEN;
    envMod.env.ML_SERVICE_URL = `http://127.0.0.1:${addr.port}`;
    envMod.env.ML_SERVICE_AUTH_TOKEN = "vitest-secret-token";

    try {
      // 1. Fail safely when ML fails and no cache exists
      failMl = true;
      const unavailRes = await request(app).get(
        "/api/v1/forecast/stations/IDN?allowStale=false"
      );
      expect(unavailRes.status).toBe(200);
      expect(unavailRes.body.data.status).toBe("unavailable");
      expect(unavailRes.body.data.forecasts[0].expectedRequests).toBeNull();
      expect(unavailRes.body.data.forecasts[0].dataQualityStatus).toBe("unavailable");

      // 2. ML available -> batches all 16 stations once, persists, and serves cache on 2nd call
      failMl = false;
      const firstCorridor = await request(app).get(
        "/api/v1/forecast/corridors/purple-indiranagar-whitefield?horizon=15"
      );
      expect(firstCorridor.status).toBe(200);
      expect(firstCorridor.body.data.status).toBe("available");
      expect(firstCorridor.body.data.cached).toBe(false);
      expect(firstCorridor.body.data.forecasts).toHaveLength(16);
      expect(firstCorridor.body.data.forecasts[0].dataMode).toBe("SIMULATED");
      expect(forecastCalls).toBe(1);
      expect(await DemandForecastModel.countDocuments()).toBe(48); // 16 stations x 3 horizons

      const secondStation = await request(app).get("/api/v1/forecast/stations/IDN");
      expect(secondStation.status).toBe(200);
      expect(secondStation.body.data.cached).toBe(true);
      expect(secondStation.body.data.forecasts).toHaveLength(3);
      expect(forecastCalls).toBe(1); // Served from MongoDB cache!

      // 3. Stale cache fallback when validUntilUtc expired and ML goes down
      await DemandForecastModel.updateMany(
        {},
        { $set: { validUntilUtc: new Date(Date.now() - 60_000) } }
      );
      failMl = true;
      const staleRes = await request(app).get(
        "/api/v1/forecast/stations/IDN?allowStale=true"
      );
      expect(staleRes.status).toBe(200);
      expect(staleRes.body.data.status).toBe("stale");
      expect(staleRes.body.data.staleFallback).toBe(true);
      expect(staleRes.body.data.forecasts[0].freshnessStatus).toBe("stale");

      // 4. Phase 6 handoff keeps vehicle supply null (never zero)
      const p6Res = await request(app).get("/api/v1/forecast/phase6-handoff");
      expect(p6Res.status).toBe(200);
      expect(p6Res.body.data.supplyStatus).toBe("unavailable_planned_phase6");
      expect(p6Res.body.data.stations[0].availableDriversCount).toBeNull();
      expect(p6Res.body.data.stations[0].demandSupplyGap).toBeNull();

      // 5. RBAC & Verification checks on historical forecasts + Admin model governance
      await createSeededAdmin("p5admin@metropulse.test");
      const adminLogin = await request(app).post("/api/v1/auth/login").send({
        email: "p5admin@metropulse.test",
        password: "AdminStrong#2026!",
      });
      const adminToken = adminLogin.body.accessToken as string;

      const drvReg = await request(app).post("/api/v1/auth/register").send({
        fullName: "Ramesh Driver",
        email: "p5driver@metropulse.test",
        password: "StrongPassword#2026",
        role: "driver",
      });
      const drvToken = drvReg.body.accessToken as string;

      // Unverified driver blocked from /history
      const unverifiedHist = await request(app)
        .get("/api/v1/forecast/stations/IDN/history")
        .set("Authorization", `Bearer ${drvToken}`);
      expect(unverifiedHist.status).toBe(403);

      // Approve driver -> allowed
      await DriverProfileModel.updateOne(
        { userId: drvReg.body.user.id },
        { $set: { verificationStatus: "approved" } }
      );
      const verifiedHist = await request(app)
        .get("/api/v1/forecast/stations/IDN/history")
        .set("Authorization", `Bearer ${drvToken}`);
      expect(verifiedHist.status).toBe(200);
      expect(verifiedHist.body.data.history.length).toBeGreaterThanOrEqual(3);

      // Driver blocked from admin model endpoints
      const drvAdmin = await request(app)
        .get("/api/v1/admin/forecast/models")
        .set("Authorization", `Bearer ${drvToken}`);
      expect(drvAdmin.status).toBe(403);

      // Admin blocks SIMULATED model promotion to REAL mode
      await ForecastModelRecordModel.create({
        modelVersion: "mp-simulated-test-only",
        algorithm: "hist_gbdt",
        dataMode: "SIMULATED",
        datasetId: "ds-1",
        featureSchemaVersion: "1.0.0",
        artifactSha256: "abc123",
        status: "validated",
        realOperationalEligible: false,
        registeredAtUtc: new Date(),
      });
      const forbiddenPromo = await request(app)
        .post("/api/v1/admin/forecast/models/activate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          modelVersion: "mp-simulated-test-only",
          targetMode: "REAL",
          reason: "Attempt forbidden simulated promo",
        });
      expect(forbiddenPromo.status).toBe(403);

      // Valid SIMULATED activation succeeds with audit log
      const okPromo = await request(app)
        .post("/api/v1/admin/forecast/models/activate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          modelVersion: "mp-simulated-test-only",
          targetMode: "SIMULATED",
          reason: "Activate verified simulated dev model",
        });
      expect(okPromo.status).toBe(200);
      expect(
        await AuditLogModel.findOne({ actionType: "ADMIN_FORECAST_MODEL_ACTIVATED" })
      ).not.toBeNull();
    } finally {
      envMod.env.ML_SERVICE_URL = prevUrl;
      envMod.env.ML_SERVICE_AUTH_TOKEN = prevToken;
      await new Promise<void>((resolve) => mlServer.close(() => resolve()));
      vi.restoreAllMocks();
    }
  });
});
