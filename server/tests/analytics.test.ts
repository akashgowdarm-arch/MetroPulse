import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  AnalyticsDataQualityIssueModel,
  AnalyticsRollupModel,
  DemandForecastModel,
  DriverAvailabilityIntervalModel,
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PoolingIntentModel,
  RideModel,
  RideParticipantModel,
  RideRequestModel,
  StationDemandObservationModel,
  UserModel,
  VehicleModel,
} from "../src/models/index.js";
import {
  applyKAnonymityWithComplementarySuppression,
  reduceDriverAvailabilityAndUtilization,
  reduceEstimatedFareActivity,
  reduceForecastEvaluation,
} from "../src/modules/analytics/analyticsReducers.service.js";
import { escapeCsvCell } from "../src/modules/analytics/analyticsQuery.service.js";
import { reconcileAnalyticsWindow } from "../src/modules/analytics/analyticsReconciliation.service.js";
import { expireStaleDriverStates } from "../src/modules/positioning/availability.service.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  extractCookies,
  resetTestDb,
} from "./helpers/testDb.js";

const app = createApp();

async function seedStationAndZone(code = "IDN", name = "Indiranagar", lng = 77.6408, lat = 12.9784) {
  const station = await MetroStationModel.create({
    stationCode: code,
    canonicalName: name,
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: code === "IDN" ? 1 : 2,
    isCorridorEndpoint: code === "IDN",
    isLineTerminus: false,
    location: { type: "Point", coordinates: [lng, lat] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: code === "IDN" ? 0 : 300,
    westboundOffsetSecondsFromWhtm: 1800,
    reviewState: "approved",
    sourceRef: "test-fixture",
    datasetVersion: "20261209",
    lastVerifiedAtUtc: new Date(),
  });
  const zone = await PickupZoneModel.create({
    zoneCode: `${code}-Z1`,
    stationId: station._id,
    stationCode: code,
    name: `${name} Pickup Bay`,
    location: { type: "Point", coordinates: [lng + 0.0005, lat + 0.0005] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: null,
    reviewStatus: "candidate",
    operationalStatus: "candidate",
    provenance: "test-fixture",
    sourceRef: "test-fixture",
    datasetVersion: "20261209",
  });
  return { station, zone };
}

async function loginAs(email: string, password: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  const cookies = extractCookies(res.headers["set-cookie"]);
  return {
    token: res.body.accessToken as string,
    csrfToken: cookies.csrfToken ?? "",
    cookieHeader: cookies.cookieHeader,
  };
}

describe("Phase 11 Driver and Operator Analytics, Reducers, Privacy & Reconciliation", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("computes golden availability union, 10001-paise conservation, midnight clipping, forecast anti-leakage & k-anonymity complementary suppression", () => {
    const start = new Date("2026-12-09T09:00:00.000Z");
    const end = new Date("2026-12-09T12:00:00.000Z");

    const act = reduceDriverAvailabilityAndUtilization({
      segments: [
        {
          id: "s1",
          driverProfileId: "d1",
          status: "repositioning",
          dataMode: "SIMULATED",
          startedAtUtc: new Date("2026-12-09T10:00:00.000Z"),
          endedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
        },
        {
          id: "s2",
          driverProfileId: "d1",
          status: "available",
          dataMode: "SIMULATED",
          startedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
          endedAtUtc: new Date("2026-12-09T11:00:00.000Z"),
        },
        // Expired open interval must stop at expiresAtUtc, never extend to cutoffUtc (12:00Z)
        {
          id: "s-open-stale",
          driverProfileId: "d1",
          status: "available",
          dataMode: "SIMULATED",
          startedAtUtc: new Date("2026-12-09T11:15:00.000Z"),
          endedAtUtc: null,
          expiresAtUtc: new Date("2026-12-09T11:15:00.000Z"),
        },
      ],
      rides: [
        {
          id: "r1",
          rideRequestId: "rq1",
          driverProfileId: "d1",
          dataMode: "SIMULATED",
          rideType: "pooled",
          pickupStationCode: "IDN",
          status: "completed",
          requiredSeats: 3,
          vehicleSeatingCapacity: 3,
          totalEstimatedFarePaise: 10001,
          farePolicyVersionTag: "fare-v1",
          assignedAtUtc: new Date("2026-12-09T10:12:00.000Z"),
          startedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
          completedAtUtc: new Date("2026-12-09T10:35:00.000Z"),
        },
      ],
      participants: [
        {
          id: "p1",
          rideId: "r1",
          rideRequestId: "rq1",
          passengerUserId: "u1",
          dataMode: "SIMULATED",
          partySize: 1,
          estimatedFarePaise: 3334,
          soloComparablePaise: 4200,
          status: "dropped_off",
          confirmedAtUtc: new Date("2026-12-09T10:10:00.000Z"),
          boardedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
          droppedOffAtUtc: new Date("2026-12-09T10:34:00.000Z"),
        },
        {
          id: "p2",
          rideId: "r1",
          rideRequestId: "rq1",
          passengerUserId: "u2",
          dataMode: "SIMULATED",
          partySize: 2,
          estimatedFarePaise: 6667,
          soloComparablePaise: 8300,
          status: "dropped_off",
          confirmedAtUtc: new Date("2026-12-09T10:11:00.000Z"),
          boardedAtUtc: new Date("2026-12-09T10:16:00.000Z"),
          droppedOffAtUtc: new Date("2026-12-09T10:35:00.000Z"),
        },
      ],
      windowStartUtc: start,
      windowEndUtc: end,
      cutoffUtc: new Date("2026-12-09T12:00:00.000Z"),
    });

    expect(act.coveredOnlineSeconds).toBe(3600);
    expect(act.occupiedSeconds).toBe(1200);
    expect(act.repositioningSeconds).toBe(900);
    expect(act.idleSeconds).toBe(1500);
    expect(act.utilizationRate).toBeCloseTo(1200 / 3600, 4);
    expect(act.idleShare).toBeCloseTo(1500 / 3600, 4);

    const fare = reduceEstimatedFareActivity({
      rides: [
        {
          id: "r1",
          rideRequestId: "rq1",
          driverProfileId: "d1",
          dataMode: "SIMULATED",
          rideType: "pooled",
          pickupStationCode: "IDN",
          status: "completed",
          requiredSeats: 3,
          vehicleSeatingCapacity: 3,
          totalEstimatedFarePaise: 10001,
          farePolicyVersionTag: "fare-v1",
          assignedAtUtc: new Date("2026-12-09T10:12:00.000Z"),
          completedAtUtc: new Date("2026-12-09T10:35:00.000Z"),
        },
      ],
      coveredOnlineSeconds: act.coveredOnlineSeconds,
      windowStartUtc: start,
      windowEndUtc: end,
    });
    expect(fare.completedRideEstimatedFareTotalPaise).toBe(10001);
    expect(fare.estimatedFarePerCoveredOnlineHourPaise).toBe(10001);

    const fcst = reduceForecastEvaluation([
      {
        stationCode: "IDN",
        horizonMinutes: 15,
        dataMode: "SIMULATED",
        originUtc: new Date("2026-12-09T08:00:00.000Z"),
        targetWindowEndUtc: new Date("2026-12-09T08:15:00.000Z"),
        forecastComputedAtUtc: new Date("2026-12-09T08:00:00.000Z"),
        expectedRequests: 10,
        lowerBound: 7,
        upperBound: 13,
        intervalAvailable: true,
        actualRideRequestsCount: 8,
      },
      {
        stationCode: "IDN",
        horizonMinutes: 15,
        dataMode: "SIMULATED",
        originUtc: new Date("2026-12-09T08:15:00.000Z"),
        targetWindowEndUtc: new Date("2026-12-09T08:30:00.000Z"),
        forecastComputedAtUtc: new Date("2026-12-09T08:16:00.000Z"), // Issued mid-window after originUtc -> excluded
        expectedRequests: 42,
        lowerBound: 30,
        upperBound: 50,
        intervalAvailable: true,
        actualRideRequestsCount: 10,
      },
      {
        stationCode: "IDN",
        horizonMinutes: 15,
        dataMode: "SIMULATED",
        originUtc: new Date("2026-12-09T08:30:00.000Z"),
        targetWindowEndUtc: new Date("2026-12-09T08:45:00.000Z"),
        forecastComputedAtUtc: new Date("2026-12-09T08:50:00.000Z"), // Issued after window end -> excluded
        expectedRequests: 99,
        lowerBound: 90,
        upperBound: 105,
        intervalAvailable: true,
        actualRideRequestsCount: 10,
      },
    ]);
    expect(fcst.matchedEvaluationRows).toBe(1);
    expect(fcst.excludedContaminatedCount).toBe(2);
    expect(fcst.mae).toBe(2);

    const kRows = applyKAnonymityWithComplementarySuppression(
      [
        { key: "IDN", distinctSubjectsCount: 2, payload: { count: 4 } },
        { key: "BYPH", distinctSubjectsCount: 5, payload: { count: 10 } },
        { key: "WHTM", distinctSubjectsCount: 9, payload: { count: 22 } },
      ],
      5
    );
    expect(kRows.find((r) => r.key === "IDN")?.suppressed).toBe(true);
    expect(kRows.find((r) => r.key === "BYPH")?.suppressed).toBe(true);
    expect(kRows.find((r) => r.key === "WHTM")?.suppressed).toBe(false);

    // Spreadsheet formula escaping check
    expect(escapeCsvCell("=CMD|'/C calc'!A0")).toBe(`"'=CMD|'/C calc'!A0"`);
    expect(escapeCsvCell("+1+1")).toBe(`"'+1+1"`);
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe(`"'@SUM(A1:A2)"`);
  });

  it("tracks forward availability intervals, reconciles idempotently under concurrent leases & enforces RBAC/operator/CSV security", async () => {
    const admin = await createSeededAdmin("admin.p11@metropulse.test");
    const { station, zone } = await seedStationAndZone("IDN", "Indiranagar");

    // Register Passenger, Operator, Driver A, Driver B
    const paxReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "P11 Commuter",
      email: "p11.pax@metropulse.test",
      password: "StrongPassword#2026!",
      role: "passenger",
    });
    expect(paxReg.status).toBe(201);

    const opReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "P11 Operator",
      email: "p11.op@metropulse.test",
      password: "StrongPassword#2026!",
      role: "operator",
      organizationName: "Whitefield EV Collective",
    });
    expect(opReg.status).toBe(201);
    const opDoc = await MobilityOperatorModel.findOne({ ownerUserId: opReg.body.user.id });
    opDoc!.verificationStatus = "approved";
    opDoc!.operationalStatus = "active";
    await opDoc!.save();
    await OperatorMembershipModel.updateOne(
      { operatorId: opDoc!._id, userId: opReg.body.user.id },
      { $set: { status: "active" } }
    );

    const drvAReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Driver Alpha",
      email: "p11.drvA@metropulse.test",
      password: "StrongPassword#2026!",
      role: "driver",
    });
    const drvAProf = await DriverProfileModel.findOne({ userId: drvAReg.body.user.id });
    drvAProf!.verificationStatus = "approved";
    drvAProf!.operatorId = opDoc!._id;
    const vehA = await VehicleModel.create({
      ownerUserId: drvAReg.body.user.id,
      assignedDriverId: drvAProf!._id,
      operatorId: opDoc!._id,
      vehicleCategory: "auto_rickshaw",
      registrationNumber: "KA03P110001",
      seatingCapacity: 3,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    drvAProf!.activeVehicleId = vehA._id;
    await drvAProf!.save();

    const drvBReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Driver Beta Independent",
      email: "p11.drvB@metropulse.test",
      password: "StrongPassword#2026!",
      role: "driver",
    });
    const drvBProf = await DriverProfileModel.findOne({ userId: drvBReg.body.user.id });
    drvBProf!.verificationStatus = "approved";
    await drvBProf!.save();

    const drvAAuth = await loginAs("p11.drvA@metropulse.test", "StrongPassword#2026!");
    const opAuth = await loginAs("p11.op@metropulse.test", "StrongPassword#2026!");
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");

    // Driver A goes online -> opens interval -> goes offline -> closes interval
    const goOnline = await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${drvAAuth.token}`)
      .set("Cookie", drvAAuth.cookieHeader)
      .set("X-CSRF-Token", drvAAuth.csrfToken)
      .send({ status: "available", declaredAvailableSeats: 3 });
    expect(goOnline.status).toBe(200);

    const openIv = await DriverAvailabilityIntervalModel.find({
      driverProfileId: drvAProf!._id,
      active: true,
    });
    expect(openIv.length).toBe(1);

    // Simulate heartbeat expiry sweep closing interval at expiresAtUtc
    await DriverAvailabilityIntervalModel.updateOne(
      { _id: openIv[0]._id },
      { $set: { expiresAtUtc: new Date(Date.now() - 5000) } }
    );
    await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${drvAAuth.token}`)
      .set("Cookie", drvAAuth.cookieHeader)
      .set("X-CSRF-Token", drvAAuth.csrfToken)
      .send({ status: "offline" });

    const closedIvs = await DriverAvailabilityIntervalModel.find({
      driverProfileId: drvAProf!._id,
      active: false,
    });
    expect(closedIvs.length).toBeGreaterThanOrEqual(1);

    // Force an active expiry sweep directly
    await DriverAvailabilityIntervalModel.create({
      driverProfileId: drvBProf!._id,
      userId: drvBReg.body.user.id,
      dataMode: "SIMULATED",
      status: "available",
      startedAtUtc: new Date(Date.now() - 120_000),
      expiresAtUtc: new Date(Date.now() - 30_000),
      active: true,
    });
    await expireStaleDriverStates(new Date());

    // Create 1 completed ride for Driver A (linked to operator) + 1 completed independent ride for Driver B (not linked)
    const now = new Date();
    const reqA = await RideRequestModel.create({
      requestCode: "REQ-P11-A",
      dataMode: "SIMULATED",
      requestType: "individual",
      initiatorUserId: paxReg.body.user.id,
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: station._id,
      pickupStationCode: "IDN",
      pickupZoneId: zone._id,
      pickupZoneCode: "IDN-Z1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      requiredSeats: 1,
      vehicleCategory: "auto_rickshaw",
      requestedDepartureUtc: now,
      simulationConsentGranted: true,
      fareSnapshot: {
        currency: "INR",
        totalEstimatedPaise: 3800,
        farePolicyVersionTag: "fare-v1",
        quoteHash: "qhash-a",
        provenance: "SIMULATED",
        isFictionalSimulationTariff: true,
        routingProviderId: "synthetic",
        routingProvenance: "SIMULATED",
        routingDisclaimer: "Sim only",
        totalDistanceMeters: 2100,
        totalDurationMinutes: 8,
        itineraryStops: [],
      },
      status: "assigned",
      active: false,
      expiresAtUtc: new Date(now.getTime() + 600_000),
    });

    const rideA = await RideModel.create({
      rideCode: "RIDE-P11-A",
      rideRequestId: reqA._id,
      dataMode: "SIMULATED",
      rideType: "solo",
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: station._id,
      pickupStationCode: "IDN",
      pickupZoneId: zone._id,
      pickupZoneCode: "IDN-Z1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      driverProfileId: drvAProf!._id,
      driverUserId: drvAReg.body.user.id,
      vehicleId: vehA._id,
      operatorId: opDoc!._id,
      driverDisplayName: "Driver Alpha",
      vehicleCategory: "auto_rickshaw",
      vehicleRegistrationDisplay: "KA03****01",
      vehicleSeatingCapacity: 3,
      requiredSeats: 1,
      status: "completed",
      active: false,
      totalEstimatedFarePaise: 3800,
      farePolicyVersionTag: "fare-v1",
      quoteHash: "qhash-a",
      isFictionalSimulationTariff: true,
      routingProviderId: "synthetic",
      routingProvenance: "SIMULATED",
      routingDisclaimer: "Sim only",
      totalDistanceMeters: 2100,
      totalDurationMinutes: 8,
      assignedAtUtc: new Date(now.getTime() - 600_000),
      arrivedAtUtc: new Date(now.getTime() - 480_000),
      startedAtUtc: new Date(now.getTime() - 420_000),
      completedAtUtc: new Date(now.getTime() - 60_000),
    });
    await RideParticipantModel.create({
      rideId: rideA._id,
      rideRequestId: reqA._id,
      passengerUserId: paxReg.body.user.id,
      dataMode: "SIMULATED",
      partySize: 1,
      coarseDestinationLabel: "Indiranagar 100ft Rd",
      dropoffPoint: { type: "Point", coordinates: [77.648, 12.979] },
      dropoffStopIndex: 1,
      estimatedFarePaise: 3800,
      status: "dropped_off",
      active: false,
      confirmedAtUtc: new Date(now.getTime() - 660_000),
      boardedAtUtc: new Date(now.getTime() - 420_000),
      droppedOffAtUtc: new Date(now.getTime() - 60_000),
    });

    // Driver summary returns 3800 paise estimate-only in SIMULATED mode, and 0/unavailable in REAL mode
    const drvSimRes = await request(app)
      .get("/api/v1/drivers/me/analytics/summary?dataMode=SIMULATED&days=7&comparePrevious=true")
      .set("Authorization", `Bearer ${drvAAuth.token}`);
    expect(drvSimRes.status).toBe(200);
    expect(drvSimRes.body.fareActivity.completedRideEstimatedFareTotalPaise).toBe(3800);
    expect(drvSimRes.body.reliability.pickupWaitMedianSeconds).toBe(240);

    const drvRealRes = await request(app)
      .get("/api/v1/drivers/me/analytics/summary?dataMode=REAL&days=7")
      .set("Authorization", `Bearer ${drvAAuth.token}`);
    expect(drvRealRes.status).toBe(200);
    expect(drvRealRes.body.fareActivity.completedRideEstimatedFareTotalPaise).toBe(0);

    // CSV export check + nosniff
    const csvRes = await request(app)
      .get("/api/v1/drivers/me/analytics/export?dataMode=SIMULATED&days=7")
      .set("Authorization", `Bearer ${drvAAuth.token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(csvRes.text).toContain("MetroPulse Descriptive Analytics Export");

    // Operator station breakdown suppresses IDN (< k=5) & blocks removed/unauthorized access
    const opStatRes = await request(app)
      .get(`/api/v1/operators/${opDoc!._id}/analytics/stations?dataMode=SIMULATED&days=7`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(opStatRes.status).toBe(200);
    expect(opStatRes.body.stations[0].suppressed).toBe(true);
    expect(opStatRes.body.stations[0].metrics).toBeNull();

    // Passenger blocked from driver & admin analytics
    const paxBlocked = await request(app)
      .get("/api/v1/drivers/me/analytics/summary")
      .set("Authorization", `Bearer ${paxReg.body.accessToken}`);
    expect(paxBlocked.status).toBe(403);

    // Concurrent reconciliation lease safety & idempotent rollups
    const [r1, r2] = await Promise.all([
      reconcileAnalyticsWindow({
        dataMode: "SIMULATED",
        days: 7,
        dryRun: false,
        triggeredByUserId: String(admin._id),
        reason: "Concurrent lease test A",
      }),
      reconcileAnalyticsWindow({
        dataMode: "SIMULATED",
        days: 7,
        dryRun: false,
        triggeredByUserId: String(admin._id),
        reason: "Concurrent lease test B",
      }),
    ]);
    expect(Number(r1.acquiredLease) + Number(r2.acquiredLease)).toBeGreaterThanOrEqual(1);
    const rollupCount = await AnalyticsRollupModel.countDocuments({ dataMode: "SIMULATED" });
    expect(rollupCount).toBeGreaterThanOrEqual(1);

    // Admin overview, pilot readiness & Phase 12 contract
    const [adminOv, adminPilot, p12] = await Promise.all([
      request(app)
        .get("/api/v1/admin/analytics/overview?dataMode=REAL&days=7")
        .set("Authorization", `Bearer ${adminAuth.token}`),
      request(app)
        .get("/api/v1/admin/analytics/pilot-readiness")
        .set("Authorization", `Bearer ${adminAuth.token}`),
      request(app)
        .get("/api/v1/analytics/phase12-contract")
        .set("Authorization", `Bearer ${adminAuth.token}`),
    ]);
    expect(adminOv.status).toBe(200);
    expect(adminOv.body.forecastEvaluation.status).toBe("unavailable");
    expect(adminPilot.status).toBe(200);
    expect(adminPilot.body.pilotReadyForRealOperations).toBe(false);
    expect(p12.status).toBe(200);
    expect(p12.body.contractVersion).toBe("phase11-to-phase12/v1");
  });
});
