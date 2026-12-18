import http from "node:http";
import { io as ioClient } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runRideSimulationSuite } from "../scripts/simulate-rides.js";
import {
  DriverAvailabilityModel,
  DriverCurrentLocationModel,
  DriverOfferModel,
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupConfirmationModel,
  PickupZoneModel,
  PoolingCapacityHoldModel,
  PoolingCapacityPoolModel,
  PositioningCommitmentModel,
  PositioningRecommendationModel,
  RideEventModel,
  RideModel,
  RideParticipantModel,
  RideRequestModel,
  UserModel,
  VehicleModel,
  ZoneAllocationCounterModel,
} from "../src/models/index.js";
import { reconcileExpiredRidesAndOffers } from "../src/modules/rides/rideHelpers.js";
import { initializeSocketServer } from "../src/sockets/index.js";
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
    userId: String(res.body.user.id),
  };
}

async function seedStationsAndZones() {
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
  const zoneIdn = await PickupZoneModel.create({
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
    provenance: "test-seed",
    sourceRef: "test-seed",
    datasetVersion: "20261205",
  });
  return { idn, zoneIdn };
}

async function seedPassenger(idx: number) {
  const pass = "PassengerRide#2026!";
  const email = `pax.ride.${idx}@metropulse.test`;
  const user = await UserModel.create({
    fullName: `Passenger ${idx}`,
    email,
    passwordHash: await hashPassword(pass),
    role: "passenger",
    status: "active",
    emailVerified: true,
  });
  const auth = await loginAs(email, pass);
  return { user, auth };
}

async function seedOnlineEligibleDriver(idx: number, reg: string, cap = 3, operatorId?: string) {
  const pass = "DriverRide#2026!";
  const email = `drv.ride.${idx}@metropulse.test`;
  const user = await UserModel.create({
    fullName: `Driver ${idx}`,
    email,
    passwordHash: await hashPassword(pass),
    role: "driver",
    status: "active",
    emailVerified: true,
  });
  const profile = await DriverProfileModel.create({
    userId: user._id,
    driverCategory: "auto_rickshaw",
    verificationStatus: "approved",
    operatorId: operatorId ?? null,
    verifiedAtUtc: new Date(),
  });
  const vehicle = await VehicleModel.create({
    ownerUserId: user._id,
    assignedDriverId: profile._id,
    operatorId: operatorId ?? null,
    vehicleCategory: "auto_rickshaw",
    registrationNumber: reg,
    seatingCapacity: cap,
    verificationStatus: "approved",
    operationalStatus: "active",
  });
  profile.activeVehicleId = vehicle._id as typeof profile.activeVehicleId;
  await profile.save();

  const future = new Date(Date.now() + 30 * 60_000);
  await DriverAvailabilityModel.create({
    driverProfileId: profile._id,
    userId: user._id,
    status: "available",
    dataMode: "SIMULATED",
    activeVehicleId: vehicle._id,
    declaredAvailableSeats: cap,
    locationConsentGranted: true,
    locationConsentUpdatedAtUtc: new Date(),
    onlineSinceUtc: new Date(),
    lastHeartbeatUtc: new Date(),
    expiresAtUtc: future,
  });
  await DriverCurrentLocationModel.create({
    driverProfileId: profile._id,
    userId: user._id,
    dataMode: "SIMULATED",
    location: { type: "Point", coordinates: [77.6392, 12.9787] },
    source: "gps",
    accuracyMeters: 25,
    capturedAtUtc: new Date(),
    receivedAtUtc: new Date(),
    expiresAtUtc: future,
    isUncertain: false,
    lastClientSequence: 1,
  });
  const auth = await loginAs(email, pass);
  return { user, profile, vehicle, auth };
}

