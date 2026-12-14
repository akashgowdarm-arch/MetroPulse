import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  rollbackMetroImport,
  runMetroCorridorImport,
} from "../scripts/import-metro-corridor.js";
import { createApp } from "../src/app.js";
import { AuditLogModel } from "../src/models/AuditLog.model.js";
import { MetroArrivalRecordModel } from "../src/models/MetroArrivalRecord.model.js";
import { MetroSourceImportModel } from "../src/models/MetroSourceImport.model.js";
import { MetroStationModel } from "../src/models/MetroStation.model.js";
import { PickupZoneModel } from "../src/models/PickupZone.model.js";
import {
  findStationsInBoundingBox,
  haversineDistanceMeters,
} from "../src/services/geospatial.service.js";
import { loadBmrclCorridorDataset } from "../src/services/metroDataset.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  resetTestDb,
} from "./helpers/testDb.js";

describe("Phase 4 Metro Data Ingestion, Geospatial Queries, Providers & Admin Governance", () => {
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

  it("runs dry-run, idempotent apply, human-reviewed preservation, rollback, and quarantine of invalid records", async () => {
    // 1. Dry-run leaves DB empty
    const dryRun = await runMetroCorridorImport({
      apply: false,
      approveStations: true,
    });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.counts.inserted).toBe(32); // 16 stations + 16 candidate zones
    expect(dryRun.counts.quarantined).toBe(0);
    expect(await MetroStationModel.countDocuments()).toBe(0);

    // 2. Apply creates 16 stations and 16 candidate pickup zones + 1 MetroSourceImport audit record
    const applyOne = await runMetroCorridorImport({
      apply: true,
      approveStations: true,
    });
    expect(applyOne.counts.inserted).toBe(32);
    expect(await MetroStationModel.countDocuments()).toBe(16);
    expect(await PickupZoneModel.countDocuments()).toBe(16);
    expect(await MetroSourceImportModel.countDocuments()).toBe(1);

    // 3. Re-apply is idempotent (unchanged = 32, inserted = 0, updated = 0)
    const applyTwo = await runMetroCorridorImport({
      apply: true,
      approveStations: true,
    });
    expect(applyTwo.counts.inserted).toBe(0);
    expect(applyTwo.counts.updated).toBe(0);
    expect(applyTwo.counts.unchanged).toBe(32);

    // 4. Mark 1 station as admin-approved and 1 pickup zone as field_verified; bump datasetVersion and verify skippedReviewed
    const admin = await createSeededAdmin("metro-admin@metropulse.test");
    await MetroStationModel.updateOne(
      { stationCode: "IDN" },
      {
        $set: {
          reviewState: "approved",
          reviewedByAdminId: admin._id,
          canonicalName: "Indiranagar (Admin Reviewed)",
        },
      }
    );
    await PickupZoneModel.updateOne(
      { zoneCode: "PZ-IDN-01" },
      {
        $set: {
          reviewStatus: "field_verified",
          operationalStatus: "active",
          capacity: 6,
        },
      }
    );

    const baseDataset = loadBmrclCorridorDataset();
    const bumpedDataset = {
      ...baseDataset,
      sourceMetadata: {
        ...baseDataset.sourceMetadata,
        feedVersion: "20261209-test",
      },
      stations: [
        ...baseDataset.stations,
        // Invalid station should be quarantined rather than aborting import
        {
          stationCode: "X",
          canonicalName: "Invalid Station",
          kannadaName: null,
          aliases: [],
          line: "purple" as const,
          corridorId: "purple-indiranagar-whitefield",
          corridorOrder: 99,
          isCorridorEndpoint: false,
          isLineTerminus: false,
          location: { type: "Point" as const, coordinates: [999, 12.97] as [number, number] },
          coordinatePrecision: "bad",
          operationalStatus: "operational" as const,
          eastboundOffsetSecondsFromIdn: 0,
          westboundOffsetSecondsFromWhtm: 0,
          entrances: [],
          sourceRef: "bad",
        },
      ],
    };

    const bumpImport = await runMetroCorridorImport({
      apply: true,
      approveStations: true,
      datasetOverride: bumpedDataset,
    });
    expect(bumpImport.counts.skippedReviewed).toBe(2); // IDN + PZ-IDN-01 preserved
    expect(bumpImport.counts.quarantined).toBe(1);
    expect(bumpImport.quarantinedRecords[0].recordKey).toBe("X");

    const preservedIdn = await MetroStationModel.findOne({ stationCode: "IDN" });
    expect(preservedIdn?.canonicalName).toBe("Indiranagar (Admin Reviewed)");
    expect(preservedIdn?.reviewState).toBe("approved");

    // 5. Rollback restores previous datasetVersion on updated stations
    const rolledBack = await rollbackMetroImport(bumpImport.importRunId);
    expect(rolledBack.status).toBe("rolled_back");
    const restoredHoodi = await MetroStationModel.findOne({ stationCode: "DKIA" });
    expect(restoredHoodi?.datasetVersion).toBe(baseDataset.sourceMetadata.feedVersion);
  });

  it("supports station list ordering, alias searches, endpoint vs terminus metadata, and 2dsphere geospatial queries", async () => {
    await runMetroCorridorImport({ apply: true, approveStations: true });

    // Check MongoDB 2dsphere indexes exist on MetroStations and PickupZones
    const stationIndexes = await MetroStationModel.collection.indexes();
    const zoneIndexes = await PickupZoneModel.collection.indexes();
    expect(
      stationIndexes.some(
        (idx) => idx.key && (idx.key as Record<string, unknown>).location === "2dsphere"
      )
    ).toBe(true);
    expect(
      zoneIndexes.some(
        (idx) => idx.key && (idx.key as Record<string, unknown>).location === "2dsphere"
      )
    ).toBe(true);

    // Check ordered 16 stations & endpoint vs terminus distinction
    const listRes = await request(app).get("/api/v1/metro/stations");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.stations).toHaveLength(16);
    const idn = listRes.body.data.stations[0];
    const whtm = listRes.body.data.stations[15];
    expect(idn.stationCode).toBe("IDN");
    expect(idn.isCorridorEndpoint).toBe(true);
    expect(idn.isLineTerminus).toBe(false); // Purple Line continues west to Challaghatta
    expect(whtm.stationCode).toBe("WHTM");
    expect(whtm.isCorridorEndpoint).toBe(true);
    expect(whtm.isLineTerminus).toBe(true);

    // Search via aliases reconciled from BMRCL spellings
    for (const term of ["KR Puram", "Garudachar Palya", "Seetharamapalya", "Nallurhalli"]) {
      const searchRes = await request(app).get(
        `/api/v1/metro/stations?search=${encodeURIComponent(term)}`
      );
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.data.stations.length).toBe(1);
    }

    // Valid WGS84 [lng, lat] order on all 16 stations + Indiranagar in Bengaluru range
    for (const st of listRes.body.data.stations) {
      const [lng, lat] = st.location.coordinates;
      expect(lng).toBeGreaterThan(77.5);
      expect(lng).toBeLessThan(77.9);
      expect(lat).toBeGreaterThan(12.8);
      expect(lat).toBeLessThan(13.1);
    }

    // Nearby stations static route precedence & straight-line geodesic distance check
    const nearbyRes = await request(app).get(
      "/api/v1/metro/stations/nearby?lat=12.9783&lng=77.6386&radiusMeters=2500&limit=5"
    );
    expect(nearbyRes.status).toBe(200);
    expect(nearbyRes.body.data.outOfCorridor).toBe(false);
    expect(nearbyRes.body.data.distanceType).toBe("straight_line_geodesic");
    expect(nearbyRes.body.data.stations[0].stationCode).toBe("IDN");
    expect(nearbyRes.body.data.stations[0].distanceMeters).toBeLessThan(200);

    // Known Haversine check: Indiranagar (12.978343, 77.638666) to Swami Vivekananda Rd (12.98593, 77.6449) is ~1080m
    const haversine = haversineDistanceMeters(12.978343, 77.638666, 12.98593, 77.6449);
    expect(haversine).toBeGreaterThan(950);
    expect(haversine).toBeLessThan(1250);

    // Out-of-corridor coordinate [0, 0] returns clean empty list with outOfCorridor=true
    const outRes = await request(app).get(
      "/api/v1/metro/stations/nearby?lat=0&lng=0"
    );
    expect(outRes.status).toBe(200);
    expect(outRes.body.data.outOfCorridor).toBe(true);
    expect(outRes.body.data.stations).toHaveLength(0);

    // Invalid coordinates return 400
    const badCoordRes = await request(app).get(
      "/api/v1/metro/stations/nearby?lat=95&lng=200"
    );
    expect(badCoordRes.status).toBe(400);

    // Bounding-box query ($geoWithin)
    const bboxStations = await findStationsInBoundingBox({
      minLng: 77.63,
      minLat: 12.97,
      maxLng: 77.66,
      maxLat: 12.995,
    });
    expect(bboxStations.length).toBeGreaterThanOrEqual(2);

    // Corridor schematic geometry
    const corridorRes = await request(app).get(
      "/api/v1/geo/corridors/purple-indiranagar-whitefield"
    );
    expect(corridorRes.status).toBe(200);
    expect(corridorRes.body.data.geometryType).toBe("schematic_station_to_station");
    expect(corridorRes.body.data.schematicGeometry.type).toBe("LineString");
    expect(corridorRes.body.data.schematicGeometry.coordinates).toHaveLength(16);
  });

  it("supports all 4 metro providers, weekday/monday/sunday schedules, midnight rollover, fallback logging, and deduplication", async () => {
    await runMetroCorridorImport({ apply: true, approveStations: true });

    // 1. LIVE mode transparently falls back to SCHEDULED and records AuditLog
    const liveFallbackRes = await request(app).get(
      "/api/v1/metro/stations/IDN/arrivals?mode=live&direction=eastbound_whitefield&atUtc=2026-12-08T03:30:00Z"
    );
    expect(liveFallbackRes.status).toBe(200);
    expect(liveFallbackRes.body.data.provenance.dataMode).toBe("SCHEDULED");
    expect(liveFallbackRes.body.data.provenance.fallbackFromMode).toBe("LIVE");
    expect(liveFallbackRes.body.data.arrivals.length).toBeGreaterThan(0);
    expect(liveFallbackRes.body.data.arrivals[0].dataMode).toBe("ESTIMATED");
    expect(liveFallbackRes.body.data.arrivals[0].isEstimated).toBe(true);

    const fallbackAudit = await AuditLogModel.findOne({
      actionType: "METRO_PROVIDER_FALLBACK",
      targetId: "IDN",
    });
    expect(fallbackAudit).not.toBeNull();

    // 2. Monday schedule vs Sunday schedule (2026-12-07 is Monday; 2026-12-06 is Sunday)
    const mondayRes = await request(app).get(
      "/api/v1/metro/stations/IDN/arrivals?mode=scheduled&atUtc=2026-12-07T03:30:00Z"
    );
    expect(mondayRes.status).toBe(200);
    expect(mondayRes.body.data.serviceDayType).toBe("monday");

    const sundayRes = await request(app).get(
      "/api/v1/metro/stations/IDN/arrivals?mode=scheduled&atUtc=2026-12-06T03:30:00Z"
    );
    expect(sundayRes.status).toBe(200);
    expect(sundayRes.body.data.serviceDayType).toBe("sunday");

    // 3. Midnight service rollover (00:30 IST Monday 2026-12-07 = 2026-12-06T19:00:00Z -> Sunday service day, outside 05:00-23:05 hours)
    const midnightRes = await request(app).get(
      "/api/v1/metro/stations/IDN/arrivals?mode=scheduled&atUtc=2026-12-06T19:00:00Z"
    );
    expect(midnightRes.status).toBe(200);
    expect(midnightRes.body.data.serviceDateIst).toBe("2026-12-06");
    expect(midnightRes.body.data.serviceDayType).toBe("sunday");
    expect(midnightRes.body.data.inServiceHours).toBe(false);

    // 4. Simulation mode explicitly tags SIMULATED provenance
    const simRes = await request(app).get(
      "/api/v1/metro/stations/WHTM/arrivals?mode=simulated&direction=westbound_challaghatta&atUtc=2026-12-08T04:00:00Z"
    );
    expect(simRes.status).toBe(200);
    expect(simRes.body.data.provenance.dataMode).toBe("SIMULATED");
    expect(simRes.body.data.arrivals.length).toBeGreaterThan(0);

    // 5. Historical mode reads ingested historical records only
    const idnStation = await MetroStationModel.findOne({ stationCode: "IDN" });
    const historicalDoc = {
      stationId: idnStation!._id,
      stationCode: "IDN",
      direction: "eastbound_whitefield" as const,
      serviceDateIst: "2026-12-08",
      serviceId: "weekday",
      observedTimeUtc: new Date("2026-12-08T03:32:00Z"),
      headwaySeconds: 480,
      dataMode: "HISTORICAL" as const,
      providerId: "metropulse-historical-store",
      freshnessExpiresAtUtc: new Date("2027-01-08T00:00:00Z"),
      ingestionRunId: "test-hist-run-01",
      sourceMetadata: { sourceRef: "pilot-log-01" },
      dedupKey: "IDN|eastbound_whitefield|2026-12-08T03:32:00Z",
    };

    await MetroArrivalRecordModel.create(historicalDoc);

    // Duplicate dedupKey raises E11000 duplicate key error (schema uniqueness verified)
    await expect(
      MetroArrivalRecordModel.create(historicalDoc)
    ).rejects.toThrow();

    const histRes = await request(app).get(
      "/api/v1/metro/stations/IDN/arrivals?mode=historical"
    );
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.provenance.dataMode).toBe("HISTORICAL");
    expect(histRes.body.data.arrivals).toHaveLength(1);

    // 6. Data status & Phase 5 read-only ML handoff contract
    const statusRes = await request(app).get("/api/v1/metro/data-status");
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.providers).toHaveLength(4);

    const p5Res = await request(app).get("/api/v1/metro/phase5-contract");
    expect(p5Res.status).toBe(200);
    expect(p5Res.body.data.syntheticExampleRecord.isSyntheticExample).toBe(true);
  });

  it("enforces admin RBAC and audit logging on pickup-zone creation, field verification, and soft deactivation", async () => {
    await runMetroCorridorImport({ apply: true, approveStations: true });
    await createSeededAdmin("admin@metropulse.test");

    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: "admin@metropulse.test",
      password: "AdminStrong#2026!",
    });
    const adminToken = adminLogin.body.accessToken as string;

    const passengerReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Neha Passenger",
      email: "neha@metropulse.test",
      password: "StrongPassword#2026",
      role: "passenger",
    });
    const passengerToken = passengerReg.body.accessToken as string;

    // Non-admin receives 403 on admin metro endpoints
    const forbiddenRes = await request(app)
      .get("/api/v1/admin/metro/sources")
      .set("Authorization", `Bearer ${passengerToken}`);
    expect(forbiddenRes.status).toBe(403);

    // Public pickup zones omit candidate zones unless includeCandidates=true
    const publicZonesDefault = await request(app).get(
      "/api/v1/metro/stations/IDN/pickup-zones"
    );
    expect(publicZonesDefault.status).toBe(200);
    expect(publicZonesDefault.body.data.pickupZones).toHaveLength(0);

    const publicZonesCandidates = await request(app).get(
      "/api/v1/metro/stations/IDN/pickup-zones?includeCandidates=true"
    );
    expect(publicZonesCandidates.body.data.pickupZones).toHaveLength(1);
    expect(publicZonesCandidates.body.data.pickupZones[0].capacity).toBeNull();

    // Admin field-verifies PZ-IDN-01
    const verifyRes = await request(app)
      .patch("/api/v1/admin/metro/pickup-zones/PZ-IDN-01")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        reviewStatus: "field_verified",
        capacity: 5,
        parkingPermissions: "BBMP designated auto bay near Gate A",
        reviewReason: "Field survey completed on Indiranagar CMH side",
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.pickupZone.reviewStatus).toBe("field_verified");
    expect(verifyRes.body.data.pickupZone.operationalStatus).toBe("active");

    // Now default public endpoint returns the field-verified zone
    const verifiedPublic = await request(app).get(
      "/api/v1/metro/stations/IDN/pickup-zones"
    );
    expect(verifiedPublic.body.data.pickupZones).toHaveLength(1);
    expect(verifiedPublic.body.data.pickupZones[0].capacity).toBe(5);

    // Soft deactivation requires reviewReason
    const missingReason = await request(app)
      .patch("/api/v1/admin/metro/pickup-zones/PZ-IDN-01")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reviewStatus: "deactivated" });
    expect(missingReason.status).toBe(400);

    const deactivateRes = await request(app)
      .patch("/api/v1/admin/metro/pickup-zones/PZ-IDN-01")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        reviewStatus: "deactivated",
        reviewReason: "Temporarily closed due to metro escalator work",
      });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.pickupZone.operationalStatus).toBe("inactive");

    const auditEntry = await AuditLogModel.findOne({
      actionType: "ADMIN_PICKUP_ZONE_DEACTIVATED",
      targetId: "PZ-IDN-01",
    });
    expect(auditEntry).not.toBeNull();
  });
});
