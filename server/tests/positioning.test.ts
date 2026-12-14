import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runPositioningSimulationSuite } from "../scripts/simulate-positioning.js";
import {
  DemandForecastModel,
  DriverAvailabilityModel,
  DriverCurrentLocationModel,
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PositioningCommitmentModel,
  UserModel,
  VehicleModel,
  ZoneAllocationCounterModel,
} from "../src/models/index.js";
import { hashPassword } from "../src/utils/crypto.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  resetTestDb,
} from "./helpers/testDb.js";

const app = createApp();

async function loginAs(email: string, password: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return {
    token: res.body.accessToken as string,
    userId: res.body.user.id as string,
  };
}

async function seedCorridorStationsAndZones(options?: {
  zoneCap?: number | null;
  reviewStatus?: "candidate" | "field_verified";
  operationalStatus?: "candidate" | "active";
  parkingPermissions?: string | null;
}) {
  const idn = await MetroStationModel.create({
    stationCode: "IDN",
    canonicalName: "Indiranagar",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 1,
    isCorridorEndpoint: true,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.638664, 12.978333] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 0,
    westboundOffsetSecondsFromWhtm: 1957,
    reviewState: "approved",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
    lastVerifiedAtUtc: new Date(),
  });

  const svd = await MetroStationModel.create({
    stationCode: "SVD",
    canonicalName: "Swami Vivekananda Road",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 2,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.64488, 12.9859] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 120,
    westboundOffsetSecondsFromWhtm: 1837,
    reviewState: "approved",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
    lastVerifiedAtUtc: new Date(),
  });

  const zoneIdn = await PickupZoneModel.create({
    zoneCode: "IDN-PZ1",
    stationId: idn._id,
    stationCode: "IDN",
    name: "Indiranagar Entrance A Auto Bay",
    location: { type: "Point", coordinates: [77.6391, 12.9786] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: options?.zoneCap ?? null,
    parkingPermissions: options?.parkingPermissions ?? null,
    reviewStatus: options?.reviewStatus ?? "candidate",
    operationalStatus: options?.operationalStatus ?? "candidate",
    provenance: "test_seed",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
  });

  const zoneSvd = await PickupZoneModel.create({
    zoneCode: "SVD-PZ1",
    stationId: svd._id,
    stationCode: "SVD",
    name: "SV Road Feeder Bay",
    location: { type: "Point", coordinates: [77.6453, 12.9862] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: options?.zoneCap ?? null,
    parkingPermissions: options?.parkingPermissions ?? null,
    reviewStatus: options?.reviewStatus ?? "candidate",
    operationalStatus: options?.operationalStatus ?? "candidate",
    provenance: "test_seed",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
  });

  // Seed fresh SIMULATED demand forecasts aligned to 5-min window
  const now = new Date();
  const originUtc = new Date(Math.floor(now.getTime() / (5 * 60_000)) * (5 * 60_000));
  const validUntilUtc = new Date(now.getTime() + 10 * 60_000);

  for (const [st, reqs, cat] of [
    [idn, 40.0, "surge"],
    [svd, 4.0, "low"],
  ] as const) {
    await DemandForecastModel.create({
      stationId: st._id,
      stationCode: st.stationCode,
      corridorId: "purple-indiranagar-whitefield",
      horizonMinutes: 15,
      originUtc,
      targetWindowEndUtc: new Date(originUtc.getTime() + 15 * 60_000),
      expectedRequests: reqs,
      lowerBound: Math.max(0, reqs - 3),
      upperBound: reqs + 3,
      unit: "expected_new_ride_requests",
      demandCategory: cat,
      dataMode: "SIMULATED",
      dataQualityStatus: "complete",
      modelVersion: "mp-simulated-test",
      algorithm: "hist_gbdt",
      datasetId: "test-sim",
      featureSchemaVersion: "1.0.0",
      sourceRefs: ["test"],
      explanationDrivers: ["Simulated test forecast"],
      intervalAvailable: true,
      computedAtUtc: now,
      validUntilUtc,
    });
  }

  return { idn, svd, zoneIdn, zoneSvd };
}

async function createApprovedDriverWithVehicle(
  idx: number,
  options?: { operatorId?: string | null; capacity?: number }
) {
  const password = "DriverStrong#2026!";
  const passwordHash = await hashPassword(password);
  const user = await UserModel.create({
    fullName: `Approved Driver ${idx}`,
    email: `driver${idx}@metropulse.test`,
    passwordHash,
    role: "driver",
    status: "active",
    emailVerified: true,
  });

  const driverProfile = await DriverProfileModel.create({
    userId: user._id,
    driverCategory: "auto_rickshaw",
    verificationStatus: "approved",
    operatorId: options?.operatorId ?? null,
    preferredStations: ["IDN"],
  });

  const vehicle = await VehicleModel.create({
    ownerUserId: user._id,
    assignedDriverId: driverProfile._id,
    operatorId: options?.operatorId ?? null,
    vehicleCategory: "auto_rickshaw",
    registrationNumber: `KA03TS${1000 + idx}`,
    seatingCapacity: options?.capacity ?? 3,
    verificationStatus: "approved",
    operationalStatus: "active",
  });

  driverProfile.activeVehicleId = vehicle._id;
  await driverProfile.save();

  const auth = await loginAs(user.email, password);
  return { user, driverProfile, vehicle, token: auth.token, password };
}

describe("Phase 6 Intelligent Driver Positioning, Supply Estimation & Anti-Herding", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("enforces driver & vehicle eligibility gates, seat caps, duplicate vehicle locks, and suspension cleanup", async () => {
    await seedCorridorStationsAndZones();
    const admin = await createSeededAdmin();
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");

    // Pending driver cannot go online
    const pendingHash = await hashPassword("PendingStrong#2026!");
    const pendingUser = await UserModel.create({
      fullName: "Pending Driver",
      email: "pending.drv@metropulse.test",
      passwordHash: pendingHash,
      role: "driver",
      status: "active",
      emailVerified: true,
    });
    await DriverProfileModel.create({
      userId: pendingUser._id,
      driverCategory: "auto_rickshaw",
      verificationStatus: "pending",
    });
    const pendingAuth = await loginAs(pendingUser.email, "PendingStrong#2026!");

    const pendRes = await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${pendingAuth.token}`)
      .send({ status: "available", declaredAvailableSeats: 2 });
    expect(pendRes.status).toBe(403);
    expect(pendRes.body.code).toBe("DRIVER_NOT_ELIGIBLE");

    // Approved driver checks
    const d1 = await createApprovedDriverWithVehicle(1, { capacity: 3 });

    // Seats > vehicle capacity rejected
    const overSeats = await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ status: "available", declaredAvailableSeats: 5 });
    expect(overSeats.status).toBe(400);
    expect(overSeats.body.code).toBe("SEATS_EXCEED_VEHICLE_CAPACITY");

    // Valid activation succeeds
    const okOnline = await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({
        status: "available",
        declaredAvailableSeats: 3,
        locationConsentGranted: true,
      });
    expect(okOnline.status).toBe(200);
    expect(okOnline.body.availability.status).toBe("available");

    // Duplicate concurrent vehicle usage by another driver blocked
    const u2 = await UserModel.create({
      fullName: "Second Driver",
      email: "driver2dup@metropulse.test",
      passwordHash: pendingHash,
      role: "driver",
      status: "active",
    });
    await DriverProfileModel.create({
      userId: u2._id,
      driverCategory: "auto_rickshaw",
      verificationStatus: "approved",
      activeVehicleId: d1.vehicle._id,
    });
    d1.vehicle.assignedDriverId = (await DriverProfileModel.findOne({ userId: u2._id }))!._id;
    await d1.vehicle.save();
    const d2Auth = await loginAs(u2.email, "PendingStrong#2026!");

    const dupVehRes = await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${d2Auth.token}`)
      .send({
        status: "available",
        declaredAvailableSeats: 2,
        selectedVehicleId: String(d1.vehicle._id),
      });
    expect(dupVehRes.status).toBe(409);
    expect(dupVehRes.body.code).toBe("VEHICLE_ALREADY_ACTIVE");

    // Submit manual station location then admin suspends driver profile -> state cleared
    const locRes = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "manual_fallback", manualStationCode: "IDN" });
    expect(locRes.status).toBe(200);
    expect(locRes.body.locationStatus.hasFreshLocation).toBe(true);

    const suspendRes = await request(app)
      .post(`/api/v1/admin/drivers/${d1.driverProfile._id}/review`)
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .send({ decision: "suspended", notes: "Test suspension cleanup" });
    expect(suspendRes.status).toBe(200);

    const availAfter = await DriverAvailabilityModel.findOne({ userId: d1.user._id });
    const locAfter = await DriverCurrentLocationModel.findOne({ userId: d1.user._id });
    expect(availAfter?.status).toBe("offline");
    expect(locAfter).toBeNull();
  });

  it("enforces location consent, Bengaluru bounds, spoofing detection, deletion, and passenger privacy", async () => {
    await seedCorridorStationsAndZones();
    const d1 = await createApprovedDriverWithVehicle(2);

    // Go online WITHOUT consent first
    await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ status: "available", declaredAvailableSeats: 3, locationConsentGranted: false })
      .expect(200);

    const noConsent = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "gps", lat: 12.9784, lng: 77.6387, accuracyMeters: 15 });
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.code).toBe("LOCATION_CONSENT_REQUIRED");

    // Grant consent
    await request(app)
      .patch("/api/v1/drivers/me/availability")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ locationConsentGranted: true })
      .expect(200);

    // Out of bounds coordinates rejected
    const oob = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "gps", lat: 19.076, lng: 72.8777, accuracyMeters: 20 });
    expect(oob.status).toBe(400);
    expect(oob.body.code).toBe("OUT_OF_CORRIDOR_BOUNDS");

    // Valid GPS at IDN (clientSequence: 1)
    const gpsOk = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "gps", lat: 12.97833, lng: 77.63866, accuracyMeters: 12, clientSequence: 1 });
    expect(gpsOk.status).toBe(200);
    expect(gpsOk.body.locationStatus.isUncertain).toBe(false);

    // Replayed sequence rejected
    const replay = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "gps", lat: 12.9784, lng: 77.6387, accuracyMeters: 12, clientSequence: 1 });
    expect(replay.status).toBe(409);

    // Implausible instant 15km teleport flagged uncertain & excluded from recommendations
    const jump = await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "gps", lat: 12.9873, lng: 77.75, accuracyMeters: 10, clientSequence: 2 });
    expect(jump.status).toBe(200);
    expect(jump.body.locationStatus.isUncertain).toBe(true);

    const recBlocked = await request(app)
      .post("/api/v1/positioning/me/recommendations/refresh?horizon=15")
      .set("Authorization", `Bearer ${d1.token}`);
    expect(recBlocked.status).toBe(422);
    expect(recBlocked.body.code).toBe("LOCATION_UNCERTAIN");

    // Recover cleanly with a fresh off-station GPS coordinate within IDN capture radius
    await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({ source: "manual_fallback", manualStationCode: "IDN", clientSequence: 3 })
      .expect(200);

    await request(app)
      .post("/api/v1/drivers/me/location")
      .set("Authorization", `Bearer ${d1.token}`)
      .send({
        source: "gps",
        lat: 12.979421,
        lng: 77.639512,
        accuracyMeters: 15,
        clientSequence: 4,
      })
      .expect(200);

    const pHash = await hashPassword("Passenger#2026!");
    const pax = await UserModel.create({
      fullName: "Passenger Tester",
      email: "pax@metropulse.test",
      passwordHash: pHash,
      role: "passenger",
      status: "active",
    });
    const paxAuth = await loginAs(pax.email, "Passenger#2026!");

    const supplyRes = await request(app)
      .get("/api/v1/positioning/corridors/purple-indiranagar-whitefield/supply?horizon=15")
      .set("Authorization", `Bearer ${paxAuth.token}`);
    expect(supplyRes.status).toBe(200);
    const idnSupply = supplyRes.body.stations.find((s: { stationCode: string }) => s.stationCode === "IDN");
    const svdSupply = supplyRes.body.stations.find((s: { stationCode: string }) => s.stationCode === "SVD");
    // Assigned to ONLY nearest station (IDN), never double-counted at SVD
    expect(idnSupply.presentVehicles).toBe(1);
    expect(idnSupply.presentSeats).toBe(3);
    expect(svdSupply.presentVehicles).toBe(0);
    // Passenger payload strictly omits individual driver IDs and exact private GPS coordinates
    const serialized = JSON.stringify(supplyRes.body);
    expect(serialized).not.toContain(String(d1.driverProfile._id));
    expect(serialized).not.toContain(String(d1.user._id));
    expect(serialized).not.toContain("12.979421");
    expect(serialized).not.toContain("77.639512");

    // Delete location & revoke consent clears DB record immediately
    const delRes = await request(app)
      .delete("/api/v1/drivers/me/location?revokeConsent=true")
      .set("Authorization", `Bearer ${d1.token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.locationStatus.hasFreshLocation).toBe(false);
    expect(delRes.body.availability.locationConsentGranted).toBe(false);
    expect(await DriverCurrentLocationModel.countDocuments({ userId: d1.user._id })).toBe(0);
  });

  it("prevents zone over-allocation under concurrent Promise.all acceptance and honors cooldown & arrival release", async () => {
    const admin = await createSeededAdmin();
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");
    await seedCorridorStationsAndZones({
      zoneCap: 2,
      reviewStatus: "field_verified",
      operationalStatus: "active",
      parkingPermissions: "Verified bay",
    });

    // Tune policy cooldown for verification consistency
    await request(app)
      .patch("/api/v1/admin/positioning/policies")
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .send({ cooldownSeconds: 480, reason: "Set explicit concurrency test cooldown" })
      .expect(200);

    // Prepare 5 eligible online drivers with fresh consent-backed IDN locations
    const drivers = [];
    for (let i = 1; i <= 5; i += 1) {
      const d = await createApprovedDriverWithVehicle(10 + i);
      await request(app)
        .patch("/api/v1/drivers/me/availability")
        .set("Authorization", `Bearer ${d.token}`)
        .send({ status: "available", declaredAvailableSeats: 3, locationConsentGranted: true })
        .expect(200);
      await request(app)
        .post("/api/v1/drivers/me/location")
        .set("Authorization", `Bearer ${d.token}`)
        .send({ source: "manual_fallback", manualStationCode: "IDN" })
        .expect(200);
      const recRes = await request(app)
        .post("/api/v1/positioning/me/recommendations/refresh?horizon=15")
        .set("Authorization", `Bearer ${d.token}`);
      expect(recRes.status).toBe(200);
      expect(recRes.body.recommendation.candidates[0].zoneCode).toBe("IDN-PZ1");
      drivers.push({ ...d, recId: recRes.body.recommendation._id as string });
    }

    // Fire 5 concurrent accept requests targeting IDN-PZ1 (capacity = 2)!
    const acceptResponses = await Promise.all(
      drivers.map((d) =>
        request(app)
          .post(`/api/v1/positioning/me/recommendations/${d.recId}/accept`)
          .set("Authorization", `Bearer ${d.token}`)
          .send({ stationCode: "IDN", zoneCode: "IDN-PZ1", idempotencyKey: `key-${d.recId}` })
      )
    );

    const successes = acceptResponses.filter((r) => r.status === 200);
    const rejections = acceptResponses.filter((r) => r.status === 409);
    expect(successes.length).toBe(2);
    expect(rejections.length).toBe(3);
    expect(rejections.every((r) => r.body.code === "ZONE_AT_CAPACITY")).toBe(true);

    const activeInZone = await PositioningCommitmentModel.countDocuments({
      zoneCode: "IDN-PZ1",
      active: true,
    });
    const counter = await ZoneAllocationCounterModel.findOne({ zoneCode: "IDN-PZ1" });
    expect(activeInZone).toBe(2);
    expect(counter?.activeCount).toBe(2);

    // Idempotency replay for winning driver succeeds cleanly without consuming a 3rd slot
    const winner = drivers.find((_, idx) => acceptResponses[idx].status === 200)!;
    const winnerAcceptBody = successes[0].body;
    const winnerToken =
      acceptResponses[0].status === 200
        ? drivers[0].token
        : winner.token;
    const replayRes = await request(app)
      .post(
        `/api/v1/positioning/me/recommendations/${
          winnerAcceptBody.commitment.recommendationId
        }/accept`
      )
      .set("Authorization", `Bearer ${winnerToken}`)
      .send({
        stationCode: "IDN",
        zoneCode: "IDN-PZ1",
        idempotencyKey: `key-${winnerAcceptBody.commitment.recommendationId}`,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);

    // Report arrival frees ZoneAllocationCounter slot while enforcing cooldown
    const arrivalRes = await request(app)
      .post(
        `/api/v1/positioning/me/commitments/${winnerAcceptBody.commitment._id}/arrival`
      )
      .set("Authorization", `Bearer ${winnerToken}`);
    expect(arrivalRes.status).toBe(200);
    expect(arrivalRes.body.commitment.status).toBe("arrived");

    const counterAfterArrival = await ZoneAllocationCounterModel.findOne({ zoneCode: "IDN-PZ1" });
    expect(counterAfterArrival?.activeCount).toBe(1);

    const immediateRefresh = await request(app)
      .post("/api/v1/positioning/me/recommendations/refresh?horizon=15")
      .set("Authorization", `Bearer ${winnerToken}`);
    expect(immediateRefresh.status).toBe(429);
    expect(immediateRefresh.body.code).toBe("COOLDOWN_ACTIVE");
  });

  it("enforces operator organization isolation, real operational lock, Phase 7 contract, and simulation invariants", async () => {
    await seedCorridorStationsAndZones();
    const admin = await createSeededAdmin();
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");

    const opHash = await hashPassword("Operator#2026!");
    const opUser1 = await UserModel.create({
      fullName: "Op One",
      email: "op1@metropulse.test",
      passwordHash: opHash,
      role: "operator",
      status: "active",
    });
    const opUser2 = await UserModel.create({
      fullName: "Op Two",
      email: "op2@metropulse.test",
      passwordHash: opHash,
      role: "operator",
      status: "active",
    });
    const op1 = await MobilityOperatorModel.create({
      organizationCode: "org-one",
      organizationName: "Org One Shuttles",
      ownerUserId: opUser1._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: opUser1.email,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    const op2 = await MobilityOperatorModel.create({
      organizationCode: "org-two",
      organizationName: "Org Two Shuttles",
      ownerUserId: opUser2._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: opUser2.email,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    await OperatorMembershipModel.create([
      {
        operatorId: op1._id,
        userId: opUser1._id,
        membershipRole: "owner",
        status: "active",
        acceptedAtUtc: new Date(),
      },
      {
        operatorId: op2._id,
        userId: opUser2._id,
        membershipRole: "owner",
        status: "active",
        acceptedAtUtc: new Date(),
      },
    ]);

    const op1Auth = await loginAs(opUser1.email, "Operator#2026!");

    // Own org succeeds
    const ownOverview = await request(app)
      .get(`/api/v1/operators/${op1._id}/positioning/overview`)
      .set("Authorization", `Bearer ${op1Auth.token}`);
    expect(ownOverview.status).toBe(200);
    expect(ownOverview.body.operator.id).toBe(String(op1._id));

    // Cross-org access denied
    const crossOverview = await request(app)
      .get(`/api/v1/operators/${op2._id}/positioning/overview`)
      .set("Authorization", `Bearer ${op1Auth.token}`);
    expect(crossOverview.status).toBe(403);

    // Admin cannot flip allowRealOperationalPositioning=true without real prerequisites
    const blockedRealPolicy = await request(app)
      .patch("/api/v1/admin/positioning/policies")
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .send({
        allowRealOperationalPositioning: true,
        reason: "Attempt illegal activation without field zones",
      });
    expect(blockedRealPolicy.status).toBe(409);
    expect(blockedRealPolicy.body.code).toBe("REAL_PREREQUISITES_UNMET");

    // Phase 7 contract check
    const contractRes = await request(app).get("/api/v1/positioning/phase7-contract");
    expect(contractRes.status).toBe(200);
    expect(contractRes.body.prohibitedPassengerFields).toContain("driverCurrentLocation.coordinates");

    // Deterministic simulation benchmark check
    const sim = runPositioningSimulationSuite(4206);
    const herding = sim.scenarios.find((s) => s.scenarioName === "crowded_station_herding")!;
    const realUnverified = sim.scenarios.find((s) => s.scenarioName === "unverified_zones_real_mode")!;
    expect(herding.baseline.overAllocatedZoneEvents).toBeGreaterThan(0);
    expect(herding.heuristic.overAllocatedZoneEvents).toBe(0);
    expect(realUnverified.heuristic.assignedDrivers).toBe(0);
  });
});