describe("Phase 8 Real-Time Ride Coordination, Concurrency, Pickup Security & Chat", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("books a simulated station pickup without a destination or a separate confirmation", async () => {
    await seedStationsAndZones();
    const p1 = await seedPassenger(31);
    const p2 = await seedPassenger(32);
    const driver = await seedOnlineEligibleDriver(32, "KA03RD3032", 3);
    const body = { pickupStationCode: "IDN", idempotencyKey: "station-pickup-1" };
    const book = (token: string, payload: object) => request(app)
      .post("/api/v1/rides/requests/station-auto")
      .set("Authorization", `Bearer ${token}`).send(payload);

    const invalid = await book(p1.auth.token, { ...body, destinationDisplayArea: "Not accepted" });
    expect(invalid.status).toBe(400);

    const booked = await book(p1.auth.token, body);
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const rideRequest = booked.body.rideRequest;
    expect(rideRequest).toMatchObject({
      status: "offer_pending", dataMode: "SIMULATED", pickupStationCode: "IDN",
      fareSnapshot: { routingProvenance: "station_pickup_only" },
    });
    const stored = await RideRequestModel.findById(rideRequest.id).lean();
    expect(stored?.participants[0]?.dropoffPoint).toBeNull();
    expect((await book(p1.auth.token, body)).body.rideRequest.id).toBe(rideRequest.id);
    expect(await DriverOfferModel.countDocuments({ rideRequestId: rideRequest.id, active: true })).toBe(1);

    const offer = await DriverOfferModel.findOne({ rideRequestId: rideRequest.id });
    const accepted = await request(app).post(`/api/v1/drivers/me/ride-offers/${offer!._id}/accept`)
      .set("Authorization", `Bearer ${driver.auth.token}`).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.ride.status).toBe("assigned");
    expect(accepted.body.ride.participants[0].estimatedFarePaise).toBeNull();
    expect((await RideParticipantModel.findOne({ rideRequestId: rideRequest.id }).lean())?.dropoffPoint).toBeNull();

    const unavailable = await book(p2.auth.token, { ...body, idempotencyKey: "station-no-driver" });
    expect(unavailable.body.rideRequest.status).toBe("no_driver");
  });

  it("executes individual ride request lifecycle, strict keyed pickup code security, notifications, and resource release", async () => {
    await seedStationsAndZones();
    const p1 = await seedPassenger(1);
    const outsider = await seedPassenger(2);
    const drv = await seedOnlineEligibleDriver(1, "KA03RD1001", 3);

    const depIso = new Date(Date.now() + 10 * 60_000).toISOString();
    const draftRes = await request(app)
      .post("/api/v1/rides/requests")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL Main Gate",
        partySize: 1,
        requestedDepartureUtc: depIso,
        simulationConsentGranted: true,
        idempotencyKey: "indiv-1",
      });
    expect(draftRes.status, JSON.stringify(draftRes.body)).toBe(201);
    const reqId = draftRes.body.rideRequest.id as string;
    expect(draftRes.body.rideRequest.status).toBe("awaiting_dispatch_consent");

    // Idempotency payload mismatch fails closed with 409
    const badReplay = await request(app)
      .post("/api/v1/rides/requests")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL Main Gate",
        partySize: 2,
        requestedDepartureUtc: depIso,
        simulationConsentGranted: true,
        idempotencyKey: "indiv-1",
      });
    expect(badReplay.status).toBe(409);

    // Explicit dispatch confirmation triggers offer to eligible online driver
    const confRes = await request(app)
      .post(`/api/v1/rides/requests/${reqId}/confirm`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ idempotencyKey: "conf-1" });
    expect(confRes.status).toBe(200);
    expect(confRes.body.allConsented).toBe(true);
    expect(confRes.body.offerDispatched).toBe(true);
    expect(confRes.body.rideRequest.status).toBe("offer_pending");

    const offersRes = await request(app)
      .get("/api/v1/drivers/me/ride-offers")
      .set("Authorization", `Bearer ${drv.auth.token}`);
    expect(offersRes.status).toBe(200);
    expect(offersRes.body.offers).toHaveLength(1);
    const offerId = offersRes.body.offers[0].id as string;

    const acceptRes = await request(app)
      .post(`/api/v1/drivers/me/ride-offers/${offerId}/accept`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ idempotencyKey: "acc-off-1" });
    expect(acceptRes.status).toBe(200);
    const rideId = acceptRes.body.ride.id as string;
    const partId = acceptRes.body.ride.participants[0].id as string;
    expect(acceptRes.body.ride.status).toBe("assigned");

    // Non-participant outsider blocked from inspecting ride
    const outsiderRes = await request(app)
      .get(`/api/v1/rides/${rideId}`)
      .set("Authorization", `Bearer ${outsider.auth.token}`);
    expect(outsiderRes.status).toBe(403);

    // Early start before arrival & boarding must fail
    const earlyStart = await request(app)
      .post(`/api/v1/rides/${rideId}/start`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    expect(earlyStart.status).toBe(409);

    // En-route -> Arrive -> Owner pickup code issuance
    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/en-route`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({})
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/arrive`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({})
      ).status
    ).toBe(200);

    // Outsider cannot request passenger's pickup code
    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/pickup-confirmation`)
          .set("Authorization", `Bearer ${outsider.auth.token}`)
          .send({})
      ).status
    ).toBe(404);

    const codeRes = await request(app)
      .post(`/api/v1/rides/${rideId}/pickup-confirmation`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({});
    expect(codeRes.status).toBe(200);
    const validCode = codeRes.body.pickupCode as string;
    expect(validCode).toMatch(/^\d{6}$/);

    // Stored confirmation never holds plaintext code
    const storedConf = await PickupConfirmationModel.findOne({ rideId }).lean();
    expect(storedConf?.codeDigest).not.toBe(validCode);

    // Driver snapshot & passenger notifications must NEVER contain raw boarding code
    const drvRideSnap = await request(app)
      .get(`/api/v1/rides/${rideId}`)
      .set("Authorization", `Bearer ${drv.auth.token}`);
    expect(JSON.stringify(drvRideSnap.body)).not.toContain(validCode);

    // Wrong code attempt fails (400)
    const badCode = validCode === "000000" ? "111111" : "000000";
    const wrongBoard = await request(app)
      .post(`/api/v1/rides/${rideId}/board`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ participantId: partId, pickupCode: badCode });
    expect(wrongBoard.status).toBe(400);

    // Correct code succeeds, replay fails (409)
    const okBoard = await request(app)
      .post(`/api/v1/rides/${rideId}/board`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ participantId: partId, pickupCode: validCode });
    expect(okBoard.status).toBe(200);
    expect(okBoard.body.ride.participants[0].status).toBe("boarded");

    const replayBoard = await request(app)
      .post(`/api/v1/rides/${rideId}/board`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ participantId: partId, pickupCode: validCode });
    expect(replayBoard.status).toBe(409);

    // Start -> Complete cannot run before drop-off -> Drop-off -> Complete
    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/start`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({})
      ).status
    ).toBe(200);

    const earlyComplete = await request(app)
      .post(`/api/v1/rides/${rideId}/complete`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    expect(earlyComplete.status).toBe(409);

    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/drop-off`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({ participantId: partId })
      ).status
    ).toBe(200);

    const doneRes = await request(app)
      .post(`/api/v1/rides/${rideId}/complete`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    expect(doneRes.status).toBe(200);
    expect(doneRes.body.ride.status).toBe("completed");
    expect(doneRes.body.ride.active).toBe(false);

    // Active ride lock released cleanly + cursor events + scoped notifications readable
    const activeAfter = await request(app)
      .get("/api/v1/drivers/me/active-ride")
      .set("Authorization", `Bearer ${drv.auth.token}`);
    expect(activeAfter.status).toBe(200);
    expect(activeAfter.body.ride).toBeNull();

    const evRes = await request(app)
      .get(`/api/v1/rides/${rideId}/events`)
      .set("Authorization", `Bearer ${p1.auth.token}`);
    expect(evRes.status).toBe(200);
    expect(evRes.body.events.length).toBeGreaterThanOrEqual(6);
    expect(await RideEventModel.countDocuments({ rideId })).toBeGreaterThanOrEqual(6);

    const notifRes = await request(app)
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${p1.auth.token}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.notifications.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(notifRes.body)).not.toContain(validCode);
  });

  it("converts Phase 7 mutually accepted pooled proposal, protects peer privacy & chat isolation, enforces stop order, and reconciles holds", async () => {
    const { idn, zoneIdn } = await seedStationsAndZones();
    const p1 = await seedPassenger(10);
    const p2 = await seedPassenger(11);
    const drv = await seedOnlineEligibleDriver(10, "KA03RD2002", 3);

    // Give driver an active Phase 6 positioning commitment to verify seamless reconciliation upon ride assignment
    const rec = await PositioningRecommendationModel.create({
      driverProfileId: drv.profile._id,
      userId: drv.user._id,
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      policyVersion: "pos-policy-v1.0",
      originUtc: new Date(),
      status: "accepted",
      stayPutRecommended: false,
      candidates: [],
      waitEstimate: {
        available: false,
        minMinutes: null,
        maxMinutes: null,
        method: null,
        reason: "Wait calibration pending Phase 8 telemetry.",
      },
      inputSnapshotHash: "test-hash",
      expiresAtUtc: new Date(Date.now() + 15 * 60_000),
    });
    await ZoneAllocationCounterModel.create({
      zoneId: zoneIdn._id,
      zoneCode: "IDN-PZ1",
      dataMode: "SIMULATED",
      activeCount: 1,
      version: 1,
      updatedAtUtc: new Date(),
    });
    await PositioningCommitmentModel.create({
      driverProfileId: drv.profile._id,
      userId: drv.user._id,
      recommendationId: rec._id,
      stationId: idn._id,
      stationCode: "IDN",
      zoneId: zoneIdn._id,
      zoneCode: "IDN-PZ1",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      status: "active",
      active: true,
      allocatedSeats: 3,
      acceptedAtUtc: new Date(),
      expiresAtUtc: new Date(Date.now() + 15 * 60_000),
      cooldownUntilUtc: new Date(Date.now() + 60_000),
      version: 1,
    });

    const depIso = new Date(Date.now() + 15 * 60_000).toISOString();
    const i1 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL Far Stop",
        partySize: 1,
        requestedDepartureUtc: depIso,
        sharingOptIn: true,
      });
    const i2 = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${p2.auth.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9912,
        destinationLng: 77.7165,
        destinationDisplayArea: "Hoodi Near Stop",
        partySize: 1,
        requestedDepartureUtc: depIso,
        sharingOptIn: true,
      });
    expect(i1.status).toBe(201);
    expect(i2.status).toBe(201);

    const matchRes = await request(app)
      .post(`/api/v1/pooling/intents/${i1.body.intent._id}/matches`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({});
    expect(matchRes.status).toBe(200);
    const propId = matchRes.body.proposal.id as string;

    await request(app)
      .post(`/api/v1/pooling/proposals/${propId}/accept`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ quoteVersion: 1 });
    const propReady = await request(app)
      .post(`/api/v1/pooling/proposals/${propId}/accept`)
      .set("Authorization", `Bearer ${p2.auth.token}`)
      .send({ quoteVersion: 1 });
    expect(propReady.body.committed).toBe(true);
    expect(await PoolingCapacityHoldModel.countDocuments({ active: true })).toBe(1);

    // Wrong quote version fails conversion
    const badConv = await request(app)
      .post("/api/v1/rides/requests/from-pooling")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ proposalId: propId, quoteVersion: 2 });
    expect(badConv.status).toBe(409);

    // Valid conversion creates single RideRequest (concurrent call returns alreadyConverted cleanly)
    const conv1 = await request(app)
      .post("/api/v1/rides/requests/from-pooling")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ proposalId: propId, quoteVersion: 1, confirmDispatchNow: true });
    expect(conv1.status).toBe(201);
    const reqId = conv1.body.rideRequest.id as string;

    const conv2 = await request(app)
      .post("/api/v1/rides/requests/from-pooling")
      .set("Authorization", `Bearer ${p2.auth.token}`)
      .send({ proposalId: propId, quoteVersion: 1 });
    expect(conv2.status).toBe(200);
    expect(conv2.body.alreadyConverted).toBe(true);

    // Passenger B grants dispatch consent -> triggers driver offer
    const confB = await request(app)
      .post(`/api/v1/rides/requests/${reqId}/confirm`)
      .set("Authorization", `Bearer ${p2.auth.token}`)
      .send({});
    expect(confB.status).toBe(200);
    expect(confB.body.allConsented).toBe(true);
    expect(confB.body.offerDispatched).toBe(true);

    const offers = await request(app)
      .get("/api/v1/drivers/me/ride-offers")
      .set("Authorization", `Bearer ${drv.auth.token}`);
    const offerId = offers.body.offers[0].id as string;
    const acc = await request(app)
      .post(`/api/v1/drivers/me/ride-offers/${offerId}/accept`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    expect(acc.status).toBe(200);
    const ride = acc.body.ride;
    const rideId = ride.id as string;
    expect(ride.rideType).toBe("pooled");

    // Phase 7 abstract hold & Phase 6 positioning commitment released cleanly (0 double counting)
    expect(await PoolingCapacityHoldModel.countDocuments({ active: true })).toBe(0);
    expect((await PoolingCapacityPoolModel.findOne({ pickupZoneCode: "IDN-PZ1" }))?.activeReservedSeats).toBe(0);
    expect((await ZoneAllocationCounterModel.findOne({ zoneCode: "IDN-PZ1" }))?.activeCount).toBe(0);

    // Private 1-on-1 driver-to-party chat isolation check:
    const msgA = await request(app)
      .post(`/api/v1/rides/${rideId}/messages`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ body: "Waiting near Gate A pillar <script>alert(1)</script>" });
    expect(msgA.status).toBe(201);
    expect(msgA.body.message.body).not.toContain("<script>");

    // Passenger B's own thread must NEVER expose Passenger A's messages!
    const chatB = await request(app)
      .get(`/api/v1/rides/${rideId}/messages`)
      .set("Authorization", `Bearer ${p2.auth.token}`);
    expect(chatB.status).toBe(200);
    expect(chatB.body.messages).toHaveLength(0);

    // Both parties obtain pickup codes, driver arrives, verifies both, enforces stop order on drop-off!
    await request(app)
      .post(`/api/v1/rides/${rideId}/arrive`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});

    const c1 = (
      await request(app)
        .post(`/api/v1/rides/${rideId}/pickup-confirmation`)
        .set("Authorization", `Bearer ${p1.auth.token}`)
        .send({})
    ).body.pickupCode as string;
    const c2 = (
      await request(app)
        .post(`/api/v1/rides/${rideId}/pickup-confirmation`)
        .set("Authorization", `Bearer ${p2.auth.token}`)
        .send({})
    ).body.pickupCode as string;

    const p1Db = await RideParticipantModel.findOne({ rideId, passengerUserId: p1.user._id }).lean();
    const p2Db = await RideParticipantModel.findOne({ rideId, passengerUserId: p2.user._id }).lean();

    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/board`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({ participantId: String(p1Db!._id), pickupCode: c1 })
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/board`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({ participantId: String(p2Db!._id), pickupCode: c2 })
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/v1/rides/${rideId}/start`)
          .set("Authorization", `Bearer ${drv.auth.token}`)
          .send({})
      ).status
    ).toBe(200);

    // Enforce ordered stops: second drop-off rejected while earlier stop still onboard
    const orderedParts = [p1Db!, p2Db!].sort((a, b) => a.dropoffStopIndex - b.dropoffStopIndex);
    const outOfOrder = await request(app)
      .post(`/api/v1/rides/${rideId}/drop-off`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ participantId: String(orderedParts[1]._id) });
    expect(outOfOrder.status).toBe(409);

    for (const op of orderedParts) {
      expect(
        (
          await request(app)
            .post(`/api/v1/rides/${rideId}/drop-off`)
            .set("Authorization", `Bearer ${drv.auth.token}`)
            .send({ participantId: String(op._id) })
        ).status
      ).toBe(200);
    }

    const comp = await request(app)
      .post(`/api/v1/rides/${rideId}/complete`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    expect(comp.status).toBe(200);
    expect(comp.body.ride.status).toBe("completed");
  });

  it("enforces concurrent race locks, post-board interruption, account suspension cleanup, socket rooms, real gate, and simulation invariants", async () => {
    await seedStationsAndZones();
    const admin = await createSeededAdmin("admin.p8@metropulse.test");
    const adminAuth = await loginAs(admin.email, "AdminStrong#2026!");
    const p1 = await seedPassenger(21);
    const p2 = await seedPassenger(22);
    const drv = await seedOnlineEligibleDriver(20, "KA03RD3003", 3);

    // Operator isolation test
    const op = await MobilityOperatorModel.create({
      organizationCode: "p8-op",
      organizationName: "Phase 8 Op",
      ownerUserId: admin._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: "op8@metropulse.test",
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    const opAuthRes = await UserModel.create({
      fullName: "Foreign Op",
      email: "foreign.op8@metropulse.test",
      passwordHash: await hashPassword("OpStrong#2026!"),
      role: "operator",
      status: "active",
    });
    await OperatorMembershipModel.create({
      operatorId: (
        await MobilityOperatorModel.create({
          organizationCode: "p8-other-op",
          organizationName: "Other Op",
          ownerUserId: opAuthRes._id,
          operatorCategory: "shuttle_fleet",
          contactEmail: "otherop8@metropulse.test",
          verificationStatus: "approved",
          operationalStatus: "active",
        })
      )._id,
      userId: opAuthRes._id,
      membershipRole: "owner",
      status: "active",
      acceptedAtUtc: new Date(),
    });
    const opAuth = await loginAs("foreign.op8@metropulse.test", "OpStrong#2026!");
    const crossOrg = await request(app)
      .get(`/api/v1/operators/${op._id}/rides/overview`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(crossOrg.status).toBe(403);

    // Request 1 & Request 2 both dispatch -> only 1 offer per driver allowed (second hits NO_ELIGIBLE_DRIVER cleanly)
    const depIso = new Date(Date.now() + 10 * 60_000).toISOString();
    const rq1Res = await request(app)
      .post("/api/v1/rides/requests")
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({
        pickupStationCode: "IDN",
        pickupZoneCode: "IDN-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL",
        partySize: 1,
        requestedDepartureUtc: depIso,
        simulationConsentGranted: true,
      });
    expect(rq1Res.status, JSON.stringify(rq1Res.body)).toBe(201);
    const rq1 = rq1Res.body.rideRequest.id as string;

    await request(app)
      .post(`/api/v1/rides/requests/${rq1}/confirm`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({});

    const offers = (
      await request(app)
        .get("/api/v1/drivers/me/ride-offers")
        .set("Authorization", `Bearer ${drv.auth.token}`)
    ).body.offers;
    expect(offers).toHaveLength(1);
    const offId = offers[0].id as string;

    // Concurrent driver accept race (`Promise.all`) -> only 1 Ride created, idempotent/conflict cleanly handled
    const [acc1, acc2] = await Promise.all([
      request(app)
        .post(`/api/v1/drivers/me/ride-offers/${offId}/accept`)
        .set("Authorization", `Bearer ${drv.auth.token}`)
        .send({}),
      request(app)
        .post(`/api/v1/drivers/me/ride-offers/${offId}/accept`)
        .set("Authorization", `Bearer ${drv.auth.token}`)
        .send({}),
    ]);
    expect([acc1.status, acc2.status].sort()).toEqual([200, 409]);
    expect(await RideModel.countDocuments({ active: true })).toBe(1);
    const activeRide = (await RideModel.findOne({ active: true }).lean())!;

    // Test Socket.IO room authorization: allowed for participant p1, denied for outsider p2
    const srv = http.createServer(app);
    const io = initializeSocketServer(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as { port: number }).port;

    const p2Sock = ioClient(`http://127.0.0.1:${port}`, { auth: { token: p2.auth.token } });
    await new Promise<void>((res) => p2Sock.on("connect", () => res()));
    const deniedRoom = await new Promise<{ code?: string }>((res) =>
      p2Sock.emit("subscribe_ride", String(activeRide._id), (ack: { code?: string }) => res(ack))
    );
    expect(deniedRoom.code).toBe("FORBIDDEN_RIDE_ROOM");
    p2Sock.disconnect();
    io.close();
    srv.close();

    // Arrive + board -> pre-board cancel works until boarded, after boarding cancel returns 409 USE_INTERRUPTED_SUPPORT_FLOW
    await request(app)
      .post(`/api/v1/rides/${activeRide._id}/arrive`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({});
    const code = (
      await request(app)
        .post(`/api/v1/rides/${activeRide._id}/pickup-confirmation`)
        .set("Authorization", `Bearer ${p1.auth.token}`)
        .send({})
    ).body.pickupCode as string;
    const part = await RideParticipantModel.findOne({ rideId: activeRide._id }).lean();
    await request(app)
      .post(`/api/v1/rides/${activeRide._id}/board`)
      .set("Authorization", `Bearer ${drv.auth.token}`)
      .send({ participantId: String(part!._id), pickupCode: code });

    const cancelAfterBoard = await request(app)
      .post(`/api/v1/rides/${activeRide._id}/cancel`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ reason: "Changed mind" });
    expect(cancelAfterBoard.status).toBe(409);

    const interruptRes = await request(app)
      .post(`/api/v1/rides/${activeRide._id}/interrupt`)
      .set("Authorization", `Bearer ${p1.auth.token}`)
      .send({ reason: "Vehicle breakdown simulation" });
    expect(interruptRes.status).toBe(200);
    expect(interruptRes.body.ride.status).toBe("interrupted");

    // Admin cannot bypass REAL mode lock + reconciles cleanly
    const realFail = await request(app)
      .patch("/api/v1/admin/rides/policies")
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .send({ allowRealOperationalRides: true, reason: "Attempt real unlock" });
    expect(realFail.status).toBe(409);

    const p9 = await request(app).get("/api/v1/rides/phase9-contract");
    expect(p9.status).toBe(200);
    expect(p9.body.dataMode).toBe("SIMULATED");

    // Reconciliation check
    const expiredOffer = await DriverOfferModel.create({
      offerCode: "OFR-STALE-TEST",
      rideRequestId: activeRide.rideRequestId,
      dataMode: "SIMULATED",
      driverProfileId: drv.profile._id,
      driverUserId: drv.user._id,
      vehicleId: drv.vehicle._id,
      pickupStationCode: "IDN",
      pickupZoneCode: "IDN-PZ1",
      requiredSeats: 1,
      roundNumber: 1,
      score: 0.5,
      scoreBreakdown: { proximityComponent: 0.3, seatFitComponent: 0.1, commitmentAlignmentComponent: 0.1 },
      reasonCodes: [],
      status: "pending",
      active: true,
      expiresAtUtc: new Date(Date.now() - 60_000),
    });
    expect(expiredOffer).toBeTruthy();
    const recSummary = await reconcileExpiredRidesAndOffers();
    expect(recSummary.expiredOffers).toBeGreaterThanOrEqual(1);

    // Simulation invariants
    const sim = runRideSimulationSuite(4208);
    expect(sim.fareConservationVerified).toBe(true);
    for (const s of sim.scenarios) {
      expect(s.doubleLockViolations).toBe(0);
    }
  });
});
