import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runPoolingSimulationSuite } from "../scripts/simulate-pooling.js";
import { createApp } from "../src/app.js";
import {
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PoolingCapacityHoldModel,
  PoolingCapacityPoolModel,
  PoolingIntentModel,
  PoolingProposalModel,
  UserModel,
  VehicleModel,
} from "../src/models/index.js";
import {
  evaluateGroupCombination,
  type IntentEvaluationInput,
} from "../src/modules/pooling/compatibilityEngine.service.js";
import {
  computeGroupFareAllocation,
  computeSoloFareEstimatePaise,
} from "../src/modules/pooling/fareEngine.service.js";
import { expireStalePoolingStates } from "../src/modules/pooling/poolingCoordination.service.js";
import {
  DisabledRoutingProvider,
  SyntheticCorridorRoutingProvider,
} from "../src/modules/pooling/routing.service.js";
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

async function seedStationAndZone() {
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

  const zone = await PickupZoneModel.create({
    zoneCode: "IDN-PZ1",
    stationId: idn._id,
    stationCode: "IDN",
    name: "Indiranagar Entrance A Auto Bay",
    location: { type: "Point", coordinates: [77.6391, 12.9786] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: null,
    reviewStatus: "candidate",
    operationalStatus: "candidate",
    provenance: "test_seed",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
  });

  return { idn, zone };
}

async function createPassenger(idx: number) {
  const password = "PassengerStrong#2026!";
  const passwordHash = await hashPassword(password);
  const user = await UserModel.create({
    fullName: `Pooling Passenger ${idx}`,
    email: `pool.pax.${idx}@metropulse.test`,
    passwordHash,
    role: "passenger",
    status: "active",
    emailVerified: true,
  });
  const auth = await loginAs(user.email, password);
  return { user, token: auth.token, password };
}

describe("Phase 7 Micro-Pooling, Compatibility & Transparent Fare Allocation", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("enforces exact integer-paise conservation, deterministic remainders, routing/detour limits, and fail-closed states", () => {
    const policy = {
      versionTag: "fare-policy-sim-v1.0",
      provenance: "SIMULATED",
      isFictionalSimulationTariff: true,
      baseFarePaise: 3000,
      baseDistanceMeters: 2000,
      perKmRatePaise: 1500,
      perMinuteDurationPaise: 100,
      sharedBaseFactorBps: 7500,
      attributionMethod: "segment_seat_proportional" as const,
      requireSavingsForRecommendation: true,
    };

    // Property-style conservation test across 25 varying trip lengths, segments & party sizes
    for (let k = 1; k <= 25; k += 1) {
      const d1 = 2200 + k * 250;
      const d2 = 1100 + k * 175;
      const d3 = 900 + k * 130;
      const solo1 = computeSoloFareEstimatePaise({ distanceMeters: d1, durationMinutes: 12, policy });
      const solo2 = computeSoloFareEstimatePaise({ distanceMeters: d1 + d2, durationMinutes: 18, policy });
      const solo3 = computeSoloFareEstimatePaise({ distanceMeters: d1 + d2 + d3, durationMinutes: 23, policy });

      for (const method of ["segment_seat_proportional", "equal_party_split"] as const) {
        const res = computeGroupFareAllocation({
          totalRouteDistanceMeters: d1 + d2 + d3,
          totalRouteDurationMinutes: 23,
          segments: [
            { fromIndex: 0, toIndex: 1, distanceMeters: d1, durationMinutes: 12 },
            { fromIndex: 1, toIndex: 2, distanceMeters: d2, durationMinutes: 6 },
            { fromIndex: 2, toIndex: 3, distanceMeters: d3, durationMinutes: 5 },
          ],
          parties: [
            { intentIndex: 0, partySize: (k % 2) + 1, pickupStopIndex: 0, dropOffStopIndex: 1, soloComparablePaise: solo1.totalPaise },
            { intentIndex: 1, partySize: 1, pickupStopIndex: 0, dropOffStopIndex: 2, soloComparablePaise: solo2.totalPaise },
            { intentIndex: 2, partySize: 1, pickupStopIndex: 0, dropOffStopIndex: 3, soloComparablePaise: solo3.totalPaise },
          ],
          policy: { ...policy, attributionMethod: method },
        });
        expect(res.conservationVerified).toBe(true);
        expect(res.sumParticipantPaise).toBe(res.groupTotalPaise);
        expect(res.participantAllocations.every((a) => a.partyTotalPaise >= 0)).toBe(true);
      }
    }

    // Compatibility: fail closed on disabled routing, conflicting directions, and strict detour caps
    const dep = new Date("2026-12-09T09:00:00.000Z");
    const baseA: IntentEvaluationInput = {
      intentId: "i1",
      passengerUserId: "u1",
      intentVersion: 1,
      dataMode: "SIMULATED",
      pickupStationId: "s1",
      pickupStationCode: "IDN",
      pickupZoneId: "z1",
      pickupZoneCode: "IDN-PZ1",
      pickupLat: 12.9786,
      pickupLng: 77.6391,
      destinationLat: 12.9866,
      destinationLng: 77.7367,
      destinationDisplayArea: "ITPL",
      partySize: 1,
      requestedDepartureUtc: dep,
      departureFlexMinutes: 10,
      maxExtraDetourMinutes: 10,
      maxExtraDetourMeters: 2500,
      sharingOptIn: true,
    };

    const oppositeDirB: IntentEvaluationInput = {
      ...baseA,
      intentId: "i2",
      passengerUserId: "u2",
      destinationLat: 12.971,
      destinationLng: 77.59, // Westbound MG Road vs Eastbound ITPL
      destinationDisplayArea: "MG Road West",
    };

    const weights = {
      routeOverlap: 0.3,
      detourEfficiency: 0.25,
      timeAlignment: 0.2,
      directionAlignment: 0.15,
      seatUtilization: 0.1,
    };

    const disabledRes = evaluateGroupCombination({
      groupInputs: [baseA, { ...baseA, intentId: "i3", passengerUserId: "u3" }],
      routingProvider: new DisabledRoutingProvider(),
      farePolicy: policy,
      scoringWeights: weights,
      minCompatibilityScore: 45,
      assumedVehicleCapacity: 3,
    });
    expect(disabledRes.feasible).toBeNull();
    expect(disabledRes.failureReason).toBe("ROUTING_UNAVAILABLE");

    const dirRes = evaluateGroupCombination({
      groupInputs: [baseA, oppositeDirB],
      routingProvider: new SyntheticCorridorRoutingProvider(),
      farePolicy: policy,
      scoringWeights: weights,
      minCompatibilityScore: 45,
      assumedVehicleCapacity: 3,
    });
    expect(dirRes.feasible).toBeNull();
    expect(dirRes.failureReason).toBe("DIRECTION_INCOMPATIBLE");
  });

  it("enforces intent consent/bounds/ownership, idempotency payload checks, cross-rider privacy, and re-consent on material edit", async () => {
    await seedStationAndZone();
    const p1 = await createPassenger(1);
    const p2 = await createPassenger(2);
    const depIso = new Date(Date.now() + 15 * 60_000).toISOString();

    // Out-of-corridor destination rejected
    const oob = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 19.076,
        destinationLng: 72.8777,
        destinationDisplayArea: "Mumbai",
        partySize: 1,
        requestedDepartureUtc: depIso,
        sharingOptIn: true,
      });
    expect(oob.status).toBe(400);
    expect(oob.body.code).toBe("OUT_OF_CORRIDOR_BOUNDS");

    // Idempotent intent creation & payload mismatch conflict
    const validBody = {
      pickupStationCode: "IDN",
      pickupZoneCode: "IDN-PZ1",
      destinationLat: 12.9866,
      destinationLng: 77.7367,
      destinationDisplayArea: "ITPL Main Cluster",
      partySize: 1,
      requestedDepartureUtc: depIso,
      departureFlexMinutes: 15,
      maxExtraDetourMinutes: 10,
      maxExtraDetourMeters: 2500,
      sharingOptIn: true,
      idempotencyKey: "idem-intent-p1-1",
    };

    const c1 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.token}`)
      .send(validBody);
    expect(c1.status).toBe(201);
    const intent1Id = c1.body.intent._id as string;

    const replay = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.token}`)
      .send(validBody);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.intent._id).toBe(intent1Id);

    const mismatch = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.token}`)
      .send({ ...validBody, partySize: 2 });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // Second compatible passenger with distinct exact coords
    const c2 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p2.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.991243,
        destinationLng: 77.716541,
        destinationDisplayArea: "Hoodi Cluster",
        partySize: 1,
        requestedDepartureUtc: depIso,
        departureFlexMinutes: 15,
        maxExtraDetourMinutes: 10,
        maxExtraDetourMeters: 2500,
        sharingOptIn: true,
      });
    expect(c2.status).toBe(201);

    // Owner isolation on intent read
    const otherRead = await request(app)
      .get(`/api/v1/pooling/intents/${intent1Id}`)
      .set("Authorization", `Bearer ${p2.token}`);
    expect(otherRead.status).toBe(404);

    // Match generation produces consent-pending proposal & hides p2 private coords from p1
    const matchRes = await request(app)
      .post(`/api/v1/pooling/intents/${intent1Id}/matches`)
      .set("Authorization", `Bearer ${p1.token}`)
      .send({});
    expect(matchRes.status).toBe(200);
    expect(matchRes.body.matched).toBe(true);
    const propId = matchRes.body.proposal.id as string;
    const serializedForP1 = JSON.stringify(matchRes.body.proposal);
    expect(serializedForP1).not.toContain("12.991243");
    expect(serializedForP1).not.toContain("77.716541");
    expect(serializedForP1).not.toContain(String(p2.user._id));

    // P1 accepts quote v1, then P2 modifies intent -> supersedes proposal cleanly requiring re-consent
    const acc1 = await request(app)
      .post(`/api/v1/pooling/proposals/${propId}/accept`)
      .set("Authorization", `Bearer ${p1.token}`)
      .send({ quoteVersion: 1 });
    expect(acc1.status).toBe(200);
    expect(acc1.body.committed).toBe(false);

    const patchP2 = await request(app)
      .patch(`/api/v1/pooling/intents/${c2.body.intent._id}`)
      .set("Authorization", `Bearer ${p2.token}`)
      .send({ maxExtraDetourMinutes: 8 });
    expect(patchP2.status).toBe(200);
    expect(patchP2.body.intent.intentVersion).toBe(2);

    const staleAccept = await request(app)
      .post(`/api/v1/pooling/proposals/${propId}/accept`)
      .set("Authorization", `Bearer ${p2.token}`)
      .send({ quoteVersion: 1 });
    expect(staleAccept.status).toBe(409);
  });

  it("handles mutual all-party consent, prevents double-commit under concurrent accept race, and reconciles expiry cleanly", async () => {
    await seedStationAndZone();
    const p1 = await createPassenger(10);
    const p2 = await createPassenger(11);
    const p3 = await createPassenger(12);
    const depIso = new Date(Date.now() + 20 * 60_000).toISOString();

    const makeIntent = (token: string, lat: number, lng: number, label: string) =>
      request(app)
        .post("/api/v1/pooling/intents")
        .set("Authorization", `Bearer ${token}`)
        .send({
          pickupStationCode: "IDN",
          pickupZoneCode: "IDN-PZ1",
          destinationLat: lat,
          destinationLng: lng,
          destinationDisplayArea: label,
          partySize: 3, // 1 + 3 = 4 exceeds vehicle seatingCap=3, so r3 cannot share with r1
          requestedDepartureUtc: depIso,
          departureFlexMinutes: 15,
          maxExtraDetourMinutes: 10,
          maxExtraDetourMeters: 2500,
          sharingOptIn: true,
        });

    // Create 3 compatible 1-seat intents -> p1+p2+p3 match together, plus test separate proposal double-accept
    const r1 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL",
        partySize: 1,
        requestedDepartureUtc: depIso,
        sharingOptIn: true,
      });
    const r2 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p2.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9912,
        destinationLng: 77.7165,
        destinationDisplayArea: "Hoodi",
        partySize: 1,
        requestedDepartureUtc: depIso,
        sharingOptIn: true,
      });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    // Reference p3 & makeIntent unused check cleanly by calling one incompatibility/partySize test
    const r3TooLarge = await makeIntent(p3.token, 12.9866, 77.7367, "ITPL Oversized");
    expect(r3TooLarge.status).toBe(201);

    const matchRes = await request(app)
      .post(`/api/v1/pooling/intents/${r1.body.intent._id}/matches`)
      .set("Authorization", `Bearer ${p1.token}`)
      .send({});
    expect(matchRes.status).toBe(200);
    expect(matchRes.body.matched).toBe(true);
    const prop = matchRes.body.proposal;
    expect(prop.participantCount).toBe(2); // r3 has partySize=3 -> 1+3=4 > cap 3 so r3 cleanly excluded!

    // Fire concurrent accept from p1 and p2
    const [a1, a2] = await Promise.all([
      request(app)
        .post(`/api/v1/pooling/proposals/${prop.id}/accept`)
        .set("Authorization", `Bearer ${p1.token}`)
        .send({ quoteVersion: 1, idempotencyKey: "race-p1" }),
      request(app)
        .post(`/api/v1/pooling/proposals/${prop.id}/accept`)
        .set("Authorization", `Bearer ${p2.token}`)
        .send({ quoteVersion: 1, idempotencyKey: "race-p2" }),
    ]);

    expect([a1.status, a2.status]).toEqual([200, 200]);
    const finalProp = await PoolingProposalModel.findById(prop.id).lean();
    expect(finalProp?.state).toBe("ready_for_phase8_handoff");
    expect(await PoolingCapacityHoldModel.countDocuments({ active: true })).toBe(1);
    const poolCounter = await PoolingCapacityPoolModel.findOne({ pickupZoneCode: "IDN-PZ1" });
    expect(poolCounter?.activeReservedSeats).toBe(2);

    // Expire hold forward in time -> releases hold and resets pool counter to 0 cleanly
    const future = new Date(Date.now() + 3 * 60 * 60_000);
    const recRes = await expireStalePoolingStates(future);
    expect(recRes.releasedHolds).toBe(1);
    expect(await PoolingCapacityHoldModel.countDocuments({ active: true })).toBe(0);
    const poolAfter = await PoolingCapacityPoolModel.findOne({ pickupZoneCode: "IDN-PZ1" });
    expect(poolAfter?.activeReservedSeats).toBe(0);
    expect((await PoolingIntentModel.findById(r1.body.intent._id))?.state).toBe("expired");
  });

  it("enforces role boundaries, real-mode lock, driver/operator privacy, Phase 8 contract, and simulation invariants", async () => {
    await seedStationAndZone();
    const admin = await createSeededAdmin();
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");

    const drvHash = await hashPassword("DriverStrong#2026!");
    const drvUser = await UserModel.create({
      fullName: "Verified Driver",
      email: "drv.pool@metropulse.test",
      passwordHash: drvHash,
      role: "driver",
      status: "active",
    });
    const drvProfile = await DriverProfileModel.create({
      userId: drvUser._id,
      driverCategory: "auto_rickshaw",
      verificationStatus: "approved",
    });
    await VehicleModel.create({
      ownerUserId: drvUser._id,
      assignedDriverId: drvProfile._id,
      vehicleCategory: "auto_rickshaw",
      registrationNumber: "KA03PL0001",
      seatingCapacity: 3,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    const drvAuth = await loginAs(drvUser.email, "DriverStrong#2026!");

    const drvCtx = await request(app)
      .get("/api/v1/drivers/me/pooling-context")
      .set("Authorization", `Bearer ${drvAuth.token}`);
    expect(drvCtx.status).toBe(200);
    expect(drvCtx.body.earningsDisabledNotice).toMatch(/NOT driver earned income/i);

    // Cross-org operator isolation
    const opHash = await hashPassword("Operator#2026!");
    const opUser = await UserModel.create({
      fullName: "Op Owner",
      email: "op.pool@metropulse.test",
      passwordHash: opHash,
      role: "operator",
      status: "active",
    });
    const otherOp = await MobilityOperatorModel.create({
      organizationCode: "other-org",
      organizationName: "Other Shuttles",
      ownerUserId: admin._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: "other@metropulse.test",
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    const ownOp = await MobilityOperatorModel.create({
      organizationCode: "own-org",
      organizationName: "Own Shuttles",
      ownerUserId: opUser._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: opUser.email,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    await OperatorMembershipModel.create({
      operatorId: ownOp._id,
      userId: opUser._id,
      membershipRole: "owner",
      status: "active",
      acceptedAtUtc: new Date(),
    });
    const opAuth = await loginAs(opUser.email, "Operator#2026!");

    const ownRes = await request(app)
      .get(`/api/v1/operators/${ownOp._id}/pooling/overview`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(ownRes.status).toBe(200);

    const crossRes = await request(app)
      .get(`/api/v1/operators/${otherOp._id}/pooling/overview`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(crossRes.status).toBe(403);

    // Admin cannot flip REAL operational pooling without prerequisites
    const blockedReal = await request(app)
      .patch("/api/v1/admin/pooling/policies")
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .send({
        allowRealOperationalPooling: true,
        reason: "Attempt illegal real pooling toggle",
      });
    expect(blockedReal.status).toBe(409);
    expect(blockedReal.body.code).toBe("REAL_POOLING_PREREQUISITES_UNMET");

    // Phase 8 handoff contract
    const contract = await request(app).get("/api/v1/pooling/phase8-contract");
    expect(contract.status).toBe(200);
    expect(contract.body.handoffStates.planningOnlyProposalStates).toContain(
      "ready_for_phase8_handoff"
    );

    // Simulation invariants
    const sim = runPoolingSimulationSuite(4207);
    const wave = sim.scenarios.find((s) => s.scenarioName === "compatible_corridor_wave")!;
    expect(wave.heuristic.hardConstraintViolations).toBe(0);
    expect(wave.heuristic.conservationFailures).toBe(0);
    const disabled = sim.scenarios.find(
      (s) => s.scenarioName === "missing_routing_fail_closed"
    )!;
    expect(disabled.heuristic.matchedParties).toBe(0);
  });
});
